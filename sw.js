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
    const esArq = !!(e.notification.data && e.notification.data.arq);
    const v = vs.find((c) => esArq ? c.url.indexOf('form.html') < 0 : c.url.indexOf('form.html') >= 0);
    if (v) { await v.focus(); return; }
    await self.clients.openWindow(url);
  })());
});
// Aviso con la app cerrada: el servidor manda un aviso sin texto; acá se pide
// la bandeja de esta persona y se cuenta lo no leído con lo que este teléfono
// ya vio. Se muestra el aviso y, donde el sistema lo permite, el número.
function metaLeer(k) {
  return abrirDB().then((db) => new Promise((ok) => {
    const tx = db.transaction('meta', 'readonly');
    const r = tx.objectStore('meta').get(k);
    r.onsuccess = () => { ok(r.result || null); db.close(); };
    r.onerror = () => { ok(null); db.close(); };
  })).catch(() => null);
}
function contarNoLeidos(msgs, v) {
  const seen = (v && v.seen) || {}, res = {};
  ((v && v.res) || []).forEach((id) => { res[id] = 1; });
  return (msgs || []).filter((m) => {
    if (!m || m.tipo === 'biblioteca' || m.tipo === 'miobra') return false;
    const chat = m.chat || [], arq = chat.filter((c) => c && c.de === 'arq');
    if (m.ojo && !chat.length && !m.chatCerrado) return !m.pendId && !seen[m.id];
    const vis = seen[m.id] === 'v' ? '' : (seen[m.id] || '');
    if (arq.some((c) => String(c.ts) > vis)) return true;
    return !arq.length && !seen[m.id] && !m.ojo && !m.chatCerrado && !res[m.id];
  }).length;
}
function metaGuardar(k, v) {
  return abrirDB().then((db) => new Promise((ok) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(v, k);
    tx.oncomplete = () => { ok(); db.close(); };
    tx.onerror = () => { ok(); db.close(); };
  })).catch(() => null);
}
// Aviso de la mañana: el servidor dice el texto de hoy; cada teléfono lo muestra
// una sola vez. Si no contesta, sale el aviso común de la Bandeja.
async function avisoDelDia(arq) {
  if (!arq.api || !arq.eq) return null;
  try {
    const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), 20000);
    const u = arq.api + (arq.api.indexOf('?') >= 0 ? '&' : '?') + 'action=sync_inf_aviso_hoy&eq=' + encodeURIComponent(arq.eq);
    const j = await (await fetch(u, { signal: corte.signal })).json();
    clearTimeout(reloj);
    if (!j || !j.ok || !j.dia || !j.dia.t || (await metaLeer('diaVisto')) === j.dia.f) return null;
    await metaGuardar('diaVisto', j.dia.f);
    return { titulo: 'Buen día', texto: j.dia.t, tambienBandeja: (j.bdj || 0) > (j.dia.ts || 0) };
  } catch (_) { return null; }
}
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = {}; }
  e.waitUntil((async () => {
    let n = parseInt(d.n, 10) || 0;
    // Teléfono del arquitecto: aviso de que alguien le escribió (la app pone el número exacto al abrirse)
    const arq = await metaLeer('pushArq');
    if (arq && arq.url) {
      const dia = await avisoDelDia(arq);
      if (dia) {
        await self.registration.showNotification('☀️ ' + dia.titulo, {
          body: dia.texto, tag: 'oc-dia', renotify: true,
          icon: 'icono-192.png', badge: 'icono-192.png', data: { url: arq.url, arq: true },
        });
        if (!dia.tambienBandeja) return;
      }
      try { if (self.navigator && self.navigator.setAppBadge) await self.navigator.setAppBadge(); } catch (_) {}
      await self.registration.showNotification(d.t || 'ObraControl', {
        body: d.b || 'Tenés novedades en la Bandeja', tag: 'oc-arq', renotify: true,
        icon: 'icono-192.png', badge: 'icono-192.png', data: { url: arq.url, arq: true },
      });
      return;
    }
    const cfg = await metaLeer('push');
    if (!n && cfg && cfg.api) {
      try {
        const u = cfg.api + (cfg.api.indexOf('?') >= 0 ? '&' : '?') + 'action=bandeja&token=' + encodeURIComponent(cfg.token) + '&secreto=' + encodeURIComponent(cfg.sec) + '&clave=' + encodeURIComponent(cfg.clave || '');
        const j = await (await fetch(u)).json();
        if (j && j.ok) n = contarNoLeidos(j.mensajes, await metaLeer('vistos'));
      } catch (_) {}
    }
    try { if (self.navigator && self.navigator.setAppBadge) { if (n) await self.navigator.setAppBadge(n); else if (self.navigator.clearAppBadge) await self.navigator.clearAppBadge(); } } catch (_) {}
    await self.registration.showNotification(d.t || 'ObraControl', {
      body: d.b || (n === 1 ? 'Tenés 1 aviso nuevo del estudio' : n ? 'Tenés ' + n + ' avisos nuevos del estudio' : 'Hay novedades del estudio en tu obra'),
      tag: 'oc-avisos', renotify: true, icon: 'icono-192.png', badge: 'icono-192.png',
      data: { url: (cfg && cfg.url) || d.url || new URL('./form.html?app=1', self.location.href).href },
    });
  })());
});
