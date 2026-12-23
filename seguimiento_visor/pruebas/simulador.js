// Corre el apps_script.gs REAL contra un Drive simulado en memoria y sirve la carpeta del repo.
// Obras, personas y fotos inventadas. Uso: node simulador.js [puerto]  (o require desde las pruebas)
const fs = require('fs'), path = require('path'), vm = require('vm'), http = require('http'), crypto = require('crypto');
const RAIZ = path.resolve(__dirname, '..', '..');
const SECRETO = 'clave-de-prueba-compartida', EQUIPO = 'e'.repeat(48);
const CLAVE = { ana: 'a1'.repeat(24), beto: 'b2'.repeat(24) };

function casa(nombre, ancho) {
  const L = ancho, r = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const muro = (id, n, p) => ({ id, nombre: n, etapa: 'mamposteria', tipo: 'muro', z0: .3, z1: 3, e: p, h: [] });
  return {
    formato: 'seguimiento-obra/1', nombre, rol: 'PRUEBA', inicio: '2026-11-01', estado: 'En obra',
    etapas: [{ k: 'limpieza', n: 'Limpieza', d: '' }, { k: 'fundaciones', n: 'Fundaciones', d: '' }, { k: 'mamposteria', n: 'Mampostería', d: '' }, { k: 'techo', n: 'Techo', d: '' }],
    glosario: {}, guia: { tapado: [], reglas: ['Preguntar antes de perforar.'] }, estimado: ['Todo: es una casa de prueba.'],
    terminada: { resumen: 'Casa de prueba.', hizo: [] },
    modelo: {
      piso: .3, techo: { alta: [3.2, 3], media: [3.2, 3] }, zona_alta: [], lote: r(-3, -3, L + 3, 11), lote_cotas: { municipal: 14, norte: L + 6 }, obra: r(0, 0, L, 8), patio: r(L - 2, 3, L, 5), futuro_poly: [],
      muros: [r(0, 0, L, .2), r(0, 7.8, L, 8), r(0, 0, .2, 8), r(L - .2, 0, L, 8), r(5, 0, 5.2, 8)].map(pl => ({ pl, h: [] })), aberturas: [],
      ambientes: [{ nombre: 'Cocina', pl: r(.2, .2, 5, 7.8), c: [2.6, 4], area: 36, ancho: 4.8, largo: 7.6 }, { nombre: 'Estar', pl: r(5.2, .2, L - .2, 7.8), c: [L / 2 + 2.6, 4], area: 40, ancho: L - 5.4, largo: 7.6 }],
      elementos: [{ id: 'terreno', nombre: 'Terreno', etapa: 'limpieza', tipo: 'terreno', z0: 0, z1: .1, e: r(-3, -3, L + 3, 11), h: [] },
        { id: 'platea', nombre: 'Platea', etapa: 'fundaciones', tipo: 'platea', z0: .1, z1: .3, e: r(0, 0, L, 8), h: [] },
        muro('m-sur', 'Muro sur', r(0, 0, L, .2)), muro('m-norte', 'Muro norte', r(0, 7.8, L, 8)), muro('m-oeste', 'Muro oeste', r(0, .2, .2, 7.8)), muro('m-este', 'Muro este', r(L - .2, .2, L, 7.8)), muro('m-medio', 'Muro del medio', r(5, .2, 5.2, 7.8)),
        { id: 'losa', nombre: 'Losa', etapa: 'techo', tipo: 'losa', z0: 3, z1: 3.2, e: r(0, 0, L, 8), h: [], nota: 'INTERNO-DEL-MODELO' }]
    }
  };
}

// Foto inventada (PNG de 48x36): el mismo dibujo con otra «nota» da otros bytes
function dibujo(semilla, nota) {
  const an = 48, al = 36, filas = [], v = i => crypto.createHash('md5').update(semilla + '|' + i).digest()[0];
  for (let y = 0; y < al; y++) { const f = [0]; for (let x = 0; x < an; x++) { const g = v(Math.floor(x / 3) + '-' + Math.floor(y / 3)); f.push(g, g, 255 - g); } filas.push(Buffer.from(f)); }
  const tabla = [...Array(256)].map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const parte = (t, d) => { const c = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), r = Buffer.alloc(4); l.writeUInt32BE(d.length); let z = 0xffffffff; for (const b of c) z = tabla[(z ^ b) & 255] ^ (z >>> 8); r.writeUInt32BE((z ^ 0xffffffff) >>> 0); return Buffer.concat([l, c, r]); };
  const cab = Buffer.alloc(13); cab.writeUInt32BE(an, 0); cab.writeUInt32BE(al, 4); cab[8] = 8; cab[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), parte('IHDR', cab), parte('tEXt', Buffer.from('nota\0' + (nota || ''))), parte('IDAT', require('zlib').deflateSync(Buffer.concat(filas))), parte('IEND', Buffer.alloc(0))]);
}

function crear() {
  let reloj = Date.now(), n = 0;
  const archivos = new Map(), carpetas = new Map();
  const lista = a => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
  const blob = (d, m, nom) => ({ getBytes: () => [...Buffer.isBuffer(d) ? d : Buffer.from(d)].map(x => x > 127 ? x - 256 : x), getDataAsString: () => Buffer.from(d).toString('utf8'), getContentType: () => m, nom, d, m });
  class F { constructor(nom, m, d, p) { Object.assign(this, { id: 'DRIVE_' + (++n) + '_' + crypto.randomBytes(8).toString('hex'), nom, m, d: Buffer.from(d), p, u: ++reloj, publico: false }); archivos.set(this.id, this); }
    getId() { return this.id; } getName() { return this.nom; } setName(x) { this.nom = x; } getBlob() { return blob(this.d, this.m, this.nom); } setContent(t) { this.d = Buffer.from(t); this.u = ++reloj; } getLastUpdated() { return new Date(this.u); } getDateCreated() { return new Date(this.u); }
    getSize() { return this.d.length; } getMimeType() { return this.m; } setTrashed(x) { this.t = x; } isTrashed() { return !!this.t; } setSharing() { this.publico = true; } getParents() { return lista([this.p]); } }
  class C { constructor(nom, p) { Object.assign(this, { id: 'CARP_' + (++n), nom, p, cs: [], fs: [] }); carpetas.set(this.id, this); }
    getId() { return this.id; } getName() { return this.nom; } getFoldersByName(x) { return lista(this.cs.filter(c => c.nom === x)); } createFolder(x) { const c = new C(x, this); this.cs.push(c); return c; } getFolders() { return lista(this.cs); }
    getFilesByName(x) { return lista(this.fs.filter(f => f.nom === x && !f.t)); } getFiles() { return lista(this.fs.filter(f => !f.t)); } getFilesByType() { return this.getFiles(); } createFile(b) { const f = new F(b.nom, b.m, b.d, this); this.fs.push(f); return f; } setSharing() { this.publico = true; } }
  const raiz = new C('Mi unidad'), cache = new Map(), props = new Map();
  const firma = b => [...b].map(x => x > 127 ? x - 256 : x);
  // Lo justo de la API de Drive: listar una carpeta y bajar miniaturas
  const respuesta = (c, b) => ({ getResponseCode: () => c, getBlob: () => b, getContentText: () => b.getDataAsString() });
  function apiDrive(url) {
    const mini = /^https:\/\/mini\.prueba\/(.+)=s320$/.exec(url); if (mini) return respuesta(200, archivos.get(mini[1]).getBlob());
    const u = new URL(url), en = /^'([^']+)' in parents and trashed=false/.exec(u.searchParams.get('q') || '');
    if (u.pathname !== '/drive/v3/files' || !en) throw new Error('sin red: ' + url);
    const fs = carpetas.get(en[1]).fs.filter(f => !f.t).map(f => ({ id: f.id, name: f.nom, mimeType: f.m, size: String(f.d.length), appProperties: f.ap, createdTime: '2026-12-01T10:00:00Z', thumbnailLink: f.sinMini ? undefined : 'https://mini.prueba/' + f.id + '=s220' }));
    return respuesta(200, blob(JSON.stringify({ files: fs }), 'application/json', ''));
  }
  const ctx = {
    console, BigInt, JSON, Date, Math,
    DriveApp: { getFoldersByName: x => raiz.getFoldersByName(x), createFolder: x => raiz.createFolder(x), getFileById: i => { if (!archivos.has(i)) throw new Error('no existe'); return archivos.get(i); }, getFolderById: i => carpetas.get(i) || raiz, searchFiles: q => { const x = /"([^"]*)"/.exec(q)[1]; return lista([...archivos.values()].filter(a => q.startsWith('title =') ? a.nom === x : a.nom.includes(x) && !a.t)); }, Access: {}, Permission: {} },
    CacheService: { getScriptCache: () => ({ get: k => cache.has(k) ? cache.get(k) : null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.has(k) ? props.get(k) : null, setProperty: (k, v) => props.set(k, v) }) },
    LockService: { getScriptLock: () => ({ waitLock() { ctx.__locks++; }, tryLock: () => true, releaseLock() { } }) }, __locks: 0,
    ContentService: { MimeType: { JSON: 'j' }, createTextOutput: t => ({ t, setMimeType() { return this; } }) },
    Utilities: { DigestAlgorithm: { SHA_256: 1 }, Charset: {}, computeDigest: (_, s) => firma(crypto.createHash('sha256').update(String(s)).digest()), base64Encode: b => Buffer.from(b.map(x => x & 255)).toString('base64'), base64Decode: s => firma(Buffer.from(s, 'base64')), newBlob: (d, m, nom) => blob(Array.isArray(d) ? Buffer.from(d.map(x => x & 255)) : d, m, nom), getUuid: () => crypto.randomUUID(), formatDate: () => '2026-12-22', sleep() { } },
    UrlFetchApp: { fetch: u => apiDrive(u), fetchAll: l => l.map(x => apiDrive(x.url)) }, ScriptApp: { getOAuthToken: () => 'ficha' }, Session: { getScriptTimeZone: () => 'x' }, Logger: { log() { } }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'apps_script.gs'), 'utf8').replace(/var SECRETO = .*;/, () => "var SECRETO = '" + SECRETO + "';"), ctx);

  // ---- datos inventados
  const sis = raiz.createFolder('SISTEMA_GESTION_OBRAS'), obras = raiz.createFolder('fotos');
  const foto = nom => obras.createFile(blob(dibujo(nom), 'image/png', nom));
  const cA = obras.createFolder('A'), cB = obras.createFolder('B'), fwA = cA.createFolder('📷 Fotos WhatsApp'), fwB = cB.createFolder('📷 Fotos WhatsApp');
  const fw = (c, nom, sem, ap, m) => Object.assign(c.createFile(blob(dibujo(sem, 'fecha y lugar'), m || 'image/png', nom)), { ap });
  const f = { a1: foto('a1.png'), a2: foto('a2.png'), a3: foto('a3-no-publicada.png'), b1: foto('b1.png'),
    w1: fw(fwA, '2026-12-10 NORTE 001.png', 'a1.png', { ocFecha: '2026-12-10' }), w2: fw(fwA, '2026-12-10 NORTE 002.png', 'w2', { ocFecha: '2026-12-10' }), w3: fw(fwA, '2026-12-14 NORTE 003.png', 'w3'), wv: fw(fwA, '2026-12-10 NORTE 004.mp4', 'v', {}, 'video/mp4'), wb: fw(fwB, '2026-12-10 SUR 001.png', 'wb', {}) };
  const ph = (x, c) => ({ id: 'ph' + x.id.slice(0, 8), url: 'https://drive.google.com/thumbnail?id=' + x.id + '&sz=w800', driveId: x.id, caption: c, comments: [{ text: 'COMENTARIO-INTERNO' }] });
  const base = { updatedAt: '2026-12-10T10:00:00.000Z' };
  const D = {
    user: { name: 'Prueba' }, _revs: [], tombstones: [], tareas: [], materiales: [], matIngresos: [], alertas: [], checklists: [], documentos: [], enlaces: [], comentarios: [], mensajesColab: [], formulariosPendientes: [], carpetas: [], auditLog: [],
    projects: [{ id: 'obraA1', name: 'Casa Prueba Norte', driveFolderId: cA.id, status: 'En ejecucion', ...base }, { id: 'obraB2', name: 'Casa Prueba Sur', driveFolderId: cB.id, status: 'En ejecucion', ...base }],
    colaboradores: [{ id: 'colAna', projectId: 'obraA1', name: 'Ana Prueba', role: 'Propietario', estado: 'aceptado', phone: '1', segClave: CLAVE.ana, ...base }, { id: 'colBeto', projectId: 'obraB2', name: 'Beto Prueba', role: 'Cliente', estado: 'aceptado', phone: '2', segClave: CLAVE.beto, ...base }, { id: 'colCapataz', projectId: 'obraA1', name: 'Capataz', role: 'Capataz', estado: 'aceptado', segClave: 'c3'.repeat(24), ...base }],
    visitas: [{ id: 'visA', projectId: 'obraA1', title: 'Muros de la cocina', date: '2026-12-10', description: 'Se levantaron los muros de la cocina.', observations: 'OBSERVACION-PRIVADA', estado: 'finalizada', photos: [ph(f.a1, 'Muro oeste'), ph(f.a2, 'Vista general'), ph(f.a3, 'FOTO-NO-ELEGIDA')], ...base },
      { id: 'visA2', projectId: 'obraA1', title: 'Losa', date: '2026-12-15', description: 'BORRADOR-SECRETO de la losa.', observations: '', estado: 'borrador', photos: [], ...base },
      { id: 'visB', projectId: 'obraB2', title: 'Visita del sur', date: '2026-12-11', description: 'TEXTO-DE-LA-OBRA-SUR', observations: '', estado: 'finalizada', photos: [ph(f.b1, 'Sur')], ...base }],
    notas: [{ id: 'notaA', projectId: 'obraA1', tipo: 'registro', titulo: 'Pago al herrero', texto: 'Se pagaron $ 450.000', fecha: '2026-12-12', ...base }, { id: 'notaP', projectId: 'obraA1', tipo: 'personal', titulo: 'Personal', texto: 'NOTA-PERSONAL', fecha: '2026-12-12', ...base }],
    economia: [{ id: 'ecoA', projectId: 'obraA1', tipo: 'egreso', concepto: 'Hierro', monto: 777123, fecha: '2026-12-12', alPropietario: true, ...base }]
  };
  const datos = sis.createFile(blob(JSON.stringify(D), 'application/json', 'ObraControl_datos.json'));
  sis.createFile(blob(JSON.stringify({ equipos: [{ id: 'eq1', nombre: 'Prueba', activo: true, huella: crypto.createHash('sha256').update(EQUIPO).digest('hex') }] }), 'application/json', 'SYNC_EQUIPOS.json'));

  const S = {
    ctx, raiz, f, D, archivos,
    post: b => JSON.parse(ctx.doPost({ postData: { contents: typeof b === 'string' ? b : JSON.stringify(b) } }).t),
    get: p => JSON.parse(ctx.doGet({ parameter: p }).t),
    informes: (a, x) => S.get({ action: 'sync_inf_' + a, eq: EQUIPO, ...x }),
    enviar: (token, clave, x) => S.post({ secreto: SECRETO, clave, payload: { id: 'inf_' + token, token, obraName: 'x', ayudante: 'y', mensajeGeneral: 'INFORME-DE-' + token, ...x } }),
    bandeja: (token, clave) => S.get({ action: 'bandeja', secreto: SECRETO, token, clave }),
    estudio: (a, pid, x) => S.post({ accion: 'sync_seg_' + a, eq: EQUIPO, pid, ...x }),
    prop: (clave, a, x) => S.post({ accion: 'seg_' + a, clave, ...x }),
    leer: () => JSON.parse(datos.d.toString()),
    // un cambio guardado por la app: pasa por sync_escribir, como en la vida real
    guardar: fn => { const d = S.leer(); fn(d); const rev = 'r' + crypto.randomBytes(4).toString('hex'); d._revs.push(rev); return S.post({ accion: 'sync_escribir', eq: EQUIPO, base: datos.u, rev, datos: JSON.stringify(d) }); },
    seguimiento: () => { const o = raiz.cs.find(c => c.nom === 'ObraControl_Datos'); return o ? o.cs.find(c => c.nom === '_SEGUIMIENTO') : null; }
  };
  // la bandeja que la app ya le publica a cada propietario («Mi obra»)
  for (const [t, o] of [['colAna', 'Casa Prueba Norte'], ['colBeto', 'Casa Prueba Sur']]) S.post({ accion: 'sync_bandeja', eq: EQUIPO, token: t, mensajes: [{ id: '_miObra', tipo: 'miobra', titulo: 'Mi obra', resumen: { v: 1, obra: o, cfg: {}, avance: null }, fechaEnvio: '2026-12-10T10:00:00Z' }] });
  return S;
}

function servir(S, puerto) {
  const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/json' };
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname === '/exec') {
      let b = ''; q.setEncoding('utf8'); q.on('data', c => b += c); q.on('end', () => { let j; try { j = q.method === 'POST' ? S.post(b) : S.get(Object.fromEntries(u.searchParams)); } catch (e) { j = { ok: false, error: String(e) }; } r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(j)); }); return;
    }
    const a = path.join(RAIZ, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!a.startsWith(RAIZ) || a.includes('.git') || !fs.existsSync(a) || !fs.statSync(a).isFile()) { r.statusCode = 404; return r.end('no'); }
    r.setHeader('Content-Type', tipos[path.extname(a)] || 'text/plain'); r.end(fs.readFileSync(a));
  });
  return new Promise(ok => srv.listen(puerto || 0, '127.0.0.1', () => ok(srv)));
}
module.exports = { dibujo, crear, servir, casa, SECRETO, EQUIPO, CLAVE };
if (require.main === module) servir(crear(), +process.argv[2] || 8815).then(s => console.log('http://127.0.0.1:' + s.address().port));
