/* Las Amazonas Corren · puente con la app Android (Capacitor)
   En la web no hace nada: AmzNative.isApp es false y el resto del código usa el navegador. */
(function (global) {
  'use strict';
  var Cap = global.Capacitor;
  var isApp = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  var SITE = 'https://loodico.com/lasamazonascorren/';

  if (!isApp) { global.AmzNative = { isApp: false }; return; }

  document.documentElement.classList.add('is-app');
  var reg = function (n) { try { return Cap.registerPlugin(n); } catch (e) { return Cap.Plugins && Cap.Plugins[n]; } };
  var BG = reg('BackgroundGeolocation');
  var FS = reg('Filesystem');
  var Share = reg('Share');
  var Notif = reg('LocalNotifications');

  /* ---------- GPS ----------
     modo 'fg': solo con la app abierta (para ver la posición antes de empezar)
     modo 'bg': sigue grabando con la pantalla bloqueada (servicio con notificación fija) */
  var KEY = 'amz-watcher';
  var current = null, mode = null, token = 0;
  function removeId(id) { if (id) BG.removeWatcher({ id: id }).catch(function () {}); }
  // Si la página anterior no pudo cerrar su vigilante de GPS, se cierra ahora
  try { removeId(sessionStorage.getItem(KEY)); sessionStorage.removeItem(KEY); } catch (e) {}

  function askNotifications() {
    if (!Notif) return Promise.resolve();
    return Notif.checkPermissions().then(function (p) {
      if (p.display === 'granted') return;
      return Notif.requestPermissions();
    }).catch(function () {});
  }

  function gpsStart(newMode, onPos, onErr) {
    if (mode === newMode && current) return Promise.resolve();
    var my = ++token, old = current;
    mode = newMode; current = null;
    var pre = newMode === 'bg' ? askNotifications() : Promise.resolve();
    return pre.then(function () {
      if (my !== token) return;
      var opts = { requestPermissions: true, stale: false, distanceFilter: 0 };
      if (newMode === 'bg') {
        opts.backgroundTitle = 'Las Amazonas Corren';
        opts.backgroundMessage = 'Grabando tu carrera. Toca para volver a la app.';
      }
      return BG.addWatcher(opts, function (loc, err) {
        if (err) {
          onErr({ code: err.code === 'NOT_AUTHORIZED' ? 1 : 2, message: err.message });
          return;
        }
        if (!loc) return;
        onPos({
          timestamp: loc.time || Date.now(),
          coords: {
            latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy,
            altitude: loc.altitude, altitudeAccuracy: loc.altitudeAccuracy,
            speed: loc.speed, heading: loc.bearing
          }
        });
      }).then(function (id) {
        if (my !== token) { removeId(id); return; }
        current = id;
        try { sessionStorage.setItem(KEY, id); } catch (e) {}
        removeId(old);   // se quita el anterior cuando el nuevo ya funciona
      });
    }).catch(function (e) { removeId(old); onErr({ code: 2, message: String(e && e.message || e) }); });
  }
  function gpsStop() {
    token++;
    removeId(current); current = null; mode = null;
    try { sessionStorage.removeItem(KEY); } catch (e) {}
  }
  global.addEventListener('pagehide', gpsStop);

  /* ---------- Archivos ---------- */
  function writeTo(directory, path, text) {
    return FS.writeFile({ path: path, data: text, directory: directory, encoding: 'utf8', recursive: true });
  }
  /* Guarda en la carpeta Descargas del teléfono (si no se puede, en Documentos) */
  function saveFile(name, text) {
    return writeTo('EXTERNAL_STORAGE', 'Download/' + name, text).then(function () { return 'Descargas'; })
      .catch(function () {
        return writeTo('DOCUMENTS', name, text).then(function () { return 'Documentos'; });
      });
  }
  /* Abre el menú de compartir de Android con el archivo (WhatsApp, Drive, correo…) */
  function shareFile(name, text, title) {
    return writeTo('CACHE', 'gpx/' + name, text).then(function (r) {
      return Share.share({ title: title || name, files: [r.uri], dialogTitle: 'Compartir carrera' });
    });
  }

  /* ---------- Enlaces ----------
     Las páginas del club (inicio, galería) y cualquier web externa se abren en el navegador del teléfono. */
  function openExternal(url) { global.location.href = url; }   // Capacitor la pasa al navegador
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href');
    if (/^(index|galeria|android)\.html/.test(href)) { e.preventDefault(); openExternal(SITE + href); return; }
    if (/^https?:/.test(href) && a.host !== location.host) { e.preventDefault(); openExternal(a.href); }
  }, true);

  global.AmzNative = {
    isApp: true, site: SITE,
    gps: { start: gpsStart, stop: gpsStop, mode: function () { return mode; } },
    saveFile: saveFile, shareFile: shareFile, openExternal: openExternal,
    openSettings: function () { return BG.openSettings().catch(function () {}); }
  };
})(window);
