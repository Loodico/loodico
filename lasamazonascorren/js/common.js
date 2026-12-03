/* Las Amazonas Corren · utilidades compartidas: almacenamiento local, cálculos y GPX.
   Todo se guarda en este dispositivo (IndexedDB). Nada se envía a ningún servidor. */
(function (global) {
  'use strict';

  /* ---------- IndexedDB ---------- */
  var dbPromise = null;
  function openDB() {
    if (!dbPromise) {
      dbPromise = new Promise(function (resolve, reject) {
        var req = indexedDB.open('amazonas-corren', 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains('runs')) db.createObjectStore('runs', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
      });
    }
    return dbPromise;
  }
  function tx(store, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var r = fn(t.objectStore(store));
        t.oncomplete = function () { resolve(r && r.result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }
  var Store = {
    saveRun: function (run) { return tx('runs', 'readwrite', function (s) { return s.put(run); }); },
    getRun: function (id) { return tx('runs', 'readonly', function (s) { return s.get(id); }); },
    allRuns: function () {
      return tx('runs', 'readonly', function (s) { return s.getAll(); }).then(function (list) {
        return (list || []).sort(function (a, b) { return b.start - a.start; });
      });
    },
    countRuns: function () { return tx('runs', 'readonly', function (s) { return s.count(); }); },
    deleteRun: function (id) { return tx('runs', 'readwrite', function (s) { return s.delete(id); }); },
    setState: function (k, v) { return tx('state', 'readwrite', function (s) { return s.put(v, k); }); },
    getState: function (k) { return tx('state', 'readonly', function (s) { return s.get(k); }); },
    delState: function (k) { return tx('state', 'readwrite', function (s) { return s.delete(k); }); }
  };

  /* ---------- Geometría y estadísticas ---------- */
  var R = 6371008.8;
  function hav(a, b) {
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad, dLon = (b.lon - a.lon) * toRad;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  var MOVING_SPEED = 0.5;   // m/s: por debajo se considera detenida
  var ELE_STEP = 4;         // m: histéresis para el desnivel (el GPS es ruidoso)

  /* Desnivel con suavizado + histéresis. Mismo método en vivo y en el resumen. */
  function ElevationGain() { this.smooth = null; this.ref = null; this.gain = 0; this.loss = 0; }
  ElevationGain.prototype.add = function (ele) {
    if (ele == null || isNaN(ele)) return this.smooth;
    this.smooth = this.smooth == null ? ele : this.smooth * 0.7 + ele * 0.3;
    if (this.ref == null) { this.ref = this.smooth; return this.smooth; }
    var diff = this.smooth - this.ref;
    if (diff >= ELE_STEP) { this.gain += diff; this.ref = this.smooth; }
    else if (diff <= -ELE_STEP) { this.loss -= diff; this.ref = this.smooth; }
    return this.smooth;
  };

  /* Analiza una lista de puntos {lat,lon,ele,t,s}. s = número de tramo (cambia tras una pausa). */
  function analyze(points, opts) {
    opts = opts || {};
    var out = { distance: 0, movingTime: 0, totalTime: 0, gain: 0, loss: 0, maxSpeed: 0,
      eleMin: null, eleMax: null, profile: [], splits: [] };
    if (!points || !points.length) return out;
    var eg = new ElevationGain();
    var dist = 0, mov = 0;
    var cum = [];
    var splitStartMov = 0, splitStartEle = null, nextKm = 1000, splitGain = new ElevationGain();
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (i > 0) {
        var q = points[i - 1];
        if (p.s === q.s) {
          var d = hav(q, p), dt = (p.t - q.t) / 1000;
          if (dt > 0) {
            dist += d;
            if (d / dt >= MOVING_SPEED) mov += dt * 1000;
          }
        }
      }
      var se = eg.add(p.ele);
      splitGain.add(p.ele);
      if (se != null) {
        if (out.eleMin == null || se < out.eleMin) out.eleMin = se;
        if (out.eleMax == null || se > out.eleMax) out.eleMax = se;
      }
      cum.push({ d: dist, mt: mov, t: p.t });
      out.profile.push({ d: dist, ele: se });
      while (dist >= nextKm) {
        out.splits.push({ km: nextKm / 1000, distance: 1000, time: mov - splitStartMov, gain: splitGain.gain });
        splitStartMov = mov; nextKm += 1000; splitGain = new ElevationGain(); splitGain.add(p.ele);
      }
    }
    var rest = dist - (nextKm - 1000);
    if (rest > 50) out.splits.push({ km: dist / 1000, distance: rest, time: mov - splitStartMov, gain: splitGain.gain, partial: true });
    // velocidad máxima: ventanas de >=10 s dentro del mismo tramo, para evitar picos del GPS
    var j = 0;
    for (var k = 1; k < cum.length; k++) {
      while (j < k && (cum[k].t - cum[j].t > 30000 || points[j].s !== points[k].s)) j++;
      var jj = j;
      while (jj + 1 < k && cum[k].t - cum[jj + 1].t >= 10000) jj++;
      var wdt = (cum[k].t - cum[jj].t) / 1000;
      if (wdt >= 10 && points[jj].s === points[k].s) {
        var v = (cum[k].d - cum[jj].d) / wdt;
        if (v > out.maxSpeed && v < 12) out.maxSpeed = v;
      }
    }
    out.distance = dist;
    out.movingTime = mov;
    out.totalTime = opts.end && opts.start ? opts.end - opts.start : points[points.length - 1].t - points[0].t;
    out.gain = eg.gain; out.loss = eg.loss;
    return out;
  }

  /* ---------- Formato ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtClock(ms, alwaysHours) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (h || alwaysHours) return pad(h) + ':' + pad(m) + ':' + pad(sec);
    return m + ':' + pad(sec);
  }
  function fmtDuration(ms) {
    var s = Math.round(ms / 1000);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (h) return h + 'h ' + pad(m) + 'm';
    return m + ':' + pad(sec);
  }
  function fmtNum(n, dec) { return n.toFixed(dec).replace('.', ','); }
  function fmtKm(m, dec) { return fmtNum(m / 1000, dec == null ? 2 : dec); }
  function fmtKmh(mps) { return fmtNum(mps * 3.6, 1); }
  /* ritmo en min/km a partir de m/s */
  function fmtPace(mps) {
    if (!mps || mps < 0.3) return '–:––';
    var spk = 1000 / mps;
    if (spk >= 3600) return '–:––';
    var m = Math.floor(spk / 60), s = Math.round(spk % 60);
    if (s === 60) { m++; s = 0; }
    return m + ':' + pad(s);
  }
  var MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  function fmtDate(ms) {
    var d = new Date(ms);
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() +
      ' · ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function fmtDateShort(ms) {
    var d = new Date(ms);
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }
  function defaultName(ms) {
    var h = new Date(ms).getHours();
    if (h >= 5 && h < 12) return 'Carrera de mañana';
    if (h >= 12 && h < 19) return 'Carrera de tarde';
    return 'Carrera de noche';
  }

  /* ---------- GPX ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c];
    });
  }
  function toGPX(run) {
    var lines = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push('<gpx version="1.1" creator="Las Amazonas Corren" xmlns="http://www.topografix.com/GPX/1/1" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
      'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">');
    lines.push(' <metadata><name>' + esc(run.name) + '</name><time>' + new Date(run.start).toISOString() + '</time></metadata>');
    lines.push(' <trk>');
    lines.push('  <name>' + esc(run.name) + '</name>');
    lines.push('  <type>running</type>');
    var seg = null;
    run.points.forEach(function (p) {
      if (p.s !== seg) {
        if (seg !== null) lines.push('  </trkseg>');
        lines.push('  <trkseg>');
        seg = p.s;
      }
      var pt = '   <trkpt lat="' + p.lat.toFixed(7) + '" lon="' + p.lon.toFixed(7) + '">';
      if (p.ele != null && !isNaN(p.ele)) pt += '<ele>' + p.ele.toFixed(1) + '</ele>';
      pt += '<time>' + new Date(p.t).toISOString() + '</time></trkpt>';
      lines.push(pt);
    });
    if (seg !== null) lines.push('  </trkseg>');
    lines.push(' </trk>');
    lines.push('</gpx>');
    return lines.join('\n');
  }

  function parseGPX(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('El archivo no es un GPX válido.');
    var pts = [];
    var segs = doc.getElementsByTagName('trkseg');
    var lists = segs.length ? Array.prototype.slice.call(segs) : [doc];
    lists.forEach(function (seg, si) {
      var nodes = seg.getElementsByTagName(segs.length ? 'trkpt' : 'rtept');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var timeEl = n.getElementsByTagName('time')[0];
        var eleEl = n.getElementsByTagName('ele')[0];
        var t = timeEl ? Date.parse(timeEl.textContent) : NaN;
        pts.push({
          lat: parseFloat(n.getAttribute('lat')), lon: parseFloat(n.getAttribute('lon')),
          ele: eleEl ? parseFloat(eleEl.textContent) : null, t: t, s: si
        });
      }
    });
    pts = pts.filter(function (p) { return !isNaN(p.lat) && !isNaN(p.lon); });
    if (pts.length < 2) throw new Error('El GPX no tiene suficientes puntos.');
    if (pts.some(function (p) { return isNaN(p.t); })) throw new Error('El GPX no tiene horas en los puntos; no se puede calcular el tiempo.');
    var nameEl = doc.querySelector('trk > name') || doc.querySelector('metadata > name');
    return { name: nameEl ? nameEl.textContent.trim() : '', points: pts };
  }

  function buildRun(points, extra) {
    extra = extra || {};
    var start = extra.start || points[0].t;
    var end = extra.end || points[points.length - 1].t;
    var a = analyze(points, { start: start, end: end });
    return {
      id: extra.id || ('r' + start + '-' + Math.random().toString(36).slice(2, 7)),
      name: extra.name || defaultName(start),
      start: start, end: end,
      source: extra.source || 'gps',
      points: points,
      distance: a.distance, movingTime: a.movingTime, totalTime: a.totalTime,
      gain: a.gain, loss: a.loss, maxSpeed: a.maxSpeed
    };
  }

  function fileNameFor(run) {
    var d = new Date(run.start);
    var base = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes());
    var slug = run.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
    return base + '_' + (slug || 'carrera') + '.gpx';
  }

  /* Comparte (móvil) o descarga (escritorio) el GPX */
  function exportGPX(run) {
    var xml = toGPX(run);
    var name = fileNameFor(run);
    var N = global.AmzNative;
    if (N && N.isApp) {           // App Android: menú de compartir del sistema
      return N.shareFile(name, xml, run.name).catch(function (err) {
        if (err && /cancel/i.test(err.message || '')) return;
        download(new Blob([xml], { type: 'application/gpx+xml' }), name);
      });
    }
    var blob = new Blob([xml], { type: 'application/gpx+xml' });
    var file = null;
    try { file = new File([blob], name, { type: 'application/gpx+xml' }); } catch (e) { /* navegador antiguo */ }
    var coarse = global.matchMedia && global.matchMedia('(pointer: coarse)').matches;
    if (coarse && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: run.name }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        download(blob, name);
      });
    }
    download(blob, name);
    return Promise.resolve();
  }
  /* Solo descarga el GPX (sin menú de compartir) y devuelve el nombre del archivo */
  function downloadGPX(run) {
    var name = fileNameFor(run);
    download(new Blob([toGPX(run)], { type: 'application/gpx+xml' }), name);
    return name;
  }
  function download(blob, name) {
    var N = global.AmzNative;
    if (N && N.isApp) {           // App Android: se guarda en la carpeta Descargas del teléfono
      blob.text().then(function (txt) { return N.saveFile(name, txt); })
        .then(function (where) { toast('Guardado en ' + where + ': ' + name, 3500); })
        .catch(function (e) { dialog({ title: 'No se pudo guardar el archivo', text: String(e && e.message || e) }); });
      return;
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /* ---------- Ajustes ---------- */
  // En la app Android el GPS sigue con la pantalla bloqueada, así que no hace falta mantenerla encendida
  var DEFAULTS = { autoPause: true, wakeLock: !(global.AmzNative && global.AmzNative.isApp), maxAccuracy: 35, voiceKm: false };
  function getSettings() {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('amazonas-ajustes') || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function saveSettings(s) { try { localStorage.setItem('amazonas-ajustes', JSON.stringify(s)); } catch (e) {} }

  /* ---------- Diálogo propio (sin alert/confirm) ---------- */
  function dialog(opts) {
    return new Promise(function (resolve) {
      var back = document.createElement('div');
      back.className = 'modal-back';
      var box = document.createElement('div');
      box.className = 'modal';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      if (opts.title) { var h = document.createElement('h2'); h.textContent = opts.title; box.appendChild(h); }
      if (opts.text) { var p = document.createElement('p'); p.textContent = opts.text; box.appendChild(p); }
      var input = null;
      if (opts.input != null) {
        input = document.createElement('input');
        input.type = 'text'; input.value = opts.input; input.maxLength = 80;
        box.appendChild(input);
      }
      var row = document.createElement('div'); row.className = 'modal-actions' + (opts.stack ? ' stack' : '');
      (opts.buttons || [{ label: 'Aceptar', value: true, primary: true }]).forEach(function (b) {
        var btn = document.createElement(b.href ? 'a' : 'button');
        if (b.href) { btn.href = b.href; if (!b.self) { btn.target = '_blank'; btn.rel = 'noopener'; } } else btn.type = 'button';
        btn.textContent = b.label;
        btn.className = 'btn ' + (b.primary ? 'btn-primary' : b.danger ? 'btn-danger' : 'btn-ghost');
        btn.onclick = function () {
          var v = input && b.value === true ? input.value : b.value;
          if (b.href) setTimeout(function () { close(v); }, 0); else close(v);   // deja que el enlace se abra antes de cerrar
        };
        row.appendChild(btn);
      });
      box.appendChild(row);
      back.appendChild(box);
      back.addEventListener('click', function (e) { if (e.target === back) close(null); });
      document.addEventListener('keydown', onKey);
      function onKey(e) { if (e.key === 'Escape') close(null); }
      function close(v) { document.removeEventListener('keydown', onKey); back.remove(); resolve(v); }
      document.body.appendChild(back);
      (input || row.querySelector('.btn-primary') || row.lastChild).focus();
      if (input) input.select();
    });
  }

  function toast(msg, ms) {
    var t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('out'); }, ms || 2600);
    setTimeout(function () { t.remove(); }, (ms || 2600) + 400);
  }

  /* Pide al navegador que no borre los datos de esta web por falta de espacio */
  function keepStorage() {
    try { if (navigator.storage && navigator.storage.persist) return navigator.storage.persist().catch(function () { return false; }); } catch (e) {}
    return Promise.resolve(false);
  }
  /* Navegadores dentro de otras apps (Instagram, Facebook, etc.) pueden borrar los datos al cerrarse */
  function inAppBrowser() {
    var ua = navigator.userAgent || '';
    var m = ua.match(/FBAN|FBAV|Instagram|WhatsApp|Line\/|TikTok|musical_ly|Snapchat|Twitter|LinkedInApp|GSA\//);
    return m ? m[0].replace('/', '') : null;
  }
  /* Aviso para salir del navegador interno de Instagram/Facebook/etc. hacia Safari o Chrome */
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function externalUrl() {
    var url = location.href.split('#')[0];
    if (isIOS()) return 'x-safari-' + url;                     // abre Safari (iOS 17 o más reciente)
    if (/Android/i.test(navigator.userAgent)) {
      return 'intent://' + url.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end';
    }
    return url;
  }
  function inAppNotice(force) {
    var app = inAppBrowser();
    if (!app) return Promise.resolve(null);
    if (!force) { try { if (sessionStorage.getItem('amz-inapp-ok')) return Promise.resolve(null); } catch (e) {} }
    var ios = isIOS();
    var browser = ios ? 'Safari' : 'Chrome';
    return dialog({
      title: 'Abre la app en ' + browser,
      text: 'Estás dentro del navegador de ' + app + '. Ese navegador borra tus carreras al cerrarse, por eso solo ves la última.\n\n' +
        'Pulsa “Abrir en ' + browser + '”. Si no funciona, toca ⋯ (arriba a la derecha) › “Abrir en navegador externo”.\n\n' +
        'Mejor aún: ya en ' + browser + ', instálala en tu pantalla de inicio (' + (ios ? 'Compartir ↑ › “Añadir a pantalla de inicio”' : 'menú ⋮ › “Añadir a pantalla de inicio”') +
        ') y ábrela siempre desde ese icono, no desde Instagram.',
      buttons: [
        { label: 'Abrir en ' + browser, value: 'open', primary: true, href: externalUrl(), self: true },
        { label: 'Copiar enlace', value: 'copy' },
        { label: 'Seguir aquí (no se guardarán bien)', value: 'stay' }
      ],
      stack: true
    }).then(function (v) {
      if (v === 'copy') {
        var url = location.href.split('#')[0];
        var done = function () { toast('Enlace copiado. Pégalo en ' + browser + '.', 3500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { toast(url, 6000); });
        else toast(url, 6000);
      }
      if (v === 'stay') { try { sessionStorage.setItem('amz-inapp-ok', '1'); } catch (e) {} }
      return v;
    });
  }

  /* ---------- App en la pantalla de inicio ---------- */
  function isApp() { return !!(global.AmzNative && global.AmzNative.isApp); }
  function isStandalone() {
    return isApp() || navigator.standalone === true || (global.matchMedia && matchMedia('(display-mode: standalone)').matches);
  }
  var installEvent = null;
  global.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvent = e; });
  if (!isApp() && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    global.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  function installHelp() {
    if (installEvent) {           // Android / Chrome: muestra el diálogo de instalación del sistema
      var ev = installEvent; installEvent = null;
      ev.prompt();
      return ev.userChoice.catch(function () {});
    }
    var ios = isIOS();
    var steps = ios
      ? '1. Abre esta página en Safari.\n2. Pulsa Compartir (el cuadrado con la flecha ↑).\n3. Elige “Añadir a pantalla de inicio” y pulsa “Añadir”.'
      : '1. Abre esta página en Chrome.\n2. Pulsa el menú ⋮ (arriba a la derecha).\n3. Elige “Añadir a pantalla de inicio” o “Instalar app”.';
    return dialog({
      title: 'Añadir a la pantalla de inicio',
      text: steps + '\n\nDespués abre la app siempre desde ese icono: así todas tus carreras se guardan en el mismo sitio.' +
        (ios ? '\n\nOjo: en iPhone la app del icono y Safari guardan las carreras por separado. Si tienes carreras en Safari que quieres conservar, descárgalas antes e impórtalas en la app.' : ''),
      buttons: [{ label: 'Entendido', value: true, primary: true }]
    });
  }

  // Si el navegador muestra la página desde su caché al volver atrás, se recarga para no usar datos viejos
  global.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });

  global.Amz = {
    Store: Store, hav: hav, analyze: analyze, ElevationGain: ElevationGain, MOVING_SPEED: MOVING_SPEED,
    fmtClock: fmtClock, fmtDuration: fmtDuration, fmtNum: fmtNum, fmtKm: fmtKm, fmtKmh: fmtKmh, fmtPace: fmtPace,
    fmtDate: fmtDate, fmtDateShort: fmtDateShort, defaultName: defaultName,
    toGPX: toGPX, parseGPX: parseGPX, buildRun: buildRun, exportGPX: exportGPX, downloadGPX: downloadGPX,
    getSettings: getSettings, saveSettings: saveSettings, keepStorage: keepStorage, inAppBrowser: inAppBrowser, inAppNotice: inAppNotice, isStandalone: isStandalone, isApp: isApp, installHelp: installHelp, dialog: dialog, toast: toast
  };
})(window);
