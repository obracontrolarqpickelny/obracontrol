/**
 * ═══════════════════════════════════════════════════════════════════
 *  ObraControl Pro — Servidor de informes (Google Apps Script)
 * ═══════════════════════════════════════════════════════════════════
 *
 *  Qué hace:
 *   - Recibe los informes que envían los colaboradores (con fotos).
 *   - Los guarda en TU Google Drive, ordenados por obra y colaborador.
 *   - Tu app los levanta sola, sin WhatsApp de por medio.
 *
 *  Instalación: ver INSTALAR_BACKEND.md
 *
 *  IMPORTANTE: cambiá SECRETO por una clave tuya antes de implementar.
 * ═══════════════════════════════════════════════════════════════════
 */

// ─── CONFIGURACIÓN ────────────────────────────────────────────────
var SECRETO = 'CAMBIAME-por-una-clave-larga-y-unica-1234';
var CARPETA_RAIZ = 'ObraControl_Datos';

// Tope de fotos que se devuelven juntas en una sola respuesta (bytes de base64).
// Por encima de esto la app las pide de a una para no trabarse.
var TOPE_RESPUESTA = 25 * 1024 * 1024; // las fotos ahora viajan en buena calidad

// ─── UTILIDADES DE CARPETAS ───────────────────────────────────────

/** Devuelve la subcarpeta `nombre` dentro de `padre`, creándola si no existe. */
function _carpeta(padre, nombre) {
  nombre = String(nombre || 'sin_nombre').replace(/[\/\\:*?"<>|]/g, '_').trim() || 'sin_nombre';
  var it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

/** Carpeta raíz del sistema, en la raíz de tu Drive. */
function _raiz() {
  // Si al pegar el script se borró la línea de CARPETA_RAIZ, se usa la de siempre
  // en vez de fallar ("CARPETA_RAIZ is not defined" rompía todos los envíos).
  var nombre = (typeof CARPETA_RAIZ !== 'undefined' && CARPETA_RAIZ) ? CARPETA_RAIZ : 'ObraControl_Datos';
  var it = DriveApp.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : DriveApp.createFolder(nombre);
}

/** Bandeja: acá viven los informes que la app todavía no incorporó. */
function _inbox() {
  return _carpeta(_raiz(), '_BANDEJA');
}

/**
 * Bandeja del colaborador: lo que el arquitecto le asigna (tareas, checklists,
 * avisos de carpeta). Antes esto viajaba SOLO dentro del link; si el arquitecto
 * asignaba algo después, el colaborador con el link viejo no veía nada.
 */
function _carpetaBandejaColab() {
  return _carpeta(_raiz(), '_BANDEJA_COLAB');
}

/** Carpeta navegable ObraControl_Datos/<obra>/<colaborador>/ */
function _carpetaColab(obraName, colabName) {
  var obra = _carpeta(_raiz(), obraName || 'Obra sin nombre');
  return _carpeta(obra, colabName || 'Colaborador');
}

function _json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function _archivoPorNombre(carpeta, nombre) {
  var it = carpeta.getFilesByName(nombre);
  return it.hasNext() ? it.next() : null;
}

// ─── RECEPCIÓN DE INFORMES (lo que manda el colaborador) ──────────

/**
 * El colaborador envía acá. Se usa Content-Type: text/plain a propósito:
 * evita el preflight CORS, que Apps Script no sabe responder.
 */
function doPost(e) {
  // Seguimiento de obra: el propietario solo lee, no hace falta esperar turno
  try {
    var crudo = (e && e.postData && e.postData.contents) || '';
    if (crudo.length < 2000 && crudo.indexOf('"seg_') >= 0) {
      var seg = JSON.parse(crudo);
      if (String(seg.accion || '').indexOf('seg_') === 0) return _segPost(seg);
    }
  } catch (err) { return _json({ ok: false, error: 'No se pudo leer el seguimiento. Probá de nuevo.' }); }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return _json({ ok: false, error: 'Servidor ocupado, reintentá en unos segundos.' });
  }

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return _json({ ok: false, error: 'Sin datos en la petición.' });
    }

    var body = JSON.parse(e.postData.contents);

    // Buzón de DOT: tiene su propio permiso (no usa la clave de los colaboradores)
    if (String(body.accion || '').indexOf('dot_') === 0) return _dotPost(body);
    // Equipos vinculados: tienen su propio permiso (SYNC_EQUIPOS.json)
    if (String(body.accion || '').indexOf('sync_') === 0) return _syncPost(body);

    if (String(body.secreto || '') !== SECRETO) {
      return _json({ ok: false, error: 'Clave incorrecta.' });
    }

    if (body.accion === 'bandeja') return _json({ ok: false, soloEstudio: true, error: 'Hace falta un equipo vinculado del estudio.' });

    // El teléfono del cliente activa o quita los avisos
    if (body.accion === 'push_alta' || body.accion === 'push_baja') {
      var tkp = String(body.token || '');
      if (tkp.charAt(0) === '_') return _json({ ok: false, soloEstudio: true, error: 'Hace falta un equipo vinculado del estudio.' });
      var accP = _colabAcceso(tkp, body.clave);
      if (accP !== 'ok') return _colabNo(accP);
      return _pushAnotar(tkp, body.sub, body.accion === 'push_alta');
    }

    var payload = body.payload;
    if (!payload) return _json({ ok: false, error: 'Falta el informe.' });

    // Quien fue dado de baja, o usa un link anulado, no manda más. Si no se pueden
    // leer los datos el informe se guarda igual: no se pierde nada.
    var accI = 'ok';
    try { accI = _colabAcceso(payload.token, body.clave); } catch (err) { console.warn('acceso: ' + err); }
    if (accI === 'baja' || accI === 'anulado') return _colabNo(accI);

    var id = String(payload.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
    var obraName = payload.obraName || payload.obraId || 'Obra';
    var colabName = payload.ayudante || 'Colaborador';
    var ahora = new Date();

    // 1. Guardar el informe completo (con fotos base64 adentro) en la bandeja.
    //    La app lo consume tal cual: es exactamente el mismo formato que ya entiende.
    var inbox = _inbox();
    // Reenviar el mismo informe lo reemplaza, pero nadie pisa el de otra persona
    var deOtro = _archivoPorNombre(inbox, id + '.meta.json');
    if (deOtro) {
      var tkOtro = '';
      try { tkOtro = String(_dotLeerJSON(deOtro).token || ''); } catch (err) {}
      if (tkOtro !== String(payload.token || '')) id += '_' + Utilities.getUuid().slice(0, 8);
    }
    var nombreData = id + '.data.json';
    var viejo = _archivoPorNombre(inbox, nombreData);
    if (viejo) viejo.setTrashed(true); // reenvío del mismo informe → reemplazar

    inbox.createFile(Utilities.newBlob(
      JSON.stringify(payload), 'application/json', nombreData
    ));

    // 2. Guardar un resumen liviano aparte, para que listar sea rápido
    //    aunque el informe pese varios MB.
    var meta = {
      id: id,
      recibido: ahora.toISOString(),
      fecha: payload.fecha || ahora.toISOString(),
      obraId: payload.obraId || '',
      obraName: obraName,
      token: payload.token || '',
      ayudante: colabName,
      modo: payload.mode || 'informe',
      resumen: _resumir(payload)
    };
    var nombreMeta = id + '.meta.json';
    var viejoMeta = _archivoPorNombre(inbox, nombreMeta);
    if (viejoMeta) viejoMeta.setTrashed(true);
    inbox.createFile(Utilities.newBlob(
      JSON.stringify(meta), 'application/json', nombreMeta
    ));

    // 3. Copia navegable en Drive: las fotos como archivos de imagen reales,
    //    dentro de ObraControl_Datos/<obra>/<colaborador>/
    var guardadas = 0;
    try {
      guardadas = _archivarAdjuntos(payload, obraName, colabName, ahora, id);
    } catch (err) {
      // Si falla el archivado el informe YA está guardado. No se pierde nada.
      console.error('archivado: ' + err);
    }

    // 4. Aviso al teléfono del arquitecto (punto o número en el ícono)
    if (payload.mode !== 'visto') { try { _pushAvisarArq(); } catch (err) { console.warn('aviso arq: ' + err); } }

    return _json({ ok: true, id: id, fotosGuardadas: guardadas, recibido: meta.recibido });

  } catch (err) {
    return _json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/** Texto corto describiendo el informe, para la lista. */
function _resumir(p) {
  var t = [];
  if (p.mode === 'visto') return 'Abrió el link (aceptó la invitación)';
  if (p.mode === 'carpeta') {
    t.push((p.archivos || []).length + ' archivo(s)');
    return t.join(' · ');
  }
  if (p.mensajeGeneral) t.push('Mensaje');
  if ((p.movimientos || []).length) t.push(p.movimientos.length + ' movim.');
  if ((p.tareas || []).length) t.push(p.tareas.length + ' tarea(s)');
  if ((p.materialesExistentes || []).length) t.push(p.materialesExistentes.length + ' material(es)');
  if ((p.materialesPedidos || []).length) t.push(p.materialesPedidos.length + ' a pedir');
  if ((p.materialesIngresados || []).length) t.push(p.materialesIngresados.length + ' recibido(s)');
  if (p.checklist && p.checklist.titulo) t.push('Checklist');
  return t.join(' · ') || 'Informe';
}

/**
 * Recorre el informe, encuentra las imágenes base64 y las guarda como
 * archivos de verdad en Drive, para que puedas navegarlas desde Drive.
 */
function _archivarAdjuntos(payload, obraName, colabName, fecha, id) {
  var destino = _carpetaColab(obraName, colabName);
  var sello = Utilities.formatDate(fecha, Session.getScriptTimeZone(), 'yyyy-MM-dd_HHmm');
  var n = 0;

  function guardar(dataUrl, etiqueta) {
    if (!dataUrl || typeof dataUrl !== 'string' || dataUrl.indexOf('data:') !== 0) return;
    var coma = dataUrl.indexOf(',');
    if (coma < 0) return;
    var cabecera = dataUrl.substring(5, coma);
    var mime = cabecera.split(';')[0] || 'image/jpeg';
    var ext = mime.indexOf('png') >= 0 ? 'png' : mime.indexOf('pdf') >= 0 ? 'pdf' : 'jpg';
    var bytes = Utilities.base64Decode(dataUrl.substring(coma + 1));
    var nombre = sello + '_' + String(etiqueta || 'foto').replace(/[^\w\sáéíóúñÁÉÍÓÚÑ-]/g, '').trim().slice(0, 40) + '.' + ext;
    destino.createFile(Utilities.newBlob(bytes, mime, nombre));
    n++;
  }

  // Carpeta compartida: lista de archivos sueltos
  (payload.archivos || []).forEach(function (f) {
    if (f && f.data) guardar(f.data, f.nombre || 'archivo');
  });

  // Fotos embebidas en cada sección del informe. Antes se guardaba sólo la
  // primera de tareas, movimientos y materiales; ahora todas, de todas las
  // secciones, y con el comentario de cada foto en el nombre del archivo.
  function fotosDe(x, etiqueta) {
    if (!x) return;
    var lista = (x.fotos && x.fotos.length) ? x.fotos : (x.foto ? [{ src: x.foto, nota: x.fotoNota || '' }] : []);
    lista.forEach(function (f, k) {
      if (!f) return;
      guardar(f.src || f.url, etiqueta + (lista.length > 1 ? '_' + (k + 1) : '') + (f.nota ? ' - ' + f.nota : ''));
    });
  }
  (payload.comentarios || []).forEach(function (c, i) { fotosDe(c, 'comentario_' + String(c.texto || i).slice(0, 20)); });
  (payload.tareas || []).forEach(function (t, i) { fotosDe(t, 'tarea_' + (t.titulo || i)); });
  (payload.movimientos || []).forEach(function (m, i) { fotosDe(m, 'movim_' + (m.concepto || i)); });
  (payload.materialesExistentes || []).forEach(function (m, i) { fotosDe(m, 'material_' + (m.nombre || i)); });
  (payload.materialesIngresados || []).forEach(function (m, i) { fotosDe(m, 'recibido_' + (m.nombre || i)); });
  if (payload.checklist) fotosDe(payload.checklist, 'checklist_' + (payload.checklist.titulo || ''));

  // Copia del informe en texto, para tener el respaldo legible junto a las fotos
  try {
    destino.createFile(Utilities.newBlob(
      JSON.stringify(payload, null, 2), 'application/json', sello + '_informe_' + id + '.json'
    ));
  } catch (err) {}

  return n;
}

// ─── AVISOS EN EL TELÉFONO DEL CLIENTE (web push) ─────────────────
// Cuando publicás la bandeja de alguien y hay algo nuevo del estudio, le llega
// un aviso a los teléfonos donde lo activó, aunque tenga la app cerrada. El
// aviso no lleva texto: el teléfono pide su bandeja y cuenta lo no leído.
// Las claves de firma (VAPID) se crean solas la primera vez y quedan en las
// propiedades del script: no hay que pegar ninguna clave.
// ── Firma ES256 (P-256) para los avisos web (VAPID), sin librerías ──
var _EC = (function () {
  var P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  var N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  var GX = BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
  var GY = BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5');
  var Z = BigInt(0), U = BigInt(1), D2 = BigInt(2), D3 = BigInt(3);
  function md(a, m) { var r = a % m; return r < Z ? r + m : r; }
  function inv(a, m) { var t = Z, nt = U, r = m, nr = md(a, m); while (nr !== Z) { var q = r / nr; var x = t - q * nt; t = nt; nt = x; x = r - q * nr; r = nr; nr = x; } return md(t, m); }
  // Jacobianas: (X, Y, Z)
  function dbl(p) {
    if (p[2] === Z || p[1] === Z) return [U, U, Z];
    var X = p[0], Y = p[1], Zz = p[2];
    var d = md(Y * Y, P), s = md(BigInt(4) * X * d, P), zz = md(Zz * Zz, P);
    var m = md(D3 * (X - zz) * (X + zz), P);
    var x3 = md(m * m - D2 * s, P);
    var y3 = md(m * (s - x3) - BigInt(8) * d * d, P);
    var z3 = md(D2 * Y * Zz, P);
    return [x3, y3, z3];
  }
  function add(p, q) {
    if (p[2] === Z) return q; if (q[2] === Z) return p;
    var z1 = md(p[2] * p[2], P), z2 = md(q[2] * q[2], P);
    var u1 = md(p[0] * z2, P), u2 = md(q[0] * z1, P);
    var s1 = md(p[1] * z2 * q[2], P), s2 = md(q[1] * z1 * p[2], P);
    if (u1 === u2) return s1 === s2 ? dbl(p) : [U, U, Z];
    var h = md(u2 - u1, P), r = md(s2 - s1, P), hh = md(h * h, P), hhh = md(hh * h, P);
    var x3 = md(r * r - hhh - D2 * u1 * hh, P);
    var y3 = md(r * (u1 * hh - x3) - s1 * hhh, P);
    var z3 = md(h * p[2] * q[2], P);
    return [x3, y3, z3];
  }
  function mul(k, x, y) {
    var R = [U, U, Z], Q = [x, y, U], b = k.toString(2);
    for (var i = 0; i < b.length; i++) { R = dbl(R); if (b[i] === '1') R = add(R, Q); }
    var zi = inv(R[2], P), zi2 = md(zi * zi, P);
    return [md(R[0] * zi2, P), md(R[1] * zi2 * zi, P)];
  }
  function bytes2big(b) { var h = ''; for (var i = 0; i < b.length; i++) h += ((b[i] & 255) + 256).toString(16).slice(1); return BigInt('0x' + (h || '0')); }
  function big2bytes(v, n) { var h = v.toString(16); while (h.length < n * 2) h = '0' + h; var o = []; for (var i = 0; i < n; i++) o.push(parseInt(h.substr(i * 2, 2), 16)); return o; }
  return {
    N: N,
    publica: function (d) { var q = mul(d, GX, GY); return [4].concat(big2bytes(q[0], 32), big2bytes(q[1], 32)); },
    privadaDe: function (bytes32) { return md(bytes2big(bytes32), N - U) + U; },
    // hash: bytes del SHA-256 del mensaje; nonce: bytes de un PRF(d, hash)
    firmar: function (d, hash, nonce) {
      var e = bytes2big(hash), k = md(bytes2big(nonce), N - U) + U;
      for (;;) {
        var r = md(mul(k, GX, GY)[0], N);
        var s = md(inv(k, N) * (e + r * d), N);
        if (r !== Z && s !== Z) return big2bytes(r, 32).concat(big2bytes(s, 32));
        k = md(k + U, N - U) + U;
      }
    },
    big2bytes: big2bytes, bytes2big: bytes2big
  };
})();
function _b64u(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
function _bytesU(b) { return b.map(function (x) { return x & 255; }); }
function _bytesS(b) { return b.map(function (x) { x = x & 255; return x > 127 ? x - 256 : x; }); }
function _pushClaves() {
  var pr = PropertiesService.getScriptProperties(), d = pr.getProperty('push_vapid_d');
  if (!d) {
    var semilla = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Date.now());
    d = _EC.privadaDe(_bytesU(semilla)).toString(16);
    pr.setProperty('push_vapid_d', d);
  }
  var dd = BigInt('0x' + d);
  return { d: dd, pub: _b64u(_bytesS(_EC.publica(dd))) };
}
function _pushJwt(aud, k) {
  var enc = function (o) { return _b64u(Utilities.newBlob(JSON.stringify(o)).getBytes()); };
  var cuerpo = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://obracontrolarqpickelny.github.io' });
  var h = _bytesU(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, cuerpo, Utilities.Charset.UTF_8));
  var dB = _EC.big2bytes(k.d, 32);
  var nonce = _bytesU(Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, _bytesS(h), _bytesS(dB)));
  return cuerpo + '.' + _b64u(_bytesS(_EC.firmar(k.d, h, nonce)));
}
function _pushSubs(tk) { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('push_' + tk) || '[]'); } catch (e) { return []; } }
function _pushGuardarSubs(tk, l) { PropertiesService.getScriptProperties().setProperty('push_' + tk, JSON.stringify(l.slice(-6))); }
// Lo nuevo del estudio en la bandeja: cada mensaje suyo en una charla y cada aviso sin charla
function _pushMarcas(mensajes) {
  var out = [];
  (mensajes || []).forEach(function (m) {
    if (!m || m.tipo === 'biblioteca' || m.tipo === 'miobra') return;
    var arq = (m.chat || []).filter(function (c) { return c && c.de === 'arq'; });
    arq.forEach(function (c) { out.push('c:' + c.id); });
    if (!arq.length && !m.ojo && !m.chatCerrado && (!m.estadoColab || m.estadoColab === 'nuevo')) out.push('m:' + m.id);
    // Algo nuevo que el estudio le compartió con el ojito
    if (!arq.length && m.ojo && !m.pendId && !m.chatCerrado) out.push('o:' + m.id);
  });
  return out;
}
function _pushAvisar(tk, mensajes) {
  var subs = _pushSubs(tk), pr = PropertiesService.getScriptProperties();
  var marcas = _pushMarcas(mensajes), clave = 'pushv_' + tk;
  var antes = pr.getProperty(clave);
  pr.setProperty(clave, JSON.stringify(marcas.slice(-400)));
  if (!subs.length || antes === null) return 0;
  var vistas = {}; try { JSON.parse(antes).forEach(function (x) { vistas[x] = 1; }); } catch (e) {}
  if (!marcas.some(function (x) { return !vistas[x]; })) return 0;
  var k = _pushClaves(), quedan = [], n = 0;
  subs.forEach(function (s) {
    try {
      var u = String(s.endpoint || ''); var aud = u.match(/^https:\/\/[^\/]+/); if (!aud) return;
      var r = UrlFetchApp.fetch(u, { method: 'post', muteHttpExceptions: true, payload: '',
        headers: { TTL: '86400', Urgency: 'normal', Authorization: 'vapid t=' + _pushJwt(aud[0], k) + ', k=' + k.pub } });
      var c = r.getResponseCode();
      if (c === 404 || c === 410) return; // ese teléfono dio de baja los avisos
      quedan.push(s); if (c >= 200 && c < 300) n++;
    } catch (e) { quedan.push(s); }
  });
  _pushGuardarSubs(tk, quedan);
  return n;
}

// Cuando un colaborador o el propietario manda algo, le llega un aviso al
// teléfono del arquitecto (se anota desde su app con el token '_arq').
function _pushAvisarArq() {
  if (!_pushSubs('_arq').length) return 0;
  // El teléfono mira esto para saber si el aviso es de la Bandeja o el de la mañana
  PropertiesService.getScriptProperties().setProperty('aviso_bdj', String(Date.now()));
  return _pushMandarArq();
}
function _pushMandarArq() {
  var subs = _pushSubs('_arq'); if (!subs.length) return 0;
  var k = _pushClaves(), quedan = [], n = 0;
  subs.forEach(function (s) {
    try {
      var u = String(s.endpoint || ''); var aud = u.match(/^https:\/\/[^\/]+/); if (!aud) return;
      var r = UrlFetchApp.fetch(u, { method: 'post', muteHttpExceptions: true, payload: '',
        headers: { TTL: '86400', Urgency: 'normal', Authorization: 'vapid t=' + _pushJwt(aud[0], k) + ', k=' + k.pub } });
      var c = r.getResponseCode();
      if (c === 404 || c === 410) return;
      quedan.push(s); if (c >= 200 && c < 300) n++;
    } catch (e) { quedan.push(s); }
  });
  _pushGuardarSubs('_arq', quedan);
  return n;
}

// ─── AVISO DE LA MAÑANA ───────────────────────────────────────────
// Una vez por día, cerca de las 8, el teléfono del arquitecto recibe qué vence
// hoy. Sale del disparador de cada hora (completarZips). Solo lee los datos: no
// cambia nada. Las reglas son las mismas que usa «☀️ Hoy» en la app.
function _avisoMonto(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var t = String(v || '').replace(/[^\d.,-]/g, ''); if (!t) return 0;
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(/[.,]/g, '');
  var x = parseFloat(t); return isFinite(x) ? x : 0;
}
function _avisoHoyCuenta(d, hoy) {
  var r = { hoy: 0, vencidas: 0, visitas: 0, sinValor: 0 }, abiertas = {}, idx = {};
  (d.projects || []).forEach(function (p) { if (p && !p.cerrada) abiertas[p.id] = 1; });
  var busca = function (tbl, id) {
    if (!idx[tbl]) { idx[tbl] = {}; (d[tbl] || []).forEach(function (x) { if (x) idx[tbl][x.id] = x; }); }
    return idx[tbl][id];
  };
  var hecha = function (n, prof) {
    if (n.hecha) return true;
    var v = (n.derivados || []).filter(function (x) { return x && x.id && x.tbl !== 'economia'; })
      .map(function (x) { return { t: x.tbl, it: busca(x.tbl, x.id) }; }).filter(function (x) { return x.it; });
    return v.length > 0 && v.every(function (x) {
      if (x.t === 'tareas') return x.it.status === 'completada';
      if (x.t === 'comentarios') return !!x.it.cumplido;
      if (x.t === 'checklists') return (x.it.items || []).length > 0 && x.it.items.every(function (i) { return i.done; });
      if (x.t === 'notas') return prof < 5 && hecha(x.it, prof + 1);
      return false;
    });
  };
  (d.notas || []).forEach(function (n) {
    if (!n || !abiertas[n.projectId]) return;
    if (n.tipo === 'adicional' && !(_avisoMonto(n.monto) > 0)) r.sinValor++;
    if (n.tipo !== 'pendiente') return;
    var v = String(n.vence || '').slice(0, 10);
    if (!v || v > hoy || hecha(n, 0)) return;
    if (v === hoy) r.hoy++; else r.vencidas++;
  });
  (d.visitas || []).forEach(function (v) { if (v && abiertas[v.projectId] && String(v.date || '').slice(0, 10) === hoy) r.visitas++; });
  return r;
}
// «Hoy vencen 2 tareas y tenés 1 adicional sin valor». Vacío = no hay nada que avisar.
function _avisoHoyTexto(r, lunes) {
  // Solo por adicionales sin valor no se molesta todos los días: los lunes
  if (!r.hoy && !r.vencidas && !r.visitas && !(r.sinValor && lunes)) return '';
  var p = [], ten = [];
  if (r.hoy) p.push(r.hoy === 1 ? 'vence 1 tarea' : 'vencen ' + r.hoy + ' tareas');
  if (r.visitas) ten.push(r.visitas === 1 ? '1 visita hoy' : r.visitas + ' visitas hoy');
  if (r.vencidas) ten.push(r.vencidas === 1 ? '1 tarea vencida' : r.vencidas + ' tareas vencidas');
  if (r.sinValor) ten.push(r.sinValor === 1 ? '1 adicional sin valor' : r.sinValor + ' adicionales sin valor');
  var lista = ten.length > 1 ? ten.slice(0, -1).join(', ') + ' y ' + ten[ten.length - 1] : (ten[0] || '');
  if (!p.length) return 'Tenés ' + lista;
  return 'Hoy ' + p[0] + (lista ? (ten.length > 1 ? '. Además tenés ' : ' y tenés ') + lista : '');
}
function _avisoManana() {
  var hora = parseInt(Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'H'), 10);
  if (hora < 8 || hora > 11) return; // si el disparador se atrasó, más tarde ya no sirve
  var pr = PropertiesService.getScriptProperties(), hoy = _dotHoy();
  var antes = {}; try { antes = JSON.parse(pr.getProperty('aviso_dia') || '{}'); } catch (e) {}
  if (antes.f === hoy || !_pushSubs('_arq').length) return;
  var lunes = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'u') === '1';
  var t = _avisoHoyTexto(_avisoHoyCuenta(_dotDatos(), hoy), lunes);
  // Se anota antes de mandar: si algo falla no se repite cada hora
  pr.setProperty('aviso_dia', JSON.stringify({ f: hoy, ts: Date.now(), t: t }));
  if (t) _pushMandarArq();
}

// ─── QUIÉN PUEDE QUÉ ──────────────────────────────────────────────
// SECRETO viaja en todos los links, así que solo no abre nada:
//  - Leer o sacar informes y publicar bandejas: solo equipos vinculados del estudio
//    (acciones sync_inf_* y sync_bandeja, con el permiso de SYNC_EQUIPOS.json).
//  - Cada persona lee SU bandeja y SUS archivos: con la clave propia de su link, o
//    con el id de su link viejo mientras el estudio no lo anule (soloClave).
/** Colaboradores según los datos de la app: { id: {h: huella, p: obra, r: propietario, b: baja, s: solo con clave} }.
 *  Se guarda junto con la versión del archivo: una baja vale desde el guardado. */
function _colabs() {
  var f = _dotArchivoDatos(), ver = _syncVersion(f), c = CacheService.getScriptCache(), v = null;
  try { v = JSON.parse(c.get('colabs') || 'null'); } catch (err) {}
  if (v && v.ver === ver) return v.m;
  var d = _dotLeerJSON(f), obras = {}, m = {};
  (d.projects || []).forEach(function (p) { if (p && p.id) obras[p.id] = 1; });
  (d.colaboradores || []).forEach(function (co) {
    if (!co || !co.id) return;
    var k = String(co.segClave || '');
    m['c_' + co.id] = {
      h: k.length >= 32 ? _syncHuella(k) : '', p: obras[co.projectId] ? co.projectId : '',
      r: /^(cliente|propietario)$/i.test(String(co.role || '').trim()) ? 1 : 0,
      b: (co.deletedAt || co.estado === 'revocado') ? 1 : 0, s: co.soloClave ? 1 : 0
    };
  });
  try { c.put('colabs', JSON.stringify({ ver: ver, m: m }), 21600); } catch (err) {} // si no entra, se lee cada vez
  return m;
}
/** 'ok', 'nuevo' (todavía no llegó a los datos), 'baja' o 'anulado' (link viejo). */
function _colabAcceso(token, clave) {
  var co = _colabs()['c_' + String(token || '')];
  if (!co) return 'nuevo';
  if (co.b) return 'baja';
  if (co.h && String(clave || '').length >= 32 && _syncHuella(clave) === co.h) return 'ok';
  return co.s ? 'anulado' : 'ok';
}
function _colabNo(a) {
  return _json({ ok: false, sinAcceso: a, error: a === 'anulado' ? 'Este link ya no vale. Pedile al estudio el link nuevo.' : 'Este acceso no está habilitado.' });
}

/** Informes recibidos. Llega con el equipo del estudio ya comprobado. */
function _informesGet(accion, p) {
  // El teléfono del arquitecto pregunta qué dice el aviso de hoy
  if (accion === 'aviso_hoy') {
    var pA = PropertiesService.getScriptProperties(), dA = {};
    try { dA = JSON.parse(pA.getProperty('aviso_dia') || '{}'); } catch (err) {}
    return _json({ ok: true, dia: (dA.t && dA.f === _dotHoy()) ? dA : null, bdj: parseInt(pA.getProperty('aviso_bdj') || '0', 10) || 0 });
  }

  // Lista liviana de informes pendientes (sin fotos).
  if (accion === 'list') {
    var inbox = _inbox();
    var it = inbox.getFilesByType('application/json');
    var out = [];
    while (it.hasNext()) {
      var f = it.next();
      if (f.getName().indexOf('.meta.json') < 0) continue;
      try {
        out.push(JSON.parse(f.getBlob().getDataAsString()));
      } catch (err) {}
    }
    out.sort(function (a, b) { return String(a.recibido).localeCompare(String(b.recibido)); });
    return _json({ ok: true, informes: out });
  }

  // Un informe completo, con sus fotos adentro.
  if (accion === 'get') {
    var inbox2 = _inbox();
    var fd = _archivoPorNombre(inbox2, String(p.id || '') + '.data.json');
    if (!fd) return _json({ ok: false, error: 'Informe no encontrado.' });
    var texto = fd.getBlob().getDataAsString();
    if (texto.length > TOPE_RESPUESTA) {
      return _json({ ok: false, error: 'Informe demasiado grande.', grande: true });
    }
    return _json({ ok: true, payload: JSON.parse(texto) });
  }

  // Recuperar un informe ya incorporado, con sus fotos: se usa cuando en la app
  // las fotos quedaron como "no sincronizadas". Busca la copia que se guardó al
  // recibirlo (ObraControl_Datos/<obra>/<colaborador>/..._informe_<id>.json) y,
  // si no está, el original que quedó en la papelera de la bandeja.
  if (accion === 'recuperar') {
    var idR = String(p.id || '').replace(/["'\\]/g, '');
    if (!idR) return _json({ ok: false, error: 'Falta el id.' });
    var cand = DriveApp.searchFiles('title contains "_informe_' + idR + '.json" and trashed = false');
    var fR = cand.hasNext() ? cand.next() : null;
    if (!fR) {
      var cand2 = DriveApp.searchFiles('title = "' + idR + '.data.json"');
      fR = cand2.hasNext() ? cand2.next() : null;
    }
    if (!fR) return _json({ ok: false, error: 'No encontré la copia de ese informe.' });
    var txtR = fR.getBlob().getDataAsString();
    if (txtR.length > TOPE_RESPUESTA) return _json({ ok: false, error: 'Informe demasiado grande.', grande: true });
    return _json({ ok: true, payload: JSON.parse(txtR) });
  }

  // Marcar como incorporado: sale de la bandeja (la copia navegable queda).
  if (accion === 'ack') {
    var inbox3 = _inbox();
    var id3 = String(p.id || '');
    ['.data.json', '.meta.json'].forEach(function (suf) {
      var f = _archivoPorNombre(inbox3, id3 + suf);
      if (f) f.setTrashed(true);
    });
    return _json({ ok: true });
  }

  return _json({ ok: false, error: 'Acción desconocida: ' + accion });
}
function _bandejaPublicar(body) {
  // El arquitecto publica la bandeja de un colaborador (no es un informe).
  var tk = String(body.token || '');
  if (!tk) return _json({ ok: false, error: 'Falta el colaborador.' });
  var carpBandeja = _carpetaBandejaColab();
  var nombreB = tk + '.json';
  var viejoB = _archivoPorNombre(carpBandeja, nombreB);
  if (viejoB) viejoB.setTrashed(true);
  carpBandeja.createFile(Utilities.newBlob(
    JSON.stringify({ token: tk, mensajes: body.mensajes || [], actualizado: new Date().toISOString() }),
    'application/json', nombreB
  ));
  var avisados = 0;
  try { avisados = _pushAvisar(tk, body.mensajes || []); } catch (err) { console.warn('avisos: ' + err); }
  return _json({ ok: true, guardados: (body.mensajes || []).length, avisados: avisados });
}
function _pushAnotar(tkp, sp, alta) {
  if (!tkp || !sp || !sp.endpoint || String(sp.endpoint).indexOf('https://') !== 0) return _json({ ok: false, error: 'Faltan datos.' });
  var ls = _pushSubs(tkp).filter(function (x) { return x.endpoint !== sp.endpoint; });
  if (alta) ls.push({ endpoint: String(sp.endpoint), alta: new Date().toISOString() });
  _pushGuardarSubs(tkp, ls);
  return _json({ ok: true, telefonos: ls.length });
}

// ─── CONSULTA (lo que hace tu app) ────────────────────────────────

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    var accion = p.action || 'ping';

    if (String(accion).indexOf('dot_') === 0) return _dotGet(p);
    if (String(accion).indexOf('sync_') === 0) return _syncGet(p);

    if (accion === 'ping') {
      // Chequeo de conexión: no expone nada si la clave está mal.
      if (String(p.secreto || '') !== SECRETO) {
        return _json({ ok: false, error: 'Clave incorrecta.' });
      }
      return _json({ ok: true, mensaje: 'Conectado', version: 3 });
    }

    if (String(p.secreto || '') !== SECRETO) {
      return _json({ ok: false, error: 'Clave incorrecta.' });
    }

    if (['list', 'get', 'recuperar', 'ack', 'aviso_hoy'].indexOf(accion) >= 0) return _json({ ok: false, soloEstudio: true, error: 'Hace falta un equipo vinculado del estudio.' });

    // Clave pública para que el teléfono active los avisos
    if (accion === 'push_clave') return _json({ ok: true, clave: _pushClaves().pub });

    // El colaborador pide su bandeja (lo que el arquitecto le asignó).
    if (accion === 'bandeja') {
      var tkg = String(p.token || '');
      if (!tkg) return _json({ ok: false, error: 'Falta el colaborador.' });
      var accB = _colabAcceso(tkg, p.clave);
      if (accB !== 'ok') return _colabNo(accB);
      var fb = _archivoPorNombre(_carpetaBandejaColab(), tkg + '.json');
      if (!fb) return _json({ ok: true, mensajes: [] });
      try {
        var datos = JSON.parse(fb.getBlob().getDataAsString());
        return _json({ ok: true, mensajes: datos.mensajes || [], actualizado: datos.actualizado || '' });
      } catch (err) {
        return _json({ ok: true, mensajes: [] });
      }
    }

    // El colaborador baja un archivo de su biblioteca compartida (para armar un
    // ZIP con varios). Sólo se entrega si ese archivo figura en SU biblioteca
    // publicada: con la clave sola no se puede pedir cualquier archivo del Drive.
    if (accion === 'archivo') {
      var tka = String(p.token || ''), ida = String(p.id || '');
      if (!tka || !ida) return _json({ ok: false, error: 'Faltan datos.' });
      var accA = _colabAcceso(tka, p.clave);
      if (accA !== 'ok') return _colabNo(accA);
      var fbA = _archivoPorNombre(_carpetaBandejaColab(), tka + '.json');
      if (!fbA) return _json({ ok: false, error: 'Sin biblioteca.' });
      var permitido = false;
      try {
        var datosA = JSON.parse(fbA.getBlob().getDataAsString());
        (datosA.mensajes || []).forEach(function (m) {
          (m.archivos || []).concat(m._archivos || []).forEach(function (a) { if (a && a.driveId === ida) permitido = true; });
        });
      } catch (err) {}
      if (!permitido) return _json({ ok: false, error: 'Ese archivo no está compartido con vos.' });
      var fileA = DriveApp.getFileById(ida);
      var blobA = fileA.getBlob();
      var b64A = Utilities.base64Encode(blobA.getBytes());
      if (b64A.length > TOPE_RESPUESTA) return _json({ ok: false, error: 'Archivo demasiado grande.', grande: true });
      return _json({ ok: true, nombre: fileA.getName(), mime: blobA.getContentType(), b64: b64A });
    }

    return _json({ ok: false, error: 'Acción desconocida: ' + accion });

  } catch (err) {
    return _json({ ok: false, error: String(err) });
  }
}

// ─── ZIP DE CADA OBRA: LO QUE LA APP NO PUEDE LEER ──────────────────────
// La app arma "<OBRA> - FOTOS Y ARCHIVOS.zip" en SISTEMA_GESTION_OBRAS, pero solo
// puede abrir los archivos que subió ella. En la descripción de ese ZIP deja la
// lista de los que no pudo. Este script, que sí tiene acceso a tu Drive, arma con
// ellos "<OBRA> - FOTOS Y ARCHIVOS 2.zip". Corre solo, una vez por hora.
// No es una dirección web: nadie de afuera puede llamarlo.
var CARPETA_SISTEMA = 'SISTEMA_GESTION_OBRAS';
var FIN_ZIP = ' - FOTOS Y ARCHIVOS.zip';
var FIN_ZIP2 = ' - FOTOS Y ARCHIVOS 2.zip';
var TOPE_ZIP2 = 45 * 1024 * 1024; // Google no comprime más de ~50 MB de una vez

/**
 * Se ejecuta UNA vez desde el editor (elegir «autorizarPermisos» y tocar Ejecutar):
 * Google pide aceptar los permisos que usa el script, entre ellos el de subir a
 * Drive las fotos de WhatsApp. Sin este paso, el teléfono ve el error
 * «No tienes permiso para llamar a UrlFetchApp.fetch».
 */
function autorizarPermisos() {
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
  });
  DriveApp.getRootFolder();
  Logger.log(r.getResponseCode() === 200 ? 'Listo: permisos aceptados. Ya se pueden subir las fotos desde el teléfono.' : 'Respuesta de Drive: ' + r.getResponseCode());
}

/** Se ejecuta UNA vez desde el editor: deja programada la tarea de cada hora. */
function instalarRespaldoAutomatico() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'completarZips') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('completarZips').timeBased().everyHours(1).create();
  completarZips();
}

// Auditoría punto 8 (una sola vez): las carpetas «💾 Backups» viejas que quedaron
// dentro de cada obra (copias de mayo a octubre de TODOS los datos) se juntan en
// 🗄️ Archivo viejo / 💾 Backups viejos de las obras, con el nombre de la obra.
// No se borra nada. Las copias nuevas siguen en SISTEMA_GESTION_OBRAS/💾 Backups.
function _ordenarBackupsViejos() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('backupsViejosOrdenados')) return;
  var raices = DriveApp.getFoldersByName(CARPETA_SISTEMA);
  if (!raices.hasNext()) return;
  var raiz = raices.next();
  var hijo = function (padre, nombre) { var it = padre.getFoldersByName(nombre); return it.hasNext() ? it.next() : padre.createFolder(nombre); };
  var archivo = hijo(raiz, '🗄️ Archivo viejo');
  var destino = hijo(archivo, '💾 Backups viejos de las obras');
  var movidas = [], obras = raiz.getFolders();
  while (obras.hasNext()) {
    var obra = obras.next(), nom = obra.getName();
    if (/^(💾|🗄|🗑|📊)/.test(nom)) continue;
    var subs = obra.getFolders(), lista = [];
    while (subs.hasNext()) { var s = subs.next(); if (s.getName().indexOf('💾 Backups') === 0) lista.push(s); }
    lista.forEach(function (s) {
      var extra = s.getName().replace('💾 Backups', '').trim();
      s.moveTo(destino);
      s.setName('💾 Backups — ' + nom + (extra ? ' ' + extra : ''));
      movidas.push(nom);
    });
  }
  props.setProperty('backupsViejosOrdenados', new Date().toISOString() + ' · ' + movidas.length + ' carpetas');
  console.log('Backups viejos ordenados: ' + movidas.length + ' carpetas (' + movidas.join(', ') + ')');
}

function completarZips() {
  try { _dotDrenarConLock(); } catch (err) {}
  try { _avisoManana(); } catch (err) { console.warn('aviso de la mañana: ' + err); }
  try { _syncRespaldoDiario(); } catch (err) { console.warn('respaldo diario: ' + err); }
  try { _syncArchivarLogs(); } catch (err) { console.warn('archivo de actividad: ' + err); }
  try { _ordenarBackupsViejos(); } catch (err) { console.warn('backups viejos: ' + err); }
  var raices = DriveApp.getFoldersByName(CARPETA_SISTEMA);
  if (!raices.hasNext()) return;
  var obras = raices.next().getFolders(), props = PropertiesService.getScriptProperties(), inicio = Date.now();
  while (obras.hasNext() && Date.now() - inicio < 300000) {
    var obra = obras.next();
    try { _completarZipObra(obra, props); } catch (e) { console.warn('zip ' + obra.getName() + ': ' + e); }
  }
}

function _completarZipObra(obra, props) {
  var it = obra.getFiles(), zip = null, previo = null;
  while (it.hasNext()) {
    var f = it.next(), n = f.getName();
    if (n.slice(-FIN_ZIP.length) === FIN_ZIP) zip = f;
    else if (n.slice(-FIN_ZIP2.length) === FIN_ZIP2) previo = f;
  }
  if (!zip) return;
  var ids = [];
  try { ids = JSON.parse(zip.getDescription() || '{}').faltan || []; } catch (e) { return; }
  if (!ids.length) return;
  var nombre = zip.getName().slice(0, -FIN_ZIP.length) + FIN_ZIP2;
  if (previo && previo.getName() !== nombre) previo.setName(nombre); // la obra cambió de nombre
  var clave = 'z2_' + obra.getId();
  var firma = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, ids.slice().sort().join(',')));
  if (previo && props.getProperty(clave) === firma) return;
  var blobs = [], total = 0;
  ids.forEach(function (id) {
    try {
      var a = DriveApp.getFileById(id);
      if (a.isTrashed() || a.getMimeType() === 'application/vnd.google-apps.folder' || total + a.getSize() > TOPE_ZIP2) return;
      var padres = a.getParents(), carpeta = padres.hasNext() ? padres.next().getName() : 'Otros';
      var b = a.getBlob();
      b.setName(carpeta.replace(/[\/\\:*?"<>|]/g, '_') + '/' + id.slice(0, 6) + ' - ' + a.getName().replace(/[\/\\:*?"<>|]/g, '_'));
      blobs.push(b);
      total += a.getSize();
    } catch (e) { console.warn('no pude leer ' + id + ': ' + e); }
  });
  if (!blobs.length) return;
  obra.createFile(Utilities.zip(blobs, nombre));
  if (previo) previo.setTrashed(true); // reemplazado por el recién creado
  props.setProperty(clave, firma);
}

// ═══════════════════════════════════════════════════════════════
//  BUZÓN DE DOT
//  DOT lee los datos, carga, modifica, elimina y adjunta fotos, aunque la app
//  no esté abierta. El pedido queda guardado primero en el buzón y después se
//  aplica en ObraControl_datos.json con las mismas reglas de la app: control de
//  versión, marca de guardado (_revs), lápidas e historial con "Deshacer".
//  El permiso NO está en este código: es el archivo DOT_PERMISO.json que crea
//  la app (botón "Autorizar a DOT") en SISTEMA_GESTION_OBRAS. Anularlo en la
//  app corta el acceso enseguida.
// ═══════════════════════════════════════════════════════════════
// Tablas que DOT puede leer y editar: todas las de las obras, también las que
// se sumen más adelante, salvo las que no son datos de la obra o dan acceso a
// otras personas (links de colaboradores, charla con el propietario, Bandeja).
var DOT_TABLAS_BASE = ['notas', 'economia', 'materiales', 'matIngresos', 'alquileres', 'tareas', 'visitas', 'checklists', 'comentarios', 'alertas', 'documentos', 'enlaces', 'cuadernosNotas'];
var DOT_NO = ['projects', 'colaboradores', 'mensajesColab', 'formulariosPendientes', 'carpetas', 'tombstones', 'auditLog', 'dotLog', 'papeleraDrive', 'eliminadosPend', 'conflictos', 'conflictosHistorico'];
function _dotTablas(d) {
  var out = DOT_TABLAS_BASE.slice();
  Object.keys(d || {}).forEach(function (k) {
    var v = d[k];
    if (k.charAt(0) === '_' || DOT_NO.indexOf(k) >= 0 || out.indexOf(k) >= 0 || !Array.isArray(v) || !v.length) return;
    if (v.every(function (r) { return r && typeof r === 'object'; }) && v.some(function (r) { return r.projectId; })) out.push(k);
  });
  return out;
}
var DOT_MAX_OPS = 50;

function _dotSistema() {
  var it = DriveApp.getFoldersByName(CARPETA_SISTEMA);
  return it.hasNext() ? it.next() : null;
}
function _dotLeerJSON(f) {
  return JSON.parse(f.getBlob().getDataAsString().replace(/^\uFEFF/, ''));
}
function _dotClaveOk(k) {
  k = String(k || '');
  if (k.length < 32) return false;
  var c = CacheService.getScriptCache(), v = c.get('dot_permiso');
  if (v === null) {
    // Si hubiera más de un DOT_PERMISO.json, vale el último que se escribió
    var s = _dotSistema(), it = s ? s.getFilesByName('DOT_PERMISO.json') : null, f = null, per = null;
    while (it && it.hasNext()) { var x = it.next(); if (!f || x.getLastUpdated() > f.getLastUpdated()) f = x; }
    try { per = f ? _dotLeerJSON(f) : null; } catch (err) {}
    v = (per && per.activo && per.clave) ? String(per.clave) : '-';
    c.put('dot_permiso', v, 20);
  }
  return v !== '-' && v === k;
}
function _dotBuzon() { return _carpeta(_raiz(), '_DOT_buzon'); }
function _dotArchivoDatos() {
  var s = _dotSistema(), it = s ? s.getFilesByName('ObraControl_datos.json') : null, f = null;
  while (it && it.hasNext()) { var x = it.next(); if (!f || x.getLastUpdated() > f.getLastUpdated()) f = x; }
  if (!f) throw new Error('No encuentro ObraControl_datos.json');
  return f;
}
function _dotDatos() { return _dotLeerJSON(_dotArchivoDatos()); }
function _dotLote(id) {
  var carp = _dotBuzon(), pre = ['P_', 'A_'];
  for (var i = 0; i < pre.length; i++) {
    var f = _archivoPorNombre(carp, pre[i] + id + '.json');
    if (f) return f;
  }
  return null;
}
function _dotGet(p) {
  if (!_dotClaveOk(p.dot)) return _json({ ok: false, error: 'Sin autorización.' });
  var a = p.action;
  if (a === 'dot_leer') {
    var d = _dotDatos();
    if (!p.obra) {
      return _json({ ok: true, tablas: _dotTablas(d), obras: (d.projects || []).map(function (o) { return { id: o.id, nombre: o.name, cerrada: !!o.cerrada }; }) });
    }
    if (_dotTablas(d).indexOf(p.tabla) < 0) return _json({ ok: false, error: 'Tabla no permitida.' });
    var regs = (d[p.tabla] || []).filter(function (r) { return r && r.projectId === p.obra; });
    return _json({ ok: true, obra: p.obra, tabla: p.tabla, datosDe: d.lastSync || '', registros: regs });
  }
  if (a === 'dot_estado') {
    var fe = _dotLote(String(p.lote || '').replace(/[^A-Za-z0-9_]/g, ''));
    if (!fe) return _json({ ok: false, error: 'No encuentro ese envío.' });
    var le = _dotLeerJSON(fe);
    return _json({ ok: true, lote: le.id, estado: le.estado, resultados: le.resultados || [] });
  }
  if (a === 'dot_cola') {
    // La app abierta solo da el empujón: lo que haya quedado pendiente se aplica acá
    return _json({ ok: true, lotes: [], aplicados: _dotDrenar() });
  }
  return _json({ ok: false, error: 'Acción desconocida.' });
}
function _dotPost(b) {
  if (!_dotClaveOk(b.dot)) return _json({ ok: false, error: 'Sin autorización.' });
  if (b.accion === 'dot_enviar') {
    var ops = b.ops;
    if (!Array.isArray(ops) || !ops.length) return _json({ ok: false, error: 'No hay operaciones.' });
    if (ops.length > DOT_MAX_OPS) return _json({ ok: false, error: 'Máximo ' + DOT_MAX_OPS + ' operaciones por envío.' });
    for (var i = 0; i < ops.length; i++) {
      var o = ops[i] || {};
      if (['crear', 'modificar', 'eliminar', 'foto'].indexOf(o.op) < 0) return _json({ ok: false, error: 'Operación ' + (i + 1) + ': op inválida.' });
      if (!/^[A-Za-z]\w*$/.test(String(o.tabla || '')) || DOT_NO.indexOf(o.tabla) >= 0) return _json({ ok: false, error: 'Operación ' + (i + 1) + ': tabla no permitida.' });
      if (o.op === 'crear' && !o.obra) return _json({ ok: false, error: 'Operación ' + (i + 1) + ': falta la obra.' });
      if (o.op !== 'crear' && !o.id) return _json({ ok: false, error: 'Operación ' + (i + 1) + ': falta el id.' });
      if (o.op === 'foto' && (!o.b64 || !/^image\//.test(String(o.mime || '')))) return _json({ ok: false, error: 'Operación ' + (i + 1) + ': falta la imagen.' });
    }
    var id = Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    var lote = { id: id, creado: new Date().toISOString(), estado: 'pendiente', ops: ops };
    // Primero queda a salvo en el buzón; recién después se aplica
    var arch = _dotBuzon().createFile(Utilities.newBlob(JSON.stringify(lote), 'application/json', 'P_' + id + '.json'));
    try {
      var res = _dotAplicarLote(arch, lote);
      return _json({ ok: true, lote: id, estado: 'aplicado', resultados: res });
    } catch (err) {
      return _json({ ok: true, lote: id, estado: 'pendiente', aviso: 'Quedó guardado y se aplica solo en unos minutos. No lo reenvíes.', detalle: String(err && err.message || err) });
    }
  }
  if (b.accion === 'dot_resultado') {
    var f = _dotLote(String(b.lote || '').replace(/[^A-Za-z0-9_]/g, ''));
    if (!f) return _json({ ok: false, error: 'No encuentro ese envío.' });
    var l = _dotLeerJSON(f);
    l.estado = 'aplicado'; l.resultados = b.resultados || []; l.aplicado = new Date().toISOString();
    f.setContent(JSON.stringify(l));
    f.setName('A_' + l.id + '.json');
    return _json({ ok: true });
  }
  return _json({ ok: false, error: 'Acción desconocida.' });
}

// ─── Aplicar lo de DOT en los datos ───────────────────────────────
var DOT_FIJOS = ['id', 'projectId', 'tombstones', '_revs'];
var DOT_CARPETAS = { notas: '📝 Notas', economia: '💰 Economia', materiales: '🧱 Materiales', matIngresos: '🧱 Materiales', alquileres: '🧱 Materiales', tareas: '✅ Tareas', visitas: '📋 Visitas', checklists: '☑️ Checklist', documentos: '📁 Documentos', comentarios: '💬 Comentarios', alertas: '🔔 Alertas' };

function _dotAhora() { return new Date().toISOString(); }
function _dotHoy() { return Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd'); }
function _dotTitulo(r) { return String((r && (r.titulo || r.concepto || r.matNombre || r.que || r.name || r.title || r.text || r.texto || r.message)) || '').slice(0, 70); }
function _dotTieneBase64(o) {
  if (typeof o === 'string') return o.indexOf('data:') === 0;
  if (o && typeof o === 'object') return Object.keys(o).some(function (k) { return _dotTieneBase64(o[k]); });
  return false;
}
function _dotValidar(t, d) {
  if (t === 'economia') {
    if (!(parseFloat(d.monto) > 0)) return 'falta el monto';
    if (['ingreso', 'egreso'].indexOf(d.tipo) < 0) return 'tipo debe ser ingreso o egreso';
  }
  if (t === 'notas' && !d.texto && !d.titulo) return 'falta el texto';
  if (t === 'matIngresos' && !d.matNombre) return 'falta matNombre';
  if (t === 'materiales' && !d.name) return 'falta name';
  if (t === 'alquileres' && !d.que) return 'falta que';
  return '';
}
function _dotCarpetaObra(d, projectId, modulo) {
  var p = (d.projects || []).filter(function (x) { return x.id === projectId; })[0];
  if (!p || !p.driveFolderId) throw new Error('la obra no tiene carpeta en Drive');
  return _carpeta(DriveApp.getFolderById(p.driveFolderId), modulo);
}
// Sube la foto una sola vez: si hay que reintentar, se reusa la ya subida
function _dotSubirFoto(d, o) {
  var rec = (d[o.tabla] || []).filter(function (x) { return x.id === o.id; })[0];
  if (!rec || (o.tabla === 'economia' && rec.imagen && !o.reemplazar)) return false;
  var nombre = String(o.nombre || ('foto_' + Date.now() + '.jpg')).replace(/[\/\\:*?"<>|]/g, '_');
  var f = _dotCarpetaObra(d, rec.projectId, DOT_CARPETAS[o.tabla] || '🖼️ Imagenes')
    .createFile(Utilities.newBlob(Utilities.base64Decode(String(o.b64).replace(/^data:[^,]*,/, '')), o.mime, nombre));
  // Igual que las fotos que sube la app: el link de la miniatura tiene que verse siempre
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  o.driveId = f.getId();
  delete o.b64;
  return true;
}
function _dotOp(d, o, lote, i) {
  var opId = lote + '_' + i;
  if (!Array.isArray(d.dotLog)) d.dotLog = [];
  var ya = d.dotLog.filter(function (x) { return x.id === opId; })[0];
  if (ya) return { n: i + 1, ok: ya.ok, id: ya.regId, error: ya.error || undefined };
  var t = o.tabla, ahora = _dotAhora();
  var l = { id: opId, ts: ahora, updatedAt: ahora, op: o.op, tabla: t, lote: lote, obra: o.obra || '', ok: false };
  var falla = function (m) { l.error = m; l.titulo = _dotTitulo(o.datos) || String(o.id || ''); d.dotLog.push(l); return { n: i + 1, ok: false, error: m }; };
  if (_dotTablas(d).indexOf(t) < 0) return falla('tabla no permitida');
  if (!Array.isArray(d[t])) d[t] = [];
  var dat = (o.datos && typeof o.datos === 'object') ? o.datos : {};
  if (_dotTieneBase64(dat)) return falla('las imágenes van con la opción de adjuntar foto');
  var limpios = {};
  Object.keys(dat).forEach(function (k) { if (DOT_FIJOS.indexOf(k) < 0) limpios[k] = dat[k]; });
  var rec;
  if (o.op === 'crear') {
    if (!(d.projects || []).some(function (p) { return p.id === o.obra; })) return falla('la obra no existe');
    var m = _dotValidar(t, dat);
    if (m) return falla(m);
    rec = Object.assign({}, limpios, { id: 'dot_' + opId, projectId: o.obra, cargadoPor: 'dot', date: dat.date || ahora, updatedAt: ahora });
    if (t === 'notas') { rec.fecha = rec.fecha || _dotHoy(); rec.tipo = rec.tipo || 'registro'; rec.cuaderno = rec.cuaderno || 'Libro de obra'; }
    if (t === 'economia') { rec.fecha = rec.fecha || _dotHoy(); rec.monto = parseFloat(rec.monto); }
    d[t].push(rec);
  } else {
    rec = d[t].filter(function (x) { return x.id === o.id; })[0];
    if (!rec) return falla('no encuentro ese registro');
    if (o.obra && rec.projectId !== o.obra) return falla('el registro es de otra obra');
    l.obra = rec.projectId;
    l.antes = JSON.parse(JSON.stringify(rec));
    if (o.op === 'modificar') {
      if (!Object.keys(limpios).length) return falla('no hay nada para modificar');
      Object.keys(limpios).forEach(function (k) { rec[k] = limpios[k]; });
      rec.updatedAt = ahora; rec.modificadoPor = 'dot';
    } else if (o.op === 'foto') {
      if (t === 'economia' && rec.imagen && !o.reemplazar) return falla('ya tiene comprobante: para cambiarlo marcá reemplazar');
      if (!o.driveId) return falla('no se pudo subir la imagen');
      var url = 'https://drive.google.com/thumbnail?id=' + o.driveId + '&sz=w800';
      if (t === 'economia') rec.imagen = url;
      else {
        if (!Array.isArray(rec.photos)) rec.photos = [];
        rec.photos.push({ id: 'dot' + o.driveId.slice(-10), url: url, driveId: o.driveId, caption: String(o.caption || ''), date: _dotHoy(), author: 'DOT', comments: [] });
      }
      rec.updatedAt = ahora; rec.modificadoPor = 'dot';
    } else if (o.op === 'eliminar') {
      // Queda una copia legible en la carpeta de eliminados de la obra
      try {
        _dotCarpetaObra(d, rec.projectId, '🗑️ Eliminado en la app').createFile(Utilities.newBlob(JSON.stringify({ tabla: t, eliminadoPor: 'DOT', fecha: ahora, registro: rec }, null, 2), 'application/json', t + ' - ' + rec.id + '.json'));
      } catch (err) {}
      if (!Array.isArray(d.tombstones)) d.tombstones = [];
      if (!d.tombstones.some(function (x) { return x.id === rec.id; })) d.tombstones.push({ id: rec.id, tbl: t, ts: ahora });
      d[t] = d[t].filter(function (x) { return x.id !== rec.id; });
    } else return falla('operación inválida');
  }
  l.ok = true; l.regId = rec.id; l.titulo = _dotTitulo(rec);
  d.dotLog.push(l);
  if (d.dotLog.length > 400) d.dotLog = d.dotLog.slice(-400);
  return { n: i + 1, ok: true, id: rec.id };
}
/** Hay que llamarla con el LockService tomado. */
function _dotAplicarLote(archivo, l) {
  var f = _dotArchivoDatos(), res = null;
  for (var intento = 1; intento <= 4; intento++) {
    var version = f.getLastUpdated().getTime();
    var d = _dotLeerJSON(f);
    var hizoFoto = false;
    l.ops.forEach(function (o) { if (o.op === 'foto' && !o.driveId && o.b64 && _dotSubirFoto(d, o)) hizoFoto = true; });
    if (hizoFoto) archivo.setContent(JSON.stringify(l));
    res = l.ops.map(function (o, i) { return _dotOp(d, o, l.id, i); });
    // Si un equipo guardó mientras tanto, se vuelve a leer en lugar de pisarlo
    if (f.getLastUpdated().getTime() !== version) { Utilities.sleep(1500); continue; }
    var marca = 'rdot' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    d._revs = (Array.isArray(d._revs) ? d._revs : []).concat([marca]).slice(-100);
    d.lastSync = _dotAhora();
    f.setContent(JSON.stringify(d));
    // Se confirma que nadie escribió encima, igual que hace la app
    Utilities.sleep(5000);
    var v = _dotLeerJSON(f);
    if ((Array.isArray(v._revs) ? v._revs : []).indexOf(marca) < 0) continue;
    l.estado = 'aplicado'; l.resultados = res; l.aplicado = _dotAhora();
    l.ops.forEach(function (o) { delete o.b64; });
    archivo.setContent(JSON.stringify(l));
    archivo.setName('A_' + l.id + '.json');
    return res;
  }
  throw new Error('Los datos estaban ocupados');
}
function _dotDrenar() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 0;
  try { return _dotDrenarConLock(); } finally { lock.releaseLock(); }
}
function _dotDrenarConLock() {
  var ahora = Date.now(), files = _dotBuzon().getFiles(), lista = [], n = 0;
  while (files.hasNext()) {
    var f = files.next(), nom = f.getName();
    if (nom.indexOf('P_') === 0) lista.push(f);
    else if (nom.indexOf('A_') === 0 && ahora - f.getLastUpdated().getTime() > 30 * 864e5) f.setTrashed(true);
  }
  lista.sort(function (x, y) { return x.getName() < y.getName() ? -1 : 1; });
  for (var i = 0; i < lista.length && Date.now() - ahora < 20000; i++) {
    try { _dotAplicarLote(lista[i], _dotLeerJSON(lista[i])); n++; } catch (err) { break; }
  }
  return n;
}

// ═══════════════════════════════════════════════════════════════
//  SINCRONIZACIÓN SIN GOOGLE EN EL EQUIPO
//  Cada equipo vinculado (celular, notebook, PC) lee y guarda los datos por
//  acá, sin la ventana de Google y sin el corte de cada hora. El permiso es el
//  archivo SYNC_EQUIPOS.json que escribe la app en SISTEMA_GESTION_OBRAS: ahí
//  solo queda la "huella" de la clave de cada equipo, nunca la clave.
//  Desvincular un equipo en la app le corta el acceso en menos de un minuto.
// ═══════════════════════════════════════════════════════════════
var SYNC_MODULOS = {
  visitas: '📋 Visitas', tareas: '✅ Tareas', materiales: '🧱 Materiales', alertas: '🔔 Alertas',
  checklist: '☑️ Checklist', documentos: '📁 Documentos', comentarios: '💬 Comentarios',
  colaboradores: '👥 Colaboradores', economia: '💰 Economia', imagenes: '🖼️ Imagenes',
  notas: '📝 Notas', fotos: '📷 Fotos WhatsApp', eliminados: '🗑️ Eliminado en la app'
};

function _syncHuella(k) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(k))
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
/** Devuelve el equipo si la clave es de un equipo vinculado y activo; si no, null. */
function _syncEquipo(k) {
  k = String(k || '');
  if (k.length < 32) return null;
  var c = CacheService.getScriptCache(), v = c.get('sync_equipos');
  if (v === null) {
    var s = _dotSistema(), f = s ? _archivoPorNombre(s, 'SYNC_EQUIPOS.json') : null, lista = [];
    try { lista = (f ? _dotLeerJSON(f).equipos : []) || []; } catch (err) {}
    v = JSON.stringify(lista.filter(function (e) { return e && e.activo && e.huella; })
      .map(function (e) { return { id: e.id, nombre: e.nombre, huella: e.huella }; }));
    c.put('sync_equipos', v, 30);
  }
  var h = _syncHuella(k);
  return JSON.parse(v).filter(function (e) { return e.huella === h; })[0] || null;
}
function _syncVersion(f) { return f.getLastUpdated().getTime(); }

function _syncGet(p) {
  var eq = _syncEquipo(p.eq);
  if (!eq) return _json({ ok: false, sinPermiso: true, error: 'Este equipo no está vinculado.' });
  var a = p.action;
  if (String(a).indexOf('sync_inf_') === 0) return _informesGet(String(a).slice(9), p);
  if (a === 'sync_ping') return _json({ ok: true, equipo: eq.nombre });
  if (a === 'sync_respaldos') return _json({ ok: true, lista: _syncRespaldos() });
  if (a === 'sync_respaldo') {
    return ContentService.createTextOutput('{"ok":true,"respaldo":' + _syncRespaldoLeer(p.id) + '}').setMimeType(ContentService.MimeType.JSON);
  }
  var f = _dotArchivoDatos();
  if (a === 'sync_version') return _json({ ok: true, version: _syncVersion(f) });
  if (a === 'sync_leer') {
    // Se arma a mano para no leer y reescribir un archivo grande dos veces
    var ver = _syncVersion(f), txt = f.getBlob().getDataAsString().replace(/^﻿/, '');
    return ContentService.createTextOutput('{"ok":true,"version":' + ver + ',"datos":' + txt + '}')
      .setMimeType(ContentService.MimeType.JSON);
  }
  return _json({ ok: false, error: 'Acción desconocida.' });
}

/** Llega con el LockService ya tomado (lo toma doPost). */
function _syncPost(b) {
  var eq = _syncEquipo(b.eq);
  if (!eq) return _json({ ok: false, sinPermiso: true, error: 'Este equipo no está vinculado.' });
  if (b.accion === 'sync_escribir') return _syncEscribir(b, eq);
  if (String(b.accion).indexOf('sync_seg_') === 0) { try { return _segEstudio(b); } catch (err) { return _json({ ok: false, error: String(err && err.message || err) }); } }
  if (b.accion === 'sync_bandeja') return _bandejaPublicar(b);
  if (b.accion === 'sync_push_alta') return _pushAnotar('_arq', b.sub, true);
  if (b.accion === 'sync_foto') return _syncFoto(b);
  // Foto que se sacó y después se quitó: va a «Eliminado en la app» de su obra
  if (b.accion === 'sync_foto_elim') { b.modulo = 'eliminados'; b.carpetaId = ''; return _syncFoto(b); }
  try {
    if (b.accion === 'sync_fw_listar') return _syncFwListar(b);
    if (b.accion === 'sync_fw_subir') return _syncFwSubir(b);
    if (b.accion === 'sync_fw_bajar') return _syncFwBajar(b);
  } catch (err) { return _json({ ok: false, error: String(err && err.message || err) }); }
  if (b.accion === 'sync_respaldar') return _json({ ok: true, respaldo: _syncRespaldarAhora(b.motivo) });
  return _json({ ok: false, error: 'Acción desconocida.' });
}

function _syncEscribir(b, eq) {
  var f = _dotArchivoDatos(), ver = _syncVersion(f);
  // Si otro equipo (o DOT) guardó después de que este leyó, no se pisa: la app
  // vuelve a leer, mezcla y reintenta.
  if (String(b.base) !== String(ver)) return _json({ ok: false, conflicto: true, version: ver });
  var nuevo;
  try { nuevo = JSON.parse(String(b.datos || '')); } catch (err) { return _json({ ok: false, error: 'Los datos llegaron incompletos.' }); }
  if (!nuevo || typeof nuevo !== 'object' || !Array.isArray(nuevo.projects)) return _json({ ok: false, error: 'Los datos llegaron incompletos.' });
  var revs = Array.isArray(nuevo._revs) ? nuevo._revs : [];
  if (!b.rev || revs.indexOf(String(b.rev)) < 0) return _json({ ok: false, error: 'Falta la marca de guardado.' });
  // Freno de seguridad: nunca se reemplazan obras existentes por una lista vacía
  if (!nuevo.projects.length) {
    var actual = null;
    try { actual = _dotLeerJSON(f); } catch (err) {}
    if (actual && Array.isArray(actual.projects) && actual.projects.length) return _json({ ok: false, error: 'Se frenó un guardado sin obras.' });
  }
  // Drive no acepta reemplazar de una vez más de 10 MB: la app sigue por Google
  if (String(b.datos).length > 9.5 * 1024 * 1024) return _json({ ok: false, grande: true, error: 'Los datos superan lo que acepta el script.' });
  f.setContent(String(b.datos));
  CacheService.getScriptCache().remove('colabs'); // una baja vale en el momento
  return _json({ ok: true, version: _syncVersion(f) });
}

// ─── Fotos de WhatsApp por el script (sin la ventana de Google) ───────────
// El teléfono sincroniza por el script y casi nunca tiene sesión de Google.
// Estas tres acciones hacen lo mismo que la app hace con Google, en la carpeta
// «📷 Fotos WhatsApp» de la obra y con los mismos datos (nombre, fecha,
// appProperties), así se ven igual desde cualquier equipo.
var FW_CAMPOS = 'id,name,mimeType,size,thumbnailLink,webViewLink,appProperties,createdTime';
var FW_TOPE = 30 * 1024 * 1024;
function _fwCarpeta(pid) {
  var cache = CacheService.getScriptCache(), k = 'fw_' + pid, id = cache.get(k);
  if (id) return id;
  var d = _dotDatos(), p = (d.projects || []).filter(function (x) { return x.id === pid; })[0];
  if (!p || !p.driveFolderId) throw new Error('La obra todavía no tiene carpeta en Drive.');
  id = _carpeta(DriveApp.getFolderById(p.driveFolderId), SYNC_MODULOS.fotos).getId();
  cache.put(k, id, 21600);
  return id;
}
function _fwApi(url, op) {
  op = op || {};
  op.headers = op.headers || {};
  op.headers.Authorization = 'Bearer ' + ScriptApp.getOAuthToken();
  op.muteHttpExceptions = true;
  var r = UrlFetchApp.fetch(url, op);
  if (r.getResponseCode() >= 300) throw new Error('Drive ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200));
  return r;
}
function _fwLista(fid) {
  var todos = [], pag = '';
  var q = "'" + fid + "' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'";
  do {
    var j = JSON.parse(_fwApi('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&pageSize=1000&orderBy=name%20desc&fields=' + encodeURIComponent('nextPageToken,files(' + FW_CAMPOS + ')') + (pag ? '&pageToken=' + encodeURIComponent(pag) : '')).getContentText());
    todos = todos.concat(j.files || []); pag = j.nextPageToken || '';
  } while (pag);
  return todos;
}
function _syncFwListar(b) {
  var fid = _fwCarpeta(String(b.pid || ''));
  return _json({ ok: true, fid: fid, files: _fwLista(fid) });
}
function _syncFwSubir(b) {
  var fid = _fwCarpeta(String(b.pid || ''));
  var mime = String(b.mime || '');
  if (!/^(image|video)\//.test(mime) || !b.b64) return _json({ ok: false, error: 'Falta el archivo.' });
  var bytes = Utilities.base64Decode(String(b.b64).replace(/^data:[^,]*,/, ''));
  if (bytes.length > FW_TOPE) return _json({ ok: false, error: 'Es muy pesado para subir por el servidor.' });
  var meta = b.meta || {};
  // Sólo se aceptan estos datos, y siempre en la carpeta de fotos de esa obra
  var m = { name: String(meta.name || ('foto_' + Date.now())).slice(0, 200), parents: [fid], mimeType: mime, description: String(meta.description || '').slice(0, 2000), appProperties: meta.appProperties || {} };
  if (meta.createdTime) m.createdTime = meta.createdTime;
  if (meta.modifiedTime) m.modifiedTime = meta.modifiedTime;
  var limite = 'oc' + Date.now().toString(36);
  var ini = Utilities.newBlob('--' + limite + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(m) + '\r\n--' + limite + '\r\nContent-Type: ' + mime + '\r\n\r\n').getBytes();
  var fin = Utilities.newBlob('\r\n--' + limite + '--').getBytes();
  var r = _fwApi('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=' + encodeURIComponent(FW_CAMPOS), {
    method: 'post', contentType: 'multipart/related; boundary=' + limite, payload: ini.concat(bytes, fin)
  });
  return _json({ ok: true, file: JSON.parse(r.getContentText()) });
}
function _syncFwBajar(b) {
  var fid = _fwCarpeta(String(b.pid || '')), id = String(b.id || '');
  var info = JSON.parse(_fwApi('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?fields=parents,mimeType,size').getContentText());
  if ((info.parents || []).indexOf(fid) < 0) return _json({ ok: false, error: 'Ese archivo no es de las fotos de la obra.' });
  if (+info.size > FW_TOPE) return _json({ ok: false, error: 'Es muy pesado para bajar por el servidor.' });
  var blob = _fwApi('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media').getBlob();
  return _json({ ok: true, mime: info.mimeType, b64: Utilities.base64Encode(blob.getBytes()) });
}

function _syncFoto(b) {
  if (!b.b64 || !/^(image|video|audio|application|text)\//.test(String(b.mime || ''))) return _json({ ok: false, error: 'Falta el archivo.' });
  var d = _dotDatos(), p = (d.projects || []).filter(function (x) { return x.id === b.pid; })[0];
  if (!p || !p.driveFolderId) return _json({ ok: false, error: 'La obra todavía no tiene carpeta en Drive.' });
  var obra = DriveApp.getFolderById(p.driveFolderId), destino = null;
  // La carpeta que pide la app sirve solo si está dentro de esa obra
  if (b.carpetaId) {
    try {
      var c = DriveApp.getFolderById(String(b.carpetaId)), padres = c.getParents();
      if (c.getId() === obra.getId()) destino = c;
      while (!destino && padres.hasNext()) if (padres.next().getId() === obra.getId()) destino = c;
    } catch (err) {}
  }
  if (!destino) destino = _carpeta(obra, SYNC_MODULOS[b.modulo] || SYNC_MODULOS.imagenes);
  var nombre = String(b.nombre || ('img_' + Date.now() + '.jpg')).replace(/[\/\\:*?"<>|]/g, '_');
  var f = destino.createFile(Utilities.newBlob(Utilities.base64Decode(String(b.b64).replace(/^data:[^,]*,/, '')), b.mime, nombre));
  // Igual que las fotos que sube la app: la miniatura tiene que verse siempre
  var permisoOk = true;
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) { permisoOk = false; }
  var id = f.getId();
  return _json({ ok: true, driveId: id, url: 'https://drive.google.com/thumbnail?id=' + id + '&sz=w800', viewUrl: 'https://drive.google.com/file/d/' + id + '/view', permisoOk: permisoOk });
}

/** Copia del día, aunque ningún equipo tenga Google abierto. Corre cada hora. */
function _syncRespaldoDiario() {
  var s = _dotSistema();
  if (!s) return;
  var hoy = _dotHoy(), carp = _carpeta(s, '💾 Backups');
  // Se mira el nombre exacto. Antes se usaba la búsqueda de Drive ("title
  // contains"), que es aproximada: a veces confundía la fecha con la de otra
  // copia y ese día no se respaldaba (faltaron el 26-11 y el 30-11).
  var pre = 'ObraControl_datos_' + hoy + '_', fs = carp.getFiles();
  while (fs.hasNext()) if (fs.next().getName().indexOf(pre) === 0) return; // ya hay una de hoy
  var f = _dotArchivoDatos();
  var hora = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'HH-mm');
  var txt = '{"version":"9.0","tipo":"respaldo_version","backupDate":"' + _dotAhora() + '","reason":"diario","data":' + f.getBlob().getDataAsString().replace(/^﻿/, '') + '}';
  carp.createFile(Utilities.newBlob(txt, 'application/json', pre + hora + '_diario.json'));
  // Una vez por día, recién hecha la copia: se ordenan los respaldos viejos
  try { _syncPodarRespaldos(carp); } catch (err) { console.warn('orden de respaldos: ' + err); }
}

// ─── Que los respaldos no se acumulen sin fin ─────────────────────
// Regla (sólo para las copias automáticas: diario, session_end, auto):
//   · último mes ........ una por día
//   · hasta 6 meses ..... una por semana
//   · más atrás ......... una por mes, para siempre
// De cada día/semana/mes queda la copia MÁS NUEVA. Lo que sobra va a la
// papelera de Drive (se puede recuperar 30 días). Las copias hechas a mano,
// las de "antes de volver" y cualquier otra con otro nombre no se tocan.
var RESP_DIAS_DIARIO = 30, RESP_DIAS_SEMANAL = 183, RESP_TOPE_POR_VEZ = 80;
function _respaldosSobrantes(lista, hoy) {
  // lista: [{id, nombre, t}] ; hoy: 'yyyy-MM-dd'. Devuelve los id que sobran.
  var t0 = Date.parse(hoy + 'T00:00:00Z'), grupos = {};
  lista.forEach(function (x) {
    var m = /^ObraControl_datos_(\d{4}-\d{2}-\d{2})_.*_(diario|session_end|auto)\.json$/.exec(x.nombre);
    if (!m) return;
    var tDia = Date.parse(m[1] + 'T00:00:00Z'), edad = Math.round((t0 - tDia) / 864e5), clave;
    if (!(edad >= 0)) return; // fecha rara o futura: no se toca
    if (edad <= RESP_DIAS_DIARIO) clave = 'd' + m[1];
    else if (edad <= RESP_DIAS_SEMANAL) {
      var dow = new Date(tDia).getUTCDay(), lunes = new Date(tDia - ((dow + 6) % 7) * 864e5);
      clave = 's' + lunes.toISOString().slice(0, 10);
    } else clave = 'm' + m[1].slice(0, 7);
    (grupos[clave] = grupos[clave] || []).push(x);
  });
  var sobran = [];
  Object.keys(grupos).forEach(function (k) {
    var g = grupos[k].sort(function (a, b) { return b.t - a.t || (a.nombre < b.nombre ? 1 : -1); });
    g.slice(1).forEach(function (x) { sobran.push(x.id); });
  });
  return sobran;
}
function _syncPodarRespaldos(carp) {
  var carpetas = [carp], it = carp.getFoldersByName('Históricos'), lista = [], porId = {};
  if (it.hasNext()) carpetas.push(it.next());
  carpetas.forEach(function (c) {
    var fs = c.getFiles();
    while (fs.hasNext()) {
      var f = fs.next(), id = f.getId();
      porId[id] = f;
      lista.push({ id: id, nombre: f.getName(), t: f.getDateCreated().getTime() });
    }
  });
  if (lista.length < 2) return 0;
  var sobran = _respaldosSobrantes(lista, _dotHoy()).slice(0, RESP_TOPE_POR_VEZ);
  sobran.forEach(function (id) { porId[id].setTrashed(true); });
  if (sobran.length) console.log('Respaldos a la papelera: ' + sobran.length);
  return sobran.length;
}

// ─── Respaldos visibles desde la app ──────────────────────────────
// Lista las copias de 💾 Backups (y de su subcarpeta Históricos), entrega una
// para verla o volver a ella, y hace una copia en el momento (antes de volver).
function _syncCarpetasRespaldo() {
  var s = _dotSistema();
  if (!s) return [];
  var bk = _carpeta(s, '💾 Backups'), out = [bk], it = bk.getFoldersByName('Históricos');
  if (it.hasNext()) out.push(it.next());
  return out;
}
function _syncRespaldos() {
  var lista = [];
  _syncCarpetasRespaldo().forEach(function (c, i) {
    var fs = c.getFiles();
    while (fs.hasNext()) {
      var f = fs.next(), n = f.getName();
      if (!/^ObraControl.*\.json$/i.test(n)) continue;
      lista.push({ id: f.getId(), nombre: n, fecha: f.getDateCreated().toISOString(), tam: f.getSize(), historico: i > 0 });
    }
  });
  lista.sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  return lista.slice(0, 120);
}
function _syncRespaldoLeer(id) {
  var f = DriveApp.getFileById(String(id || '')), ok = false, ps = f.getParents(), ids = {};
  _syncCarpetasRespaldo().forEach(function (c) { ids[c.getId()] = 1; });
  while (ps.hasNext()) if (ids[ps.next().getId()]) ok = true;
  if (!ok) throw new Error('Ese archivo no es un respaldo.');
  return f.getBlob().getDataAsString().replace(/^﻿/, '');
}
function _syncRespaldarAhora(motivo) {
  var s = _dotSistema();
  if (!s) throw new Error('No encuentro la carpeta del sistema.');
  var carp = _carpeta(s, '💾 Backups'), f = _dotArchivoDatos();
  var hora = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'HH-mm');
  var m = String(motivo || 'manual').replace(/[^\w-]+/g, '_').slice(0, 30);
  var nombre = 'ObraControl_datos_' + _dotHoy() + '_' + hora + '_' + m + '.json';
  var txt = '{"version":"9.0","tipo":"respaldo_version","backupDate":"' + _dotAhora() + '","reason":"' + m + '","data":' + f.getBlob().getDataAsString().replace(/^﻿/, '') + '}';
  var nuevo = carp.createFile(Utilities.newBlob(txt, 'application/json', nombre));
  return { id: nuevo.getId(), nombre: nombre, fecha: nuevo.getDateCreated().toISOString(), tam: nuevo.getSize() };
}

// ─── Archivo de la actividad vieja (que el archivo de datos no crezca sin fin) ───
// Una vez por hora (desde completarZips): lo de más de 60 días del registro de
// actividad (auditLog) y del historial de DOT (dotLog) pasa a archivos por mes en
// SISTEMA_GESTION_OBRAS/🗄️ Actividad, y en los datos queda la fecha de corte
// (logCorte). Cada equipo, al sincronizar, descarta lo anterior al corte, así
// nadie lo vuelve a subir. Nada se borra: queda en esos archivos.
var LOG_DIAS = 60;
function _syncArchivarLogs() {
  var s = _dotSistema();
  if (!s) return 0;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 0;
  try {
    var f = _dotArchivoDatos();
    for (var intento = 1; intento <= 3; intento++) {
      var version = f.getLastUpdated().getTime(), d = _dotLeerJSON(f);
      var corte = new Date(Date.now() - LOG_DIAS * 864e5).toISOString();
      var porMes = {}, n = 0;
      var separar = function (arr, campo, tipo) {
        return (Array.isArray(arr) ? arr : []).filter(function (x) {
          var t = String((x && (x[campo] || x.ts || x.timestamp || x.date)) || '');
          if (!t || t >= corte) return true;
          var mes = t.slice(0, 7);
          (porMes[mes] = porMes[mes] || { auditLog: [], dotLog: [] })[tipo].push(x);
          n++;
          return false;
        });
      };
      var aud = separar(d.auditLog, 'timestamp', 'auditLog'), dot = separar(d.dotLog, 'ts', 'dotLog');
      if (!n) return 0;
      var carp = _carpeta(s, '🗄️ Actividad');
      Object.keys(porMes).forEach(function (mes) {
        var nombre = 'actividad_' + mes + '.json', fa = _archivoPorNombre(carp, nombre), prev = { auditLog: [], dotLog: [] };
        if (fa) { try { prev = _dotLeerJSON(fa); } catch (err) {} }
        ['auditLog', 'dotLog'].forEach(function (k) {
          var ya = {}; (prev[k] || []).forEach(function (x) { if (x && x.id) ya[x.id] = 1; });
          prev[k] = (prev[k] || []).concat(porMes[mes][k].filter(function (x) { return !(x && x.id && ya[x.id]); }));
        });
        prev.mes = mes; prev.actualizado = _dotAhora();
        var txt = JSON.stringify(prev);
        if (fa) fa.setContent(txt); else carp.createFile(Utilities.newBlob(txt, 'application/json', nombre));
      });
      // Se guarda sólo si nadie escribió mientras tanto; si no, se vuelve a intentar
      if (f.getLastUpdated().getTime() !== version) { Utilities.sleep(1500); continue; }
      d.auditLog = aud; d.dotLog = dot;
      d.logCorte = { fecha: corte, actualizado: _dotAhora() };
      var marca = 'rarc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      d._revs = (Array.isArray(d._revs) ? d._revs : []).concat([marca]).slice(-100);
      d.lastSync = _dotAhora();
      f.setContent(JSON.stringify(d));
      return n;
    }
    return 0;
  } finally { lock.releaseLock(); }
}

// ═══════════════════════════════════════════════════════════════
//  SEGUIMIENTO DE OBRA (visor 3D, seguimiento.html)
//  El propietario entra con una clave propia, que va en su link y es distinta de
//  la clave de los informes (esa la tienen todos los links). La obra sale SIEMPRE
//  de la clave: el id de obra que mande el teléfono solo se compara.
//  La baja o el cambio de obra se leen de los datos de la app, no del link.
//  Nada de esto se escribe en ObraControl_datos.json: en _SEGUIMIENTO queda, por
//  obra, a qué visita o nota corresponde cada avance (vinculos) y lo publicado.
// ═══════════════════════════════════════════════════════════════
var SEG_TABLAS = {
  visitas: { titulo: 'title', campos: { description: 'Descripción', observations: 'Observaciones' } },
  notas: { titulo: 'titulo', campos: { texto: 'Texto' } }
};
var SEG_TOPE_FOTO = 12 * 1024 * 1024;
var SEG_TOPE_MODELO = 8 * 1024 * 1024;
var SEG_FOTOS_MAX = 30;                    // fotos por semana: entre 10 y 30 (lo mínimo lo avisa el visor)

function _segCarpeta() { return _carpeta(_raiz(), '_SEGUIMIENTO'); }
function _segNo() { return _json({ ok: false, sinAcceso: true, error: 'Este acceso no está habilitado.' }); }
function _segId(pid) { return String(pid || '').replace(/[^\w-]/g, ''); }

/** Propietarios activos con clave: { huella: idDeObra }. */
function _segAccesos() {
  var t = _colabs(), m = {};
  Object.keys(t).forEach(function (k) { var c = t[k]; if (c.r && !c.b && c.h && c.p) m[c.h] = c.p; });
  return m;
}
function _segObraDe(clave) {
  clave = String(clave || '');
  if (clave.length < 32 || clave.length > 200) return null;
  var m = _segAccesos(), h = _syncHuella(clave);
  return Object.prototype.hasOwnProperty.call(m, h) ? m[h] : null;
}

function _segEstado(pid) {
  var f = _archivoPorNombre(_segCarpeta(), 'estado_' + _segId(pid) + '.json'), s = null;
  if (f) s = _dotLeerJSON(f);
  s = s || { v: 1, pid: pid };
  s.modelo = s.modelo || {}; s.vinculos = s.vinculos || {}; s.publicados = s.publicados || {};
  return s;
}
function _segGuardar(pid, s) {
  var c = _segCarpeta(), n = 'estado_' + _segId(pid) + '.json', f = _archivoPorNombre(c, n), t = JSON.stringify(s);
  if (f) f.setContent(t); else c.createFile(Utilities.newBlob(t, 'application/json', n));
}
function _segPaquete(pid, m) {
  if (!m || !m.archivo) return null;
  var f = _archivoPorNombre(_segCarpeta(), m.archivo);
  return f ? _dotLeerJSON(f) : null;
}

/** Carpeta de las fotos preparadas de una obra: las de las semanas cargadas (s10-1.jpg) y las que el estudio tapó (t_<fid>.jpg). */
function _segFotosCarpeta(pid) { return _carpeta(_segCarpeta(), 'fotos_' + _segId(pid)); }
function _segNombreFoto(n) { return /^[a-z0-9]{1,8}-\d{1,3}$|^t_[a-f0-9]{24}$|^rec_[a-z0-9-]{1,24}_[nseoab]$/.test(String(n || '')) ? String(n) + '.jpg' : ''; }
function _segPreparada(pid, n) { n = _segNombreFoto(n); return n ? _archivoPorNombre(_segFotosCarpeta(pid), n) : null; }
/** La foto como se puede ver: si el estudio la tapó, sale solo la tapada. */
function _segFotoVer(pid, fid, driveId) {
  var t = _segPreparada(pid, 't_' + fid);
  return _segFotoB64(t ? t.getId() : driveId);
}
function _segFotoDePaquete(paq, fid) {
  if (!paq) return false;
  if ((paq.partes || []).some(function (p) { return (p.fotos || []).some(function (x) { return x.fid === fid; }); })) return true;
  return ((paq.recorrido || {}).puntos || []).some(function (q) { return Object.keys(q.caras || {}).some(function (k) { return q.caras[k] === fid; }); });
}

// ─── % de avance: se lee de ObraCertif cada vez que alguien abre el seguimiento ───
// Salen SOLO porcentajes. Importes, incidencias, pagos y notas se usan para calcular y quedan acá.
function _segCertArchivo(id) {
  if (!/^[\w-]{4,40}$/.test(String(id || ''))) return null;
  var ca = CacheService.getScriptCache(), k = 'segcert_' + id, v = ca.get(k);
  if (v) try { var g = DriveApp.getFileById(v); if (!g.isTrashed()) return g; } catch (e) { }
  var rs = DriveApp.getFoldersByName('ObraCertif_Datos');
  while (rs.hasNext()) {
    var cs = rs.next().getFolders();
    while (cs.hasNext()) {
      var c = cs.next();
      if (c.getName().slice(-(id.length + 2)) !== '[' + id + ']') continue;
      var f = _archivoPorNombre(c, 'datos.json');
      if (f) { ca.put(k, f.getId(), 21600); return f; }
    }
  }
  return null;
}
function _segDiaN(f) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(f || '')); return m ? Math.round(Date.UTC(+m[1], m[2] - 1, +m[3]) / 864e5) : null; }
/** Semana de obra de una fecha: la 1 es la del inicio, de lunes a domingo. */
function _segSemana(inicio, f) {
  var a = _segDiaN(inicio), b = _segDiaN(f); if (a === null || b === null) return null;
  return Math.floor((b - (a - (a + 3) % 7)) / 7) + 1;
}
function _segAvance(paq) {
  if (!paq || !paq.certificados) return paq && paq.avance || null;
  try {
    var f = _segCertArchivo(paq.certificados), d = f && _dotLeerJSON(f), cs = d && d.certs;
    if (!cs || !cs.length) return paq.avance || null;
    var sem = [], ru = {}, prev = 0;
    cs.forEach(function (c, i) {
      var s = _segSemana(paq.inicio, c.fecha_medicion);
      if (s === null) { if (i === cs.length - 1) return; s = prev + 1; }   // el último sin fecha de medición todavía se está cargando
      if (s < prev || s < 1) return;
      var it = c.items_c || [], tot = 0, ac = 0;
      it.forEach(function (x) { var n = +x.importe_actual || 0; tot += n; ac += n * (+x.pct_acum || 0); });
      if (!tot) return;
      if (s === prev) sem.pop();
      sem.push({ s: s, pct: Math.round(1000 * ac / tot) / 10, cert: i + 1, fecha: String(c.fecha_medicion || '').slice(0, 10) }); prev = s;
      it.forEach(function (x) { var k = String(x.n); (ru[k] = ru[k] || { n: x.n, t: String(x.desc || ''), v: {} }).v[s] = Math.round(100 * (+x.pct_acum || 0)); });
    });
    return sem.length ? { semanas: sem, rubros: Object.keys(ru).map(function (k) { return ru[k]; }) } : (paq.avance || null);
  } catch (err) { console.warn('avance: ' + err); return paq.avance || null; }
}
/** El paquete como lo recibe el propietario: con el % del día y sin lo interno. */
function _segPaqueteVer(paq, estudio) {
  if (!paq) return null;
  paq.avance = _segAvance(paq); delete paq.certificados;
  if (!estudio) delete paq.cruces;
  return paq;
}

/** Lo que ve el propietario. Se arma campo por campo: nunca sale el registro entero. */
function _segPublico(pid) {
  var s = _segEstado(pid), paq = _segPaquete(pid, s.modelo.publicado);
  if (!paq) return { ok: true, publicado: false };
  var av = Object.keys(s.publicados).map(function (k) {
    var a = s.publicados[k];
    return {
      id: a.id, fecha: a.fecha, publicado: a.publicado, titulo: a.titulo, texto: a.texto, vinculos: a.vinculos,
      fotos: (a.fotos || []).map(function (x) { return { fid: x.fid, titulo: x.titulo }; })
    };
  }).sort(function (a, b) { return a.fecha === b.fecha ? (a.publicado < b.publicado ? -1 : 1) : (a.fecha < b.fecha ? -1 : 1); });
  return { ok: true, publicado: true, actualizado: s.actualizado || s.modelo.publicado.fecha, paquete: _segPaqueteVer(paq, false), avances: av };
}

/** Propietario. No toma el lock: solo lee. */
function _segPost(b) {
  var pid = _segObraDe(b.clave);
  if (!pid || (b.obra && String(b.obra) !== String(pid))) return _segNo();
  if (b.accion === 'seg_ver') return _json(_segPublico(pid));
  if (b.accion === 'seg_foto') {
    var s = _segEstado(pid), fid = String(b.foto || ''), hay = null;
    if (s.modelo.publicado) Object.keys(s.publicados).forEach(function (k) {
      (s.publicados[k].fotos || []).forEach(function (x) { if (x.fid === fid) hay = x; });
    });
    if (hay) return _segFotoVer(pid, fid, hay.driveId);
    var pre = _segPreparada(pid, fid);
    if (!pre || !_segFotoDePaquete(_segPaquete(pid, s.modelo.publicado), fid)) return _segNo();
    return _segFotoB64(pre.getId());
  }
  return _json({ ok: false, error: 'Acción desconocida.' });
}
function _segFotoB64(driveId) {
  var f = DriveApp.getFileById(driveId);
  if (f.isTrashed()) return _json({ ok: false, error: 'La foto ya no está.' });
  var bl = f.getBlob(), mime = String(bl.getContentType() || ''), by = bl.getBytes();
  if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) return _json({ ok: false, error: 'No es una foto.' });
  if (by.length > SEG_TOPE_FOTO) return _json({ ok: false, error: 'La foto es muy pesada.' });
  return _json({ ok: true, mime: mime, b64: Utilities.base64Encode(by) });
}

// ─── Estudio (equipos vinculados) ─────────────────────────────────
function _segDriveId(ph) {
  if (!ph || typeof ph !== 'object') ph = { url: ph };
  if (ph.driveId) return String(ph.driveId);
  var m = /[?&]id=([\w-]{10,})|\/d\/([\w-]{10,})/.exec(String(ph.url || ''));
  return m ? (m[1] || m[2]) : '';
}
function _segFid(pid, did) { return _syncHuella(pid + '|' + did).slice(0, 24); }
function _segFotosDe(pid, r) {
  return (r.photos || []).filter(function (x) { return x && !x.deletedAt; }).map(function (x) {
    var did = _segDriveId(x);
    return { fid: did ? _segFid(pid, did) : '', driveId: did, titulo: String(x.caption || '') };
  });
}
// Fotos de «📷 Fotos WhatsApp»: no están en los datos de la app, solo en la carpeta
// de la obra. Se eligen desde ahí, sin copiarlas. El permiso sale de que el archivo
// esté en ESA carpeta: un id de otro lado no sirve.
function _segWaDia(f) {
  var a = f.appProperties || {}, m = /^\d{4}-\d{2}-\d{2}/.exec(String(a.ocFecha || '')) || /^\d{4}-\d{2}-\d{2}/.exec(String(f.name || ''));
  return m ? m[0] : String(f.createdTime || '').slice(0, 10);
}
/** { fotos: [las que el visor puede mostrar], fuera: cuántos videos u otros archivos quedaron afuera } */
function _segWaLista(pid) {
  var todos = _fwLista(_fwCarpeta(pid));
  var fotos = todos.filter(function (f) { return /^image\/(jpeg|png|webp|gif)$/.test(f.mimeType) && !(+f.size > SEG_TOPE_FOTO); });
  return { fotos: fotos, fuera: todos.length - fotos.length };
}
/** De los ids pedidos, los que hoy son fotos de esa obra. */
function _segWaElegidas(pid, ids) {
  if (!ids.length) return [];
  var hay = {}; _segWaLista(pid).fotos.forEach(function (f) { hay['f_' + f.id] = f; });
  return ids.filter(function (x, i) { return ids.indexOf(x) === i && hay['f_' + x]; })
    .map(function (x) { return { fid: _segFid(pid, x), id: x, dia: _segWaDia(hay['f_' + x]) }; });
}
function _segWaVer(pid, dia) {
  var l = _segWaLista(pid);
  if (!dia) {
    var n = {}; l.fotos.forEach(function (f) { var k = _segWaDia(f); n[k] = (n[k] || 0) + 1; });
    return _json({ ok: true, fuera: l.fuera, dias: Object.keys(n).sort().reverse().map(function (k) { return { dia: k, n: n[k] }; }) });
  }
  var del = l.fotos.filter(function (f) { return _segWaDia(f) === dia; }).sort(function (a, b) { return String(a.name) < String(b.name) ? -1 : 1; });
  var minis = {}, con = del.filter(function (f) { return f.thumbnailLink; });
  for (var i = 0; i < con.length; i += 30) {
    var g = con.slice(i, i + 30);
    try {
      UrlFetchApp.fetchAll(g.map(function (f) {
        return { url: String(f.thumbnailLink).replace(/=s\d+$/, '=s320'), muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
      })).forEach(function (r, k) {
        if (r.getResponseCode() !== 200) return;
        var bl = r.getBlob(), mime = String(bl.getContentType() || '');
        if (/^image\/(jpeg|png|webp|gif)$/.test(mime)) minis[g[k].id] = 'data:' + mime + ';base64,' + Utilities.base64Encode(bl.getBytes());
      });
    } catch (err) { console.warn('miniaturas: ' + err); } // sin miniatura se pide la foto entera
  }
  return _json({ ok: true, dia: dia, fotos: del.map(function (f) { return { fid: _segFid(pid, f.id), id: f.id, dia: dia, mini: minis[f.id] || '' }; }) });
}
function _segPersonal(t, r) { return t === 'notas' && (r.tipo === 'personal' || /Diario personal$/.test(String(r.cuaderno || ''))); }
function _segFecha(r) { return String(r.fecha || r.date || '').slice(0, 10); }
/** El registro, si existe, es de esa obra y se puede publicar. */
function _segRegistro(d, pid, t, id) {
  if (!Object.prototype.hasOwnProperty.call(SEG_TABLAS, t)) return null;
  return (d[t] || []).filter(function (r) { return r && r.id === id && r.projectId === pid && !r.deletedAt && !_segPersonal(t, r); })[0] || null;
}
function _segTieneMonto(t) {
  return /(\$|u\$s|\b(?:usd|ars)\b)\s*\d|\d[\d.,]*\s*(?:mil(?:lones|l[oó]n)?\s+(?:de\s+)?)?(?:pesos|d[oó]lares|usd|ars)\b/i.test(String(t || ''));
}
/** Saca del paquete lo interno, venga como venga. */
function _segLimpiar(x) {
  if (Array.isArray(x)) return x.map(_segLimpiar);
  if (!x || typeof x !== 'object') return x;
  var o = {};
  Object.keys(x).forEach(function (k) { if (['fuente', 'nota', 'dwg', 'interno', 'driveId'].indexOf(k) < 0) o[k] = _segLimpiar(x[k]); });
  return o;
}

function _segPreparadas(pid) {
  var it = _segFotosCarpeta(pid).getFiles(), l = [];
  while (it.hasNext()) l.push(it.next().getName().replace(/\.jpg$/, ''));
  return l;
}

function _segEstudio(b) {
  var d = _dotDatos(), pid = String(b.pid || '');
  var obra = (d.projects || []).filter(function (p) { return p && p.id === pid; })[0];
  if (!obra) return _json({ ok: false, sinObra: true, error: 'Esa obra todavía no llegó al servidor. Volvé a Obra Control y esperá a que diga «Sincronizado».' });
  var s = _segEstado(pid), t = String(b.tbl || ''), id = String(b.id || ''), clave = t + ':' + id, a = b.accion, ahora = _dotAhora();
  var r = id ? _segRegistro(d, pid, t, id) : null;

  if (a === 'sync_seg_ver') {
    var regs = [];
    Object.keys(SEG_TABLAS).forEach(function (tb) {
      (d[tb] || []).forEach(function (x) {
        if (!x || !_segRegistro(d, pid, tb, x.id)) return;
        var def = SEG_TABLAS[tb], k = tb + ':' + x.id, pub = s.publicados[k];
        regs.push({
          tbl: tb, id: x.id, fecha: _segFecha(x), titulo: String(x[def.titulo] || ''),
          campos: Object.keys(def.campos).filter(function (c) { return x[c]; }).map(function (c) { return { c: c, n: def.campos[c], t: String(x[c]) }; }),
          fotos: _segFotosDe(pid, x).map(function (f) { return { fid: f.fid, titulo: f.titulo }; }),
          vinculo: s.vinculos[k] || null, publicado: pub ? pub.publicado : '',
          cambio: !!(pub && (pub.base !== String(x.updatedAt || '') || pub.vinc !== JSON.stringify(s.vinculos[k] || null)))
        });
      });
    });
    regs.sort(function (x, y) { return x.fecha < y.fecha ? 1 : -1; });
    var huerfanos = Object.keys(s.publicados).filter(function (k) { return !regs.some(function (x) { return x.tbl + ':' + x.id === k; }); })
      .map(function (k) { return { clave: k, titulo: s.publicados[k].titulo, fecha: s.publicados[k].fecha }; });
    var m = s.modelo.borrador || s.modelo.publicado;
    return _json({
      ok: true, obra: { id: pid, nombre: obra.name || '' }, modelo: s.modelo, paquete: _segPaqueteVer(_segPaquete(pid, m), true),
      preparadas: _segPreparadas(pid),
      registros: regs, huerfanos: huerfanos, vista: _segPublico(pid)
    });
  }
  if (a === 'sync_seg_wa') return _segWaVer(pid, String(b.dia || ''));
  if (a === 'sync_seg_foto' && b.wa) {
    var fw = DriveApp.getFileById(String(b.wa)), pa = fw.getParents(), carpW = _fwCarpeta(pid), suya = false;
    while (pa.hasNext()) if (pa.next().getId() === carpW) suya = true;
    return suya ? (b.original ? _segFotoB64(String(b.wa)) : _segFotoVer(pid, _segFid(pid, String(b.wa)), String(b.wa))) : _json({ ok: false, error: 'Esa foto no es de esta obra.' });
  }
  if (a === 'sync_seg_foto') {
    var ft = r ? _segFotosDe(pid, r).filter(function (x) { return x.fid && x.fid === b.foto; })[0] : null;
    if (!ft) Object.keys(s.publicados).forEach(function (k) { (s.publicados[k].fotos || []).forEach(function (x) { if (x.fid === b.foto) ft = x; }); });
    if (ft) return b.original ? _segFotoB64(ft.driveId) : _segFotoVer(pid, ft.fid, ft.driveId);
    var pr = _segPreparada(pid, b.foto);
    return pr ? _segFotoB64(pr.getId()) : _json({ ok: false, error: 'No encuentro esa foto.' });
  }
  // Foto ya preparada en el teléfono o la computadora: una de las semanas cargadas o una con zonas tapadas
  if (a === 'sync_seg_foto_subir') {
    var nf = _segNombreFoto(b.nombre), by = String(b.b64 || '');
    if (!nf || !by) return _json({ ok: false, error: 'Esa foto no tiene un nombre válido.' });
    if (by.length > 4 * 1024 * 1024) return _json({ ok: false, error: 'La foto es muy pesada.' });
    var bin = Utilities.base64Decode(by);
    if ((bin[0] & 255) !== 255 || (bin[1] & 255) !== 216) return _json({ ok: false, error: 'La foto tiene que ser JPG.' });
    var cf = _segFotosCarpeta(pid), vieja = _archivoPorNombre(cf, nf);
    cf.createFile(Utilities.newBlob(bin, 'image/jpeg', nf)); if (vieja) vieja.setTrashed(true);
    return _json({ ok: true });
  }
  if (a === 'sync_seg_foto_destapar') {
    var vt = _segPreparada(pid, 't_' + String(b.foto || '')); if (vt) vt.setTrashed(true);
    return _json({ ok: true });
  }
  if (a === 'sync_seg_modelo') {
    var p = b.paquete || {}, mo = p.modelo;
    if (p.formato !== 'seguimiento-obra/1' || !mo || !Array.isArray(mo.elementos) || !mo.elementos.length || !Array.isArray(p.etapas)) return _json({ ok: false, error: 'Ese archivo no es un modelo de Seguimiento de obra.' });
    if (p.obraId && p.obraId !== pid) return _json({ ok: false, error: 'Ese modelo es de otra obra.' });
    if (mo.elementos.some(function (e) { return !e || !e.id; })) return _json({ ok: false, error: 'Al modelo le faltan los identificadores de los elementos.' });
    var limpio = { formato: p.formato };
    ['nombre', 'rol', 'inicio', 'estado', 'etapas', 'glosario', 'terminada', 'modelo', 'semanas', 'partes', 'piezas', 'rubros', 'recorrido', 'avance', 'certificados', 'cruces'].forEach(function (k) { if (p[k] !== undefined) limpio[k] = _segLimpiar(p[k]); });
    var txt = JSON.stringify(limpio);
    if (txt.length > SEG_TOPE_MODELO) return _json({ ok: false, error: 'El modelo es muy pesado.' });
    var nombre = 'modelo_' + _segId(pid) + '_' + Date.now().toString(36) + Utilities.getUuid().slice(0, 4) + '.json';
    _segCarpeta().createFile(Utilities.newBlob(txt, 'application/json', nombre));
    s.modelo.borrador = { archivo: nombre, fecha: ahora };
    _segGuardar(pid, s);
    return _json({ ok: true });
  }
  if (a === 'sync_seg_modelo_publicar') {
    if (!s.modelo.borrador) return _json({ ok: false, error: 'No hay un modelo nuevo para publicar.' });
    s.modelo.publicado = s.modelo.borrador; delete s.modelo.borrador;
    s.actualizado = ahora; _segGuardar(pid, s);
    return _json({ ok: true });
  }
  if (a === 'sync_seg_modelo_ocultar') {
    if (s.modelo.publicado && !s.modelo.borrador) s.modelo.borrador = s.modelo.publicado;
    delete s.modelo.publicado; _segGuardar(pid, s);
    return _json({ ok: true });
  }
  if (a === 'sync_seg_despublicar') {
    delete s.publicados[String(b.clave || clave)];
    s.actualizado = ahora; _segGuardar(pid, s);
    return _json({ ok: true });
  }
  if (!r) return _json({ ok: false, error: 'No encuentro ese registro en esta obra. Si es nuevo, esperá a que Obra Control diga «Sincronizado».' });

  if (a === 'sync_seg_vinculo') {
    var v = b.vinculo || {}, def2 = SEG_TABLAS[t], fids = _segFotosDe(pid, r).map(function (x) { return x.fid; });
    var pedidas = (Array.isArray(v.wa) ? v.wa : []).map(function (x) { return String((x && x.id) || x || ''); }).filter(Boolean).slice(0, 100);
    var wa = _segWaElegidas(pid, pedidas);
    s.vinculos[clave] = {
      vinculos: (v.vinculos || []).filter(function (x) { return x && x.id && (x.t === 'sector' || x.t === 'elemento'); }).slice(0, 300)
        .map(function (x) { return { t: x.t, id: String(x.id), estado: x.estado === 'terminado' ? 'terminado' : 'curso' }; }),
      campos: (v.campos || []).filter(function (c) { return Object.prototype.hasOwnProperty.call(def2.campos, c); }),
      fotos: (v.fotos || []).filter(function (x) { return x && fids.indexOf(x) >= 0; }), wa: wa, actualizado: ahora
    };
    _segGuardar(pid, s);
    return _json({ ok: true, perdidas: pedidas.length - wa.length });
  }
  if (a === 'sync_seg_publicar') {
    var vi = s.vinculos[clave], paq = _segPaquete(pid, s.modelo.publicado);
    if (!paq) return _json({ ok: false, error: 'Primero publicá el modelo 3D.' });
    if (!vi) return _json({ ok: false, error: 'Primero guardá el borrador del avance.' });
    var ids = {}; paq.modelo.elementos.forEach(function (e) { ids['elemento:' + e.id] = 1; });
    (paq.modelo.ambientes || []).forEach(function (e) { ids['sector:' + e.nombre] = 1; });
    if (vi.vinculos.some(function (x) { return !ids[x.t + ':' + x.id]; })) return _json({ ok: false, error: 'Hay elementos vinculados que no están en el modelo publicado. Publicá el modelo nuevo o quitalos.' });
    if (!vi.vinculos.length) return _json({ ok: false, error: 'Vinculá al menos un sector o elemento del modelo.' });
    var titulo = String(r[SEG_TABLAS[t].titulo] || 'Avance de obra');
    var texto = vi.campos.map(function (c) { return String(r[c] || ''); }).filter(Boolean).join('\n\n');
    var fotos = _segFotosDe(pid, r).filter(function (x) { return x.fid && vi.fotos.indexOf(x.fid) >= 0; });
    var waIds = (vi.wa || []).map(function (x) { return x.id; }), waHoy = _segWaElegidas(pid, waIds);
    if (waHoy.length < waIds.length) return _json({ ok: false, error: 'Hay fotos elegidas que ya no están en Fotos WhatsApp. Guardá el borrador de nuevo y revisalas.' });
    waHoy.forEach(function (x) {
      if (fotos.some(function (y) { return y.fid === x.fid; })) return;
      fotos.push({ fid: x.fid, driveId: x.id, titulo: x.dia && x.dia !== _segFecha(r) ? 'Foto del ' + x.dia.split('-').reverse().join('/') : '' });
    });
    if (fotos.length > SEG_FOTOS_MAX) return _json({ ok: false, error: 'Son ' + fotos.length + ' fotos. El máximo por semana es ' + SEG_FOTOS_MAX + '.' });
    if ([titulo, texto].concat(fotos.map(function (x) { return x.titulo; })).some(_segTieneMonto)) return _json({ ok: false, monto: true, error: 'No se publicó: el título, el texto o el pie de una foto tiene un monto. Sacalo del registro o no incluyas ese texto.' });
    // Misma clave = mismo avance: volver a publicar lo reemplaza, no lo repite
    s.publicados[clave] = {
      id: _syncHuella(pid + '|' + clave).slice(0, 12), fecha: _segFecha(r), publicado: ahora, titulo: titulo, texto: texto,
      vinculos: vi.vinculos, fotos: fotos, base: String(r.updatedAt || ''), vinc: JSON.stringify(vi)
    };
    s.actualizado = ahora; _segGuardar(pid, s);
    return _json({ ok: true });
  }
  return _json({ ok: false, error: 'Acción desconocida.' });
}
