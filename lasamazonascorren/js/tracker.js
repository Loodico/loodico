/* Las Amazonas Corren · pantalla de carrera con GPS */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var A = window.Amz;
  var settings = A.getSettings();

  var AUTO_PAUSE_AFTER = 7000;   // ms sin avanzar para entrar en auto-pausa
  var MAX_SPEED = 12;            // m/s: más rápido que esto es un salto del GPS

  /* ---------- Estado ---------- */
  var S = {
    status: 'idle',        // idle | running | paused
    start: 0, pausedAt: 0, pausedTotal: 0,
    points: [], seg: 0, newSeg: true,
    last: null, lastMoveT: 0, rejects: 0,
    distance: 0, movingAccum: 0, shownMoving: 0,
    eg: new A.ElevationGain(),
    nextKm: 1000, kmMovStart: 0
  };
  var fix = null;          // última posición recibida (aunque no se grabe)
  var N = window.AmzNative && window.AmzNative.isApp ? window.AmzNative : null;   // app Android
  var watchId = null, wakeLock = null, lastPersist = 0, wasHidden = false;

  /* ---------- Mapa ---------- */
  var map = null, track = null, me = null, accCircle = null, follow = true;
  function initMap() {
    if (!window.L) {
      $('map').innerHTML = '<div class="no-map">Mapa no disponible. El GPS sigue funcionando.</div>';
      return;
    }
    map = L.map('map', { zoomControl: false, attributionControl: true }).setView([1.6144, -75.6062], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, subdomains: 'abc', attribution: '© OpenStreetMap'
    }).addTo(map);
    track = L.polyline([], { color: '#fc5200', weight: 5, opacity: .95, lineJoin: 'round' }).addTo(map);
    map.on('dragstart', function () { follow = false; });
    window.addEventListener('resize', function () { map.invalidateSize(); });
  }
  function drawTrack() {
    if (!track) return;
    var segs = [], cur = null, seg = null;
    S.points.forEach(function (p) {
      if (p.s !== seg) { cur = []; segs.push(cur); seg = p.s; }
      cur.push([p.lat, p.lon]);
    });
    track.setLatLngs(segs);
  }
  function showMe(p) {
    if (!map) return;
    var ll = [p.lat, p.lon];
    if (!me) {
      me = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
      accCircle = L.circle(ll, { radius: p.acc || 20, color: '#2a7fff', weight: 1, fillOpacity: .12, interactive: false }).addTo(map);
      map.setView(ll, 17);
    } else {
      me.setLatLng(ll);
      accCircle.setLatLng(ll).setRadius(p.acc || 20);
      if (follow) map.panTo(ll, { animate: true });
    }
  }

  /* ---------- GPS ---------- */
  function startWatch() {
    if (N) { N.gps.start(S.status === 'idle' ? 'fg' : 'bg', onPos, onPosErr); return; }
    if (!('geolocation' in navigator)) { gpsMsg(0, 'Este navegador no tiene GPS.'); return; }
    if (!window.isSecureContext) { gpsMsg(0, 'El GPS necesita que la página se abra con https://'); }
    if (watchId != null) return;
    watchId = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }
  function onPosErr(err) {
    if (err.code === 1 && N) {
      gpsMsg(0, 'Sin permiso de ubicación. Toca aquí para activarlo en Ajustes.');
      $('gpsbar').onclick = function () { N.openSettings(); };
    }
    else if (err.code === 1) gpsMsg(0, 'Permiso de ubicación denegado. Actívalo en los ajustes del navegador.');
    else if (err.code === 3) gpsMsg(fix ? 1 : 0, 'Señal GPS débil… sigue buscando');
    else gpsMsg(0, 'No se pudo obtener la ubicación.');
  }
  function gpsMsg(q, text) { $('gpsbar').dataset.q = q; $('gpsText').textContent = text; }

  function onPos(pos) {
    var c = pos.coords;
    var now = Date.now();
    var t = Math.abs(pos.timestamp - now) < 10000 ? pos.timestamp : now;
    var p = {
      lat: c.latitude, lon: c.longitude,
      ele: c.altitude != null && (c.altitudeAccuracy == null || c.altitudeAccuracy < 50) ? c.altitude : null,
      t: t, acc: Math.round(c.accuracy)
    };
    fix = p;
    var q = p.acc <= 10 ? 3 : p.acc <= settings.maxAccuracy ? 2 : 1;
    gpsMsg(q, 'GPS ' + (q === 3 ? 'bueno' : q === 2 ? 'aceptable' : 'impreciso') + ' · ±' + p.acc + ' m');
    showMe(p);
    if (S.status !== 'running') return;
    record(p);
  }

  function record(p) {
    if (p.acc > settings.maxAccuracy) return;
    var pt = { lat: p.lat, lon: p.lon, ele: p.ele, t: p.t, s: S.seg, acc: p.acc };
    if (!S.last || S.newSeg) {
      S.newSeg = false;
      accept(pt, 0, 0);
      return;
    }
    var d = A.hav(S.last, pt), dt = (pt.t - S.last.t) / 1000;
    if (dt <= 0) return;
    if (d / dt > MAX_SPEED && S.rejects < 5) { S.rejects++; return; }
    S.rejects = 0;
    var threshold = Math.max(3, Math.min(pt.acc, 30) * 0.4);
    if (d < threshold) return;   // ruido del GPS estando quieta
    accept(pt, d, dt);
  }

  function accept(pt, d, dt) {
    S.distance += d;
    if (dt > 0 && (d / dt >= A.MOVING_SPEED || !settings.autoPause)) S.movingAccum += dt * 1000;
    pt.cd = S.distance;
    S.eg.add(pt.ele);
    S.points.push(pt);
    S.last = pt;
    if (dt === 0 || d / dt >= A.MOVING_SPEED) S.lastMoveT = pt.t;
    drawTrack();
    checkKm();
    persist(false);
  }

  /* velocidad actual: distancia de los últimos ~20 s */
  function currentSpeed(now) {
    if (S.status !== 'running' || !S.last || isAutoPaused(now)) return 0;
    var pts = S.points, i = pts.length - 1;
    var ref = null;
    while (i >= 0 && pts[i].s === S.last.s && now - pts[i].t <= 20000) { ref = pts[i]; i--; }
    if (i >= 0 && pts[i].s === S.last.s && (!ref || ref === S.last)) ref = pts[i];
    if (!ref || ref === S.last) return 0;
    var dt = (now - ref.t) / 1000;
    return dt > 0 ? (S.last.cd - ref.cd) / dt : 0;
  }
  function isAutoPaused(now) {
    return settings.autoPause && S.status === 'running' && S.last && !S.newSeg && now - S.lastMoveT > AUTO_PAUSE_AFTER;
  }
  function movingTime(now) {
    if (S.status === 'idle') return 0;
    if (!settings.autoPause) {
      var end = S.status === 'paused' ? S.pausedAt : now;
      return Math.max(0, end - S.start - S.pausedTotal);
    }
    var live = S.movingAccum;
    if (S.status === 'running' && S.last && !S.newSeg && !isAutoPaused(now)) live += now - S.last.t;
    S.shownMoving = Math.max(S.shownMoving, live);
    return S.shownMoving;
  }

  /* ---------- Avisos por km ---------- */
  function checkKm() {
    while (S.distance >= S.nextKm) {
      var km = S.nextKm / 1000;
      var splitMs = S.movingAccum - S.kmMovStart;
      S.kmMovStart = S.movingAccum;
      S.nextKm += 1000;
      if (settings.voiceKm && 'speechSynthesis' in window) {
        var sec = Math.round(splitMs / 1000), m = Math.floor(sec / 60), s = sec % 60;
        var u = new SpeechSynthesisUtterance('Kilómetro ' + km + '. Ritmo ' + m + ' minutos ' + s + ' segundos.');
        u.lang = 'es-ES';
        try { speechSynthesis.speak(u); } catch (e) {}
      }
      if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
    }
  }

  /* ---------- Pantalla ---------- */
  function render() {
    var now = Date.now();
    var total = S.status === 'idle' ? 0 : (S.status === 'paused' ? S.pausedAt : now) - S.start;
    var mov = movingTime(now);
    var auto = isAutoPaused(now);
    var spd = currentSpeed(now);
    var avg = mov > 0 ? S.distance / (mov / 1000) : 0;
    var gain = Math.round(S.eg.gain);

    $('vTotal').textContent = A.fmtClock(total, true);
    $('vMoving').textContent = A.fmtClock(mov, true);
    $('vMoving2').textContent = A.fmtClock(mov, true);
    $('vDist').textContent = A.fmtKm(S.distance) + ' KM';
    $('vDist2').textContent = A.fmtKm(S.distance);
    $('vGain2').textContent = gain;
    var avgPace = S.distance >= 50 ? A.fmtPace(avg) : '–:––';   // con menos de 50 m el ritmo no tiene sentido
    $('vAvgPace').textContent = avgPace;
    $('vAvgPace2').textContent = avgPace;
    $('vPace').textContent = A.fmtPace(spd);
    $('vPace2').textContent = A.fmtPace(spd);

    var app = $('app');
    app.classList.toggle('is-autopaused', !!auto);
    app.classList.toggle('is-paused', S.status === 'paused');
    var label, clock;
    if (S.status === 'idle') { label = 'Listo'; clock = 'TIEMPO EN MOVIMIENTO'; }
    else if (S.status === 'paused') { label = 'Pausado'; clock = pauseIcon + 'PAUSADO'; }
    else if (auto) { label = 'Auto-pausa'; clock = pauseIcon + 'AUTO-PAUSA'; }
    else if (!S.last) { label = '<span class="dot"></span>Esperando GPS'; clock = 'TIEMPO EN MOVIMIENTO'; }
    else { label = '<span class="dot"></span>Grabando'; clock = 'TIEMPO EN MOVIMIENTO'; }
    if ($('stateLabel').innerHTML !== label) $('stateLabel').innerHTML = label;
    if ($('clockLabel').innerHTML !== clock) $('clockLabel').innerHTML = clock;
  }
  var pauseIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><path d="M10 8v8M14 8v8"/></svg>';

  function setButtons() {
    $('btnStart').hidden = S.status !== 'idle';
    $('btnPause').hidden = S.status !== 'running';
    $('btnStop').hidden = S.status !== 'paused';
    $('btnResume').hidden = S.status !== 'paused';
    $('hint').textContent = S.status === 'idle' ? (N ? 'Puedes bloquear la pantalla mientras corres' : 'Mantén esta pantalla abierta mientras corres')
      : S.status === 'paused' ? 'Pulsa ■ para terminar y guardar' : '';
  }

  /* ---------- Acciones ---------- */
  function start() {
    if (A.inAppBrowser()) {
      var ok = false; try { ok = !!sessionStorage.getItem('amz-inapp-ok'); } catch (e) {}
      if (!ok) { A.inAppNotice(true).then(function (v) { if (v === 'stay') start(); }); return; }
    }
    var now = Date.now();
    S.status = 'running'; S.start = now; S.pausedTotal = 0; S.points = []; S.seg = 0; S.newSeg = true;
    S.last = null; S.distance = 0; S.movingAccum = 0; S.shownMoving = 0; S.eg = new A.ElevationGain();
    S.nextKm = 1000; S.kmMovStart = 0;
    follow = true;
    if (fix && now - fix.t < 15000) record(Object.assign({}, fix, { t: now }));
    setButtons(); render(); keepAwake(); persist(true); startWatch();
    if (navigator.vibrate) navigator.vibrate(80);
  }
  function pause() {
    S.status = 'paused'; S.pausedAt = Date.now();
    setButtons(); render(); persist(true);
    if (navigator.vibrate) navigator.vibrate(60);
  }
  function resume() {
    var now = Date.now();
    S.pausedTotal += now - S.pausedAt;
    S.status = 'running'; S.seg++; S.newSeg = true;
    if (fix && now - fix.t < 15000) record(Object.assign({}, fix, { t: now }));
    setButtons(); render(); keepAwake(); persist(true); startWatch();
  }
  function stop() {
    var enough = S.points.length >= 2 && S.distance >= 20;
    var buttons = enough
      ? [{ label: 'Seguir', value: null }, { label: 'Descartar', value: 'discard', danger: true }, { label: 'Guardar', value: 'save', primary: true }]
      : [{ label: 'Seguir', value: null }, { label: 'Descartar', value: 'discard', danger: true }];
    A.dialog({
      title: '¿Terminar la carrera?',
      text: enough ? A.fmtKm(S.distance) + ' km en ' + A.fmtClock(movingTime(Date.now()), false) + ' · ritmo medio ' +
          A.fmtPace(S.distance / (movingTime(Date.now()) / 1000)) + ' /km.'
        : 'No se puede guardar: el GPS ha registrado menos de 20 m de recorrido. (Dentro de casa o quieta el GPS casi no avanza.)',
      buttons: buttons
    }).then(function (v) {
      if (v === 'save') save();
      else if (v === 'discard') confirmDiscard();
    });
  }
  function confirmDiscard() {
    A.dialog({ title: '¿Descartar esta carrera?', text: 'Se borrará y no se podrá recuperar.',
      buttons: [{ label: 'Cancelar', value: null }, { label: 'Descartar', value: true, danger: true }] })
      .then(function (v) { if (v) { reset(); A.toast('Carrera descartada'); } });
  }
  var saving = false;
  function save() {
    if (saving) return;          // evita guardar dos veces con un doble toque
    saving = true;
    var end = S.status === 'paused' ? S.pausedAt : Date.now();
    var pts = S.points.map(function (p) { return { lat: p.lat, lon: p.lon, ele: p.ele, t: p.t, s: p.s }; });
    var run = A.buildRun(pts, { start: S.start, end: end, source: 'gps' });
    if (!settings.autoPause) run.movingTime = end - S.start - S.pausedTotal;
    var before = 0;
    A.Store.countRuns().then(function (n) { before = n || 0; return A.Store.saveRun(run); }).then(function () {
      return A.Store.countRuns();
    }).then(function (after) {
      // Comprobación: el historial debe tener una carrera más que antes
      if (after !== before + 1) throw new Error('El historial tenía ' + before + ' carreras y ahora tiene ' + after + '. Avísanos de este error.');
    }).then(function () {
      // La carrera ya está guardada: se marca como terminada ANTES de salir de la página,
      // para que el guardado automático al cerrar no la vuelva a dejar "sin terminar".
      S.status = 'idle';
      return A.Store.delState('active');
    }).then(function () {
      releaseWake();
      location.href = 'historial.html#/run/' + encodeURIComponent(run.id);
    }).catch(function (e) {
      saving = false;
      A.dialog({ title: 'No se pudo guardar', text: String(e && e.message || e) });
    });
  }
  function reset() {
    S.status = 'idle'; S.points = []; S.last = null; S.distance = 0; S.movingAccum = 0; S.shownMoving = 0;
    S.eg = new A.ElevationGain();
    drawTrack(); setButtons(); render(); releaseWake();
    if (N) N.gps.start('fg', onPos, onPosErr);
    A.Store.delState('active').catch(function () {});
  }

  /* ---------- Guardado continuo (por si el navegador cierra la página) ---------- */
  function persist(force) {
    var now = Date.now();
    if (!force && now - lastPersist < 5000) return;
    lastPersist = now;
    if (S.status === 'idle') return;
    A.Store.setState('active', {
      status: S.status, start: S.start, pausedAt: S.pausedAt, pausedTotal: S.pausedTotal, seg: S.seg,
      points: S.points, savedAt: now
    }).catch(function () {});
  }
  function restore(st) {
    S.start = st.start; S.pausedTotal = st.pausedTotal || 0; S.seg = (st.seg || 0) + 1; S.newSeg = true;
    S.points = st.points || [];
    S.status = 'paused';
    S.pausedAt = st.status === 'paused' ? st.pausedAt : (st.savedAt || Date.now());
    var a = A.analyze(S.points);
    S.distance = a.distance; S.movingAccum = a.movingTime; S.shownMoving = a.movingTime;
    S.eg = new A.ElevationGain();
    S.points.forEach(function (p) { S.eg.add(p.ele); });
    S.last = S.points[S.points.length - 1] || null;
    S.nextKm = (Math.floor(S.distance / 1000) + 1) * 1000; S.kmMovStart = S.movingAccum;
    // recalcula distancias acumuladas para la velocidad actual
    var cd = 0;
    S.points.forEach(function (p, i) { if (i && p.s === S.points[i - 1].s) cd += A.hav(S.points[i - 1], p); p.cd = cd; });
    drawTrack();
    if (map && S.points.length) map.fitBounds(track.getBounds(), { padding: [30, 30] });
    setButtons(); render();
  }

  /* ---------- Pantalla encendida ---------- */
  function keepAwake() {
    if (!settings.wakeLock || !('wakeLock' in navigator) || wakeLock) return;
    navigator.wakeLock.request('screen').then(function (l) {
      wakeLock = l;
      l.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () {});
  }
  function releaseWake() { if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; } }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { wasHidden = S.status === 'running'; persist(true); return; }
    if (S.status === 'running') {
      keepAwake();
      if (wasHidden && !N) A.toast('Si la pantalla estuvo bloqueada, puede faltar parte del recorrido.', 3500);
    }
    wasHidden = false;
  });
  window.addEventListener('pagehide', function () { persist(true); });
  window.addEventListener('beforeunload', function (e) {
    if (S.status !== 'idle') { persist(true); e.preventDefault(); e.returnValue = ''; }
  });

  /* ---------- Páginas (deslizar) ---------- */
  var pager = $('pager'), dots = $('dots').children;
  pager.addEventListener('scroll', function () {
    var i = Math.round(pager.scrollLeft / pager.clientWidth);
    for (var k = 0; k < dots.length; k++) dots[k].classList.toggle('on', k === i);
  }, { passive: true });
  Array.prototype.forEach.call(dots, function (b, i) {
    b.addEventListener('click', function () { pager.scrollTo({ left: i * pager.clientWidth, behavior: 'smooth' }); });
  });

  /* ---------- Ajustes ---------- */
  function openSheet() {
    $('setAuto').checked = settings.autoPause;
    $('setWake').checked = settings.wakeLock;
    $('setVoice').checked = settings.voiceKm;
    $('setAcc').value = String(settings.maxAccuracy);
    $('sheetBack').classList.add('open');
  }
  function closeSheet() { $('sheetBack').classList.remove('open'); }
  function onSetting() {
    settings.autoPause = $('setAuto').checked;
    settings.wakeLock = $('setWake').checked;
    settings.voiceKm = $('setVoice').checked;
    settings.maxAccuracy = parseInt($('setAcc').value, 10);
    A.saveSettings(settings);
    if (settings.wakeLock && S.status === 'running') keepAwake();
    if (!settings.wakeLock) releaseWake();
  }
  ['setAuto', 'setWake', 'setVoice', 'setAcc'].forEach(function (id) { $(id).addEventListener('change', onSetting); });
  $('btnSettings').addEventListener('click', openSheet);
  if (A.isStandalone()) $('btnInstall').hidden = true;
  if (!N && /Android/i.test(navigator.userAgent)) {   // web en Android: ofrecer la app que graba con la pantalla bloqueada
    var links = document.querySelector('.sheet .links');
    var a = document.createElement('a');
    a.className = 'btn btn-primary'; a.href = 'android.html'; a.textContent = 'Descargar la app Android';
    links.insertBefore(a, links.firstChild);
    $('setWake').closest('.row').querySelector('small').textContent = 'Recomendado. Con la pantalla bloqueada el navegador deja de recibir el GPS. La app Android sí graba con la pantalla bloqueada.';
  }
  if (N) {
    $('setWake').closest('.row').querySelector('small').textContent = 'No hace falta en la app: el GPS sigue grabando con la pantalla bloqueada.';
    if (!('speechSynthesis' in window)) $('setVoice').closest('.row').hidden = true;
    var note = document.querySelector('.sheet .note');
    if (note) note.firstChild.textContent = 'Tus carreras se guardan solo en este teléfono, dentro de la app. Si desinstalas la app se pierden, así que descarga el GPX de las que quieras conservar. ';
  }
  $('btnInstall').addEventListener('click', function () { closeSheet(); A.installHelp(); });
  $('btnCloseSheet').addEventListener('click', closeSheet);
  $('sheetBack').addEventListener('click', function (e) { if (e.target === $('sheetBack')) closeSheet(); });

  /* ---------- Botones ---------- */
  $('btnStart').addEventListener('click', start);
  $('btnPause').addEventListener('click', pause);
  $('btnResume').addEventListener('click', resume);
  $('btnStop').addEventListener('click', stop);
  $('btnLocate').addEventListener('click', function () {
    follow = true;
    if (map && fix) map.setView([fix.lat, fix.lon], Math.max(map.getZoom(), 16));
    else if (!fix) A.toast('Todavía no hay señal GPS');
  });
  $('btnHistory').addEventListener('click', function (e) {
    if (S.status !== 'idle') { e.preventDefault(); A.toast('Termina o pausa la carrera antes de salir', 2500); }
  });

  /* ---------- Inicio ---------- */
  initMap();
  A.keepStorage();
  setButtons();
  render();
  setInterval(render, 250);
  startWatch();
  A.inAppNotice().then(function () { return A.Store.getState('active'); }).then(function (st) {
    if (!st || !st.points) return;
    // Limpieza: si esa carrera "sin terminar" ya está guardada en el historial, no se ofrece de nuevo.
    return A.Store.allRuns().then(function (runs) {
      if (runs.some(function (r) { return r.start === st.start; })) { A.Store.delState('active'); return null; }
      return st;
    });
  }).then(function (st) {
    if (!st) return;
    var km = A.fmtKm(A.analyze(st.points).distance);
    return A.dialog({
      title: 'Tienes una carrera sin terminar',
      text: 'Empezó el ' + A.fmtDate(st.start) + ' · ' + km + ' km. ¿Qué quieres hacer?',
      buttons: [{ label: 'Descartar', value: 'discard', danger: true }, { label: 'Guardar', value: 'save' }, { label: 'Continuar', value: 'continue', primary: true }]
    }).then(function (v) {
      restore(st);
      if (v === 'save') { if (S.points.length >= 2) save(); else reset(); }
      else if (v === 'discard') reset();
    });
  }).catch(function () {});

  // Para pruebas desde la consola: Amz._tracker
  window.Amz._tracker = { state: S, onPos: onPos };
})();
