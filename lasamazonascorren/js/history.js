/* Las Amazonas Corren · historial y resumen de carreras */
(function () {
  'use strict';
  var A = window.Amz;
  var view = document.getElementById('view');
  var map = null;

  function h(html) { var d = document.createElement('div'); d.innerHTML = html; return d; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pace(run) { return run.movingTime > 0 ? A.fmtPace(run.distance / (run.movingTime / 1000)) : '–:––'; }

  /* ---------- Miniatura del recorrido ---------- */
  function thumb(points, size) {
    size = size || 84;
    if (!points || points.length < 2) return '<svg class="thumb" viewBox="0 0 84 84"></svg>';
    var step = Math.max(1, Math.floor(points.length / 300));
    var lat0 = points[0].lat * Math.PI / 180, k = Math.cos(lat0);
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, xy = [];
    for (var i = 0; i < points.length; i += step) {
      var x = points[i].lon * k, y = -points[i].lat;
      xy.push([x, y, points[i].s]);
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    var pad = 10, span = Math.max(maxX - minX, maxY - minY) || 1e-6, sc = (size - 2 * pad) / span;
    var ox = pad + ((size - 2 * pad) - (maxX - minX) * sc) / 2, oy = pad + ((size - 2 * pad) - (maxY - minY) * sc) / 2;
    var d = '', seg = null;
    xy.forEach(function (p) {
      d += (p[2] !== seg ? 'M' : 'L') + (ox + (p[0] - minX) * sc).toFixed(1) + ' ' + (oy + (p[1] - minY) * sc).toFixed(1);
      seg = p[2];
    });
    return '<svg class="thumb" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true"><path d="' + d +
      '" fill="none" stroke="#fc5200" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }

  /* ---------- Lista ---------- */
  function renderList() {
    destroyMap();
    currentRun = null;
    document.title = 'Mis carreras · Las Amazonas Corren';
    A.Store.allRuns().then(function (runs) {
      var tot = runs.reduce(function (a, r) { a.d += r.distance; a.t += r.movingTime; a.g += r.gain; return a; }, { d: 0, t: 0, g: 0 });
      var html = '<main class="h-main"><h1>Mis carreras</h1>';
      if (!runs.length) {
        html += '<div class="empty"><img src="img/logo.png" alt=""><h2>Aún no hay carreras</h2>' +
          '<p>Pulsa <b>Correr</b> para grabar tu primera salida con el GPS del teléfono, o importa un archivo GPX que ya tengas.</p>' +
          '<a class="btn btn-primary" href="correr.html">Empezar a correr</a></div>';
      } else {
        html += '<div class="totals">' +
          '<div class="total"><div class="l">Carreras</div><div class="v">' + runs.length + '</div></div>' +
          '<div class="total"><div class="l">Distancia total</div><div class="v">' + A.fmtKm(tot.d, 1) + ' km</div></div>' +
          '<div class="total"><div class="l">Tiempo en movimiento</div><div class="v">' + A.fmtDuration(tot.t) + '</div></div>' +
          '<div class="total pace"><div class="l">Ritmo medio</div><div class="v">' + (tot.t > 0 ? A.fmtPace(tot.d / (tot.t / 1000)) : '–:––') + ' /km</div></div>' +
          '</div><div class="runlist">';
        runs.forEach(function (r) {
          html += '<a class="runcard" href="#/run/' + encodeURIComponent(r.id) + '">' + thumb(r.points) +
            '<div><div class="t">' + esc(r.name) + '</div><div class="d">' + A.fmtDate(r.start) + (r.source === 'gpx' ? ' · importada' : '') + '</div>' +
            '<div class="m"><div class="p">Ritmo medio<b>' + pace(r) + ' /km</b></div>' +
            '<div>Distancia<b>' + A.fmtKm(r.distance) + ' km</b></div>' +
            '<div>Tiempo<b>' + A.fmtDuration(r.movingTime) + '</b></div></div></div></a>';
        });
        html += '</div>';
      }
      if (!A.isStandalone() && !A.inAppBrowser()) {
        html += '<div class="install"><img src="img/icon-192.png" alt=""><div><b>Instala la app</b><span>Ábrela siempre desde tu pantalla de inicio y tus carreras quedarán juntas.</span></div>' +
          '<button class="btn btn-primary" id="btnInstall" type="button">Instalar</button></div>';
      }
      html += storageNote(runs.length);
      html += '<p class="import-row"><label for="importFile" class="link-btn">Importar un archivo GPX</label> que ya tengas (de un reloj u otra app).</p>';
      html += '</main>';
      view.innerHTML = html;
      var bi = document.getElementById('btnInstall');
      if (bi) bi.onclick = function () { A.installHelp(); };
      var io = document.getElementById('inappOpen');
      if (io) io.onclick = function (e) { e.preventDefault(); A.inAppNotice(true); };
      window.scrollTo(0, 0);
    }).catch(showError);
  }

  /* ---------- Detalle ---------- */
  function renderRun(id) {
    A.Store.getRun(id).then(function (run) {
      if (!run) { view.innerHTML = '<main class="h-main"><div class="empty"><h2>No se encontró la carrera</h2><p>Puede que se haya borrado.</p><a class="btn btn-primary" href="#/">Ver mis carreras</a></div></main>'; return; }
      document.title = run.name + ' · Las Amazonas Corren';
      currentRun = run;
      var a = A.analyze(run.points, { start: run.start, end: run.end });
      var html =
        '<div class="detail-map" id="dmap"></div>' +
        '<main class="h-main">' +
        '<a class="back-link" href="#/"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 6l-6 6 6 6"/></svg>Mis carreras</a>' +
        '<div class="d-head"><img src="img/logo.png" alt=""><div><div class="club">Club Las Amazonas Corren</div>' +
        '<div class="when">' + A.fmtDate(run.start) + (run.source === 'gpx' ? ' · importada de GPX' : '') + '</div></div></div>' +
        '<div class="d-title"><span id="runName">' + esc(run.name) + '</span>' +
        '<button id="btnRename" aria-label="Cambiar nombre"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button></div>' +
        '<div class="panel" style="margin-top:0"><div class="d-hero">' +
        '<div class="main"><div class="l">Ritmo medio</div><div class="v">' + pace(run) + '<small> /km</small></div></div>' +
        '<div><div class="l">Distancia</div><div class="v">' + A.fmtKm(run.distance) + '<small> km</small></div></div>' +
        '<div><div class="l">Tiempo en movimiento</div><div class="v">' + A.fmtClock(run.movingTime, false) + '</div></div>' +
        '</div><div class="d-grid">' +
        cell('Mejor km', bestKm(a.splits)) +
        cell('Desnivel positivo', Math.round(run.gain) + ' m') +
        cell('Tiempo total', A.fmtClock(run.totalTime, false)) +
        cell('Altitud máx.', a.eleMax != null ? Math.round(a.eleMax) + ' m' : '–') +
        '</div></div>' +
        '<div class="cols">' +
        '<div class="panel"><h2>Perfil de elevación</h2><div class="meta" id="elevMeta"></div><div class="elev" id="elev"></div></div>' +
        '<div class="panel"><h2>Parciales por km</h2>' + splitsTable(a.splits) + '</div>' +
        '</div>' +
        '<div class="d-actions">' +
        '<button class="btn btn-strava" id="btnStrava"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>Descargar carrera</button>' +
        '<button class="btn btn-danger" id="btnDelete">Eliminar</button>' +
        '</div>' +
        '<div class="panel howto"><h2>Cómo subir la carrera a Strava</h2>' +
        '<ol><li>Pulsa <b>Descargar carrera</b>: se guarda el archivo .gpx (en iPhone, pulsa “Descargar” si Safari lo pregunta).</li>' +
        '<li>Pulsa <b>Abrir Strava</b>. En el teléfono, pide la versión de escritorio: en iPhone “aA” › “Solicitar sitio web de escritorio”; en Android menú ⋮ › “Sitio de escritorio”.</li>' +
        '<li>Inicia sesión, pulsa <b>Elegir archivos</b>, elige el .gpx de Descargas y luego <b>Guardar y ver</b>.</li></ol>' +
        '<p style="margin:10px 0 0">La app de Strava no permite importar archivos; por eso la subida se hace en la web. La actividad aparece después en la app.</p></div>' +
        '</main>';
      view.innerHTML = html;
      window.scrollTo(0, 0);
      drawMap(run);
      drawElevation(a, run);
      document.getElementById('btnStrava').onclick = function () { sendToStrava(run); };
      document.getElementById('btnRename').onclick = function () { rename(run); };
      document.getElementById('btnDelete').onclick = function () { removeRun(run); };
    }).catch(showError);
  }
  function cell(l, v) { return '<div><div class="l">' + l + '</div><div class="v">' + v + '</div></div>'; }

  function bestKm(splits) {
    var full = splits.filter(function (s) { return !s.partial && s.time > 0; });
    if (!full.length) return '–';
    var b = full.reduce(function (x, y) { return y.time < x.time ? y : x; });
    return A.fmtPace(1000 / (b.time / 1000)) + ' /km';
  }
  function splitsTable(splits) {
    if (!splits.length) return '<p class="meta">La carrera es demasiado corta para mostrar parciales.</p>';
    var times = splits.map(function (s) { return s.time / s.distance; });
    var best = Math.min.apply(null, times), worst = Math.max.apply(null, times);
    var rows = splits.map(function (s, i) {
      var spm = s.time / s.distance;   // ms por metro
      var mps = spm > 0 ? 1000 / spm : 0;
      var w = worst === best ? 100 : 40 + 60 * (worst - spm) / (worst - best);
      return '<tr' + (!s.partial && spm === best ? ' class="best"' : '') + '><td>' + (s.partial ? A.fmtNum(s.km, 2) : s.km) + '</td><td>' + A.fmtPace(mps) + '</td>' +
        '<td style="width:45%"><div class="bar"><i style="width:' + w.toFixed(0) + '%"></i></div></td>' +
        '<td>' + (s.gain >= 1 ? '+' + Math.round(s.gain) : '0') + ' m</td></tr>';
    }).join('');
    return '<table class="splits"><thead><tr><th>Km</th><th>Ritmo</th><th></th><th>Desn.</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  /* ---------- Mapa del recorrido ---------- */
  var hoverMarker = null;
  function destroyMap() { if (map) { map.remove(); map = null; hoverMarker = null; } }
  function drawMap(run) {
    destroyMap();
    var el = document.getElementById('dmap');
    if (!window.L) { el.innerHTML = '<div class="no-map" style="padding:40px;text-align:center;color:#666">Mapa no disponible</div>'; return; }
    map = L.map(el, { scrollWheelZoom: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, subdomains: 'abc', attribution: '© OpenStreetMap' }).addTo(map);
    var segs = [], cur = null, seg = null;
    run.points.forEach(function (p) {
      if (p.s !== seg) { cur = []; segs.push(cur); seg = p.s; }
      cur.push([p.lat, p.lon]);
    });
    var line = L.polyline(segs, { color: '#fc5200', weight: 5, opacity: .95, lineJoin: 'round' }).addTo(map);
    var first = run.points[0], last = run.points[run.points.length - 1];
    L.marker([last.lat, last.lon], { icon: L.divIcon({ className: '', html: '<div class="pin end"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), title: 'Final' }).addTo(map);
    L.marker([first.lat, first.lon], { icon: L.divIcon({ className: '', html: '<div class="pin start"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), title: 'Salida' }).addTo(map);
    map.fitBounds(line.getBounds(), { padding: [28, 28] });
    map.once('focus', function () { map.scrollWheelZoom.enable(); });
  }

  /* ---------- Perfil de elevación (SVG) ---------- */
  function drawElevation(a, run) {
    var box = document.getElementById('elev'), meta = document.getElementById('elevMeta');
    var prof = a.profile.filter(function (p) { return p.ele != null; });
    if (prof.length < 2) {
      box.innerHTML = '<p class="meta">Este recorrido no tiene datos de altitud. (Algunos teléfonos o navegadores no la entregan.)</p>';
      return;
    }
    meta.textContent = 'Mín. ' + Math.round(a.eleMin) + ' m · Máx. ' + Math.round(a.eleMax) + ' m · +' + Math.round(run.gain) + ' m / −' + Math.round(run.loss || a.loss) + ' m';
    var W = 600, H = 190, padL = 38, padR = 8, padT = 12, padB = 24;
    var maxD = prof[prof.length - 1].d || 1;
    var lo = Math.floor((a.eleMin - 5) / 10) * 10, hi = Math.ceil((a.eleMax + 5) / 10) * 10;
    if (hi - lo < 20) hi = lo + 20;
    var X = function (d) { return padL + (W - padL - padR) * d / maxD; };
    var Y = function (e) { return padT + (H - padT - padB) * (1 - (e - lo) / (hi - lo)); };
    var step = Math.max(1, Math.floor(prof.length / 600));
    var pts = [];
    for (var i = 0; i < prof.length; i += step) pts.push(prof[i]);
    if (pts[pts.length - 1] !== prof[prof.length - 1]) pts.push(prof[prof.length - 1]);
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + X(p.d).toFixed(1) + ' ' + Y(p.ele).toFixed(1); }).join('');
    var area = line + 'L' + X(maxD).toFixed(1) + ' ' + (H - padB) + 'L' + padL + ' ' + (H - padB) + 'Z';
    var grid = '';
    [lo, (lo + hi) / 2, hi].forEach(function (e) {
      grid += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(e) + '" y2="' + Y(e) + '" stroke="#e8e8e8"/>' +
        '<text x="' + (padL - 6) + '" y="' + (Y(e) + 4) + '" text-anchor="end" font-size="11" fill="#888">' + Math.round(e) + '</text>';
    });
    var kmStep = maxD > 20000 ? 5000 : maxD > 8000 ? 2000 : maxD > 3000 ? 1000 : 500;
    for (var d = 0; d <= maxD + 1; d += kmStep) {
      grid += '<text x="' + X(d) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="#888">' + A.fmtNum(d / 1000, kmStep < 1000 ? 1 : 0) + ' km</text>';
    }
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Perfil de elevación">' +
      '<defs><linearGradient id="eg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fc5200" stop-opacity=".45"/><stop offset="1" stop-color="#fc5200" stop-opacity=".05"/></linearGradient></defs>' +
      grid + '<path d="' + area + '" fill="url(#eg)"/><path d="' + line + '" fill="none" stroke="#fc5200" stroke-width="2" vector-effect="non-scaling-stroke"/>' +
      '<line id="eCursor" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#1b1b1b" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/>' +
      '</svg><div class="tip" id="eTip"></div>';
    // los textos del SVG se estiran con preserveAspectRatio="none"; se corrige su escala
    var svg = box.querySelector('svg');
    function fixText() {
      var sx = svg.clientWidth / W;
      if (!sx) return;
      svg.querySelectorAll('text').forEach(function (t) {
        var x = parseFloat(t.getAttribute('x'));
        t.setAttribute('transform', 'translate(' + x + ' 0) scale(' + (1 / sx) + ' 1) translate(' + (-x) + ' 0)');
      });
    }
    fixText();
    window.addEventListener('resize', fixText);

    var cursor = document.getElementById('eCursor'), tip = document.getElementById('eTip');
    function onMove(ev) {
      var r = svg.getBoundingClientRect();
      var cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      var sx = r.width / W;
      var d = Math.max(0, Math.min(maxD, (cx / sx - padL) / (W - padL - padR) * maxD));
      var lo2 = 0, hi2 = prof.length - 1;
      while (lo2 < hi2) { var mid = (lo2 + hi2) >> 1; if (prof[mid].d < d) lo2 = mid + 1; else hi2 = mid; }
      var p = prof[lo2];
      cursor.setAttribute('x1', X(p.d)); cursor.setAttribute('x2', X(p.d)); cursor.setAttribute('visibility', 'visible');
      tip.style.display = 'block';
      tip.style.left = Math.max(40, Math.min(r.width - 40, X(p.d) * sx)) + 'px';
      tip.textContent = A.fmtKm(p.d) + ' km · ' + Math.round(p.ele) + ' m';
      var idx = a.profile.indexOf(p);
      var gp = run.points[idx];
      if (map && gp) {
        if (!hoverMarker) hoverMarker = L.circleMarker([gp.lat, gp.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#1b1b1b', fillOpacity: 1 }).addTo(map);
        else hoverMarker.setLatLng([gp.lat, gp.lon]);
      }
    }
    function onLeave() {
      cursor.setAttribute('visibility', 'hidden'); tip.style.display = 'none';
      if (hoverMarker && map) { map.removeLayer(hoverMarker); hoverMarker = null; }
    }
    svg.addEventListener('mousemove', onMove);
    svg.addEventListener('touchstart', onMove, { passive: true });
    svg.addEventListener('touchmove', onMove, { passive: true });
    svg.addEventListener('mouseleave', onLeave);
    svg.addEventListener('touchend', onLeave);
  }

  /* ---------- Acciones ---------- */
  function rename(run) {
    A.dialog({ title: 'Nombre de la carrera', input: run.name,
      buttons: [{ label: 'Cancelar', value: null }, { label: 'Guardar', value: true, primary: true }] })
      .then(function (v) {
        if (v == null) return;
        v = v.trim(); if (!v) return;
        run.name = v;
        return A.Store.saveRun(run).then(function () {
          document.getElementById('runName').textContent = v;
          document.title = v + ' · Las Amazonas Corren';
        });
      });
  }
  var STRAVA_UPLOAD = 'https://www.strava.com/upload/select';
  var IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var IS_MOBILE = IS_IOS || /Android/i.test(navigator.userAgent);
  function sendToStrava(run) {
    if (A.isApp()) { sendToStravaApp(run); return; }
    var name = A.downloadGPX(run);
    var text;
    if (IS_IOS) {
      text = 'Si Safari pregunta, pulsa “Descargar”: el archivo “' + name + '” queda en Archivos › Descargas.\n\n' +
        'Después pulsa Abrir Strava y en la web de Strava:\n' +
        '1. Pulsa “aA” en la barra de direcciones › “Solicitar sitio web de escritorio”.\n' +
        '2. Inicia sesión si te lo pide.\n' +
        '3. Pulsa “Elegir archivos” › “Explorar” › Descargas y elige el archivo.\n' +
        '4. Pulsa “Guardar y ver”. En unos segundos aparece también en la app de Strava.';
    } else if (IS_MOBILE) {
      text = 'Se descargó “' + name + '”.\n\nPulsa Abrir Strava. En el menú ⋮ del navegador activa “Sitio de escritorio”, inicia sesión, pulsa “Elegir archivos”, elige el archivo de Descargas y pulsa “Guardar y ver”.';
    } else {
      text = 'Se descargó “' + name + '”.\n\nPulsa Abrir Strava, luego “Elegir archivos”, selecciona ese archivo de tus descargas y pulsa “Guardar y ver”.';
    }
    A.dialog({
      title: 'Archivo listo para Strava',
      text: text,
      buttons: [{ label: 'Cerrar', value: null }, { label: 'Abrir Strava', value: 'open', primary: true, href: STRAVA_UPLOAD }]
    });
  }
  /* App Android: el GPX se guarda en Descargas y Strava se abre en el navegador del teléfono */
  function sendToStravaApp(run) {
    var name = A.downloadGPX(run);
    A.dialog({
      title: 'Archivo listo para Strava',
      text: 'Se guardó “' + name + '” en la carpeta Descargas del teléfono.\n\n' +
        'Pulsa Abrir Strava (se abre en Chrome). En el menú ⋮ activa “Sitio de escritorio”, inicia sesión, pulsa “Elegir archivos”, elige el archivo de Descargas y pulsa “Guardar y ver”.\n\n' +
        'También puedes enviarlo por WhatsApp, Drive o correo con Compartir.',
      buttons: [{ label: 'Compartir', value: 'share' }, { label: 'Abrir Strava', value: 'open', primary: true, href: STRAVA_UPLOAD }],
      stack: true
    }).then(function (v) { if (v === 'share') A.exportGPX(run); });
  }
  /* Botón superior: envía la carrera abierta o deja elegir una */
  var currentRun = null;
  document.getElementById('btnStravaTop').addEventListener('click', function () {
    if (currentRun) { sendToStrava(currentRun); return; }
    A.Store.allRuns().then(function (runs) {
      if (!runs.length) {
        A.dialog({ title: 'Aún no hay carreras', text: 'Graba una carrera con el botón Correr y luego envíala a Strava desde aquí.',
          buttons: [{ label: 'Cerrar', value: null }, { label: 'Correr', value: 'run', primary: true }] })
          .then(function (v) { if (v === 'run') location.href = 'correr.html'; });
        return;
      }
      if (runs.length === 1) { sendToStrava(runs[0]); return; }
      var list = runs.slice(0, 6).map(function (r) {
        return { label: r.name + ' · ' + A.fmtDateShort(r.start) + ' · ' + A.fmtKm(r.distance) + ' km', value: r.id };
      });
      list.push({ label: 'Cancelar', value: null });
      A.dialog({ title: '¿Qué carrera quieres descargar?', buttons: list, stack: true }).then(function (id) {
        if (!id) return;
        var run = runs.filter(function (r) { return r.id === id; })[0];
        if (run) sendToStrava(run);
      });
    });
  });

  function removeRun(run) {
    A.dialog({ title: '¿Eliminar esta carrera?', text: 'Se borrará de este dispositivo y no se podrá recuperar. Si quieres conservarla, exporta antes el GPX.',
      buttons: [{ label: 'Cancelar', value: null }, { label: 'Eliminar', value: true, danger: true }] })
      .then(function (v) {
        if (!v) return;
        return A.Store.deleteRun(run.id).then(function () { A.toast('Carrera eliminada'); location.hash = '#/'; });
      });
  }

  document.getElementById('importFile').addEventListener('change', function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    var lastId = null, ok = 0, errors = [];
    files.reduce(function (p, f) {
      return p.then(function () {
        return f.text().then(function (txt) {
          var g = A.parseGPX(txt);
          var run = A.buildRun(g.points, { name: g.name || null, source: 'gpx' });
          return A.Store.allRuns().then(function (runs) {
            var dup = runs.filter(function (r) { return r.start === run.start; })[0];
            if (dup) { lastId = dup.id; errors.push(f.name + ': ya estaba guardada'); return; }
            return A.Store.saveRun(run).then(function () { ok++; lastId = run.id; });
          });
        }).catch(function (err) { errors.push(f.name + ': ' + err.message); });
      });
    }, Promise.resolve()).then(function () {
      if (errors.length) A.dialog({ title: ok ? 'Importadas ' + ok + ' carreras' : 'No se pudo importar', text: errors.join('\n') });
      else A.toast(ok === 1 ? 'Carrera importada' : ok + ' carreras importadas');
      if (files.length === 1 && lastId) location.hash = '#/run/' + encodeURIComponent(lastId);
      else route();
    });
  });

  function storageNote(n) {
    var app = A.inAppBrowser();
    var standalone = (window.navigator.standalone === true) || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
    var where = A.isApp() ? 'la app de este teléfono' : app ? 'el navegador de ' + app : standalone ? 'la app de la pantalla de inicio' : 'este navegador';
    var html = '<p class="store-note">' + n + (n === 1 ? ' carrera guardada' : ' carreras guardadas') + ' en ' + where + (A.isApp() ? '' : ' · ' + esc(location.host || 'archivo local')) + '</p>';
    if (app) html = '<div class="warn">Estás en el navegador interno de ' + app + ', que borra tus carreras al cerrarse. <a href="#" id="inappOpen">Abrir en Safari o Chrome</a>.</div>' + html;
    return html;
  }
  function showError(e) {
    view.innerHTML = '<main class="h-main"><div class="empty"><h2>No se pudieron leer tus carreras</h2><p>' + esc(e && e.message || e) +
      '</p><p>Si estás en modo incógnito, el navegador puede bloquear el almacenamiento local.</p></div></main>';
  }

  function route() {
    var m = location.hash.match(/^#\/run\/(.+)$/);
    if (m) renderRun(decodeURIComponent(m[1])); else renderList();
  }
  A.keepStorage();
  A.inAppNotice();
  window.addEventListener('hashchange', route);
  route();
})();
