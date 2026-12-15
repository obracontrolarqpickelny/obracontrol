const DB_NOMBRE = 'oc_compartidas';

function abrirDB() {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB_NOMBRE, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('cola', { keyPath: 'id' });
      r.result.createObjectStore('meta');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

async function recibirCompartido(request) {
  const base = new URL('./', self.location.href).href;
  try {
    const datos = await request.formData();
    const archivos = datos.getAll('archivos').filter((f) => f && f.size);
    if (!archivos.length) return Response.redirect(base + '?compartido=vacio', 303);
    const lote = Date.now().toString(36);
    const db = await abrirDB();
    await new Promise((ok, no) => {
      const tx = db.transaction('cola', 'readwrite');
      archivos.forEach((f, i) => {
        tx.objectStore('cola').put({
          id: lote + '_' + i,
          lote,
          orden: i,
          archivo: f,
          nombre: f.name || '',
          tipo: f.type || '',
          tam: f.size,
          recibido: Date.now(),
          pid: null,
          fecha: null,
          hora: null,
        });
      });
      tx.oncomplete = ok;
      tx.onerror = () => no(tx.error);
      tx.onabort = () => no(tx.error);
    });
    db.close();
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    ventanas.forEach((c) => c.postMessage({ tipo: 'oc-compartido', lote }));
    return Response.redirect(base + '?compartido=' + lote, 303);
  } catch (e) {
    return Response.redirect(base + '?compartido=error', 303);
  }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (!url.pathname.endsWith('/compartir')) return;
  if (e.request.method === 'POST') e.respondWith(recibirCompartido(e.request));
  else e.respondWith(Response.redirect(new URL('./', self.location.href).href, 303));
});

// ── Avisos del sistema ──
// Tocar el aviso abre (o trae al frente) el link de la obra.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || new URL('./form.html?app=1', self.location.href).href;
  e.waitUntil((async () => {
    const vs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const v = vs.find((c) => c.url.indexOf('form.html') >= 0);
    if (v) { await v.focus(); return; }
    await self.clients.openWindow(url);
  })());
});
// Aviso con la app cerrada (cuando el servidor lo mande): muestra el aviso y
// pone el número en el ícono donde el sistema lo permite.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { b: e.data ? e.data.text() : '' }; }
  const n = parseInt(d.n, 10) || 0;
  e.waitUntil((async () => {
    try { if (self.navigator && self.navigator.setAppBadge) { if (n) await self.navigator.setAppBadge(n); else if (self.navigator.clearAppBadge) await self.navigator.clearAppBadge(); } } catch (_) {}
    await self.registration.showNotification(d.t || 'ObraControl', {
      body: d.b || (n === 1 ? 'Tenés 1 aviso nuevo del estudio' : n ? 'Tenés ' + n + ' avisos nuevos del estudio' : 'Tenés un aviso nuevo del estudio'),
      tag: 'oc-avisos', renotify: true, icon: 'icono-192.png', badge: 'icono-192.png',
      data: { url: d.url || new URL('./form.html?app=1', self.location.href).href },
    });
  })());
});
