// Permisos y publicación, del lado del servidor. node --test servidor.test.js
const { test } = require('node:test'), A = require('node:assert/strict'), { crear, casa, SECRETO, EQUIPO, CLAVE } = require('./simulador');
const vinc = { vinculos: [{ t: 'elemento', id: 'm-oeste', estado: 'terminado' }, { t: 'sector', id: 'Cocina', estado: 'curso' }], campos: ['description'] };
const fids = (S, pid, id) => S.estudio('ver', pid).registros.find(r => r.id === id).fotos.map(f => f.fid);
function publicada() {
  const S = crear();
  for (const [pid, n, v] of [['obraA1', 'CASA NORTE', 'visA'], ['obraB2', 'CASA SUR', 'visB']]) {
    A.ok(S.estudio('modelo', pid, { paquete: casa(n, 12) }).ok); A.ok(S.estudio('modelo_publicar', pid).ok);
    A.ok(S.estudio('vinculo', pid, { tbl: 'visitas', id: v, vinculo: { ...vinc, fotos: fids(S, pid, v).slice(0, 2) } }).ok);
    const r = S.estudio('publicar', pid, { tbl: 'visitas', id: v }); A.ok(r.ok, r.error);
  }
  return S;
}
test('sin modelo publicado: no publicado, también si está cargado como borrador', () => {
  const S = crear(); A.deepEqual(S.prop(CLAVE.ana, 'ver'), { ok: true, publicado: false });
  S.estudio('modelo', 'obraA1', { paquete: casa('X', 12) }); A.deepEqual(S.prop(CLAVE.ana, 'ver'), { ok: true, publicado: false });
  A.equal(S.estudio('publicar', 'obraA1', { tbl: 'visitas', id: 'visA' }).ok, false);
});
test('el propietario ve lo elegido y nada más', () => {
  const S = publicada(), j = S.prop(CLAVE.ana, 'ver', { obra: 'obraA1' }), t = JSON.stringify(j);
  A.equal(j.avances.length, 1); A.equal(j.avances[0].texto, 'Se levantaron los muros de la cocina.'); A.equal(j.avances[0].fotos.length, 2); A.ok(j.actualizado);
  for (const x of ['OBSERVACION-PRIVADA', 'FOTO-NO-ELEGIDA', 'COMENTARIO-INTERNO', 'INTERNO-DEL-MODELO', 'NOTA-PERSONAL', 'BORRADOR-SECRETO', 'SUR', '777123', '450.000', 'DRIVE_', 'drive.google', 'visA', 'segClave']) A.ok(!t.includes(x), x);
});
test('enlaces y archivos de otra obra, bloqueados', () => {
  const S = publicada(), fb = S.prop(CLAVE.beto, 'ver').avances[0].fotos[0].fid, fa = S.prop(CLAVE.ana, 'ver').avances[0].fotos[0].fid;
  A.ok(S.prop(CLAVE.ana, 'ver', { obra: 'obraB2' }).sinAcceso); A.ok(S.prop(CLAVE.ana, 'foto', { foto: fb }).sinAcceso); A.ok(S.prop(CLAVE.beto, 'foto', { foto: fa }).sinAcceso);
  A.ok(S.prop(CLAVE.ana, 'foto', { foto: fa }).b64);
  A.ok(S.prop(CLAVE.ana, 'foto', { foto: S.f.a1.id }).sinAcceso); A.ok(S.prop(CLAVE.ana, 'foto', { foto: fids(S, 'obraA1', 'visA')[2] }).sinAcceso);
});
test('sin clave propia no se entra: clave compartida, id del colaborador, id de obra, otro rol', () => {
  const S = publicada();
  for (const c of ['', SECRETO, 'colAna', 'obraA1', 'c3'.repeat(24), 'z'.repeat(48), 'constructor', null, { a: 1 }]) A.ok(S.prop(c, 'ver', { obra: 'obraA1' }).sinAcceso, String(c));
  for (const a of ['ver', 'publicar', 'modelo', 'despublicar']) { A.ok(S.post({ accion: 'sync_seg_' + a, eq: CLAVE.ana, pid: 'obraA1' }).sinPermiso); A.ok(S.post({ accion: 'sync_seg_' + a, secreto: SECRETO, pid: 'obraA1' }).sinPermiso); }
});
test('modelo, estado y fotos quedan privados en Drive', () => {
  const S = publicada(), c = S.seguimiento(); A.ok(c.fs.length >= 4); A.ok(!c.publico && c.fs.every(f => !f.publico)); A.ok(!S.f.a1.publico);
});
test('el borrador no reemplaza lo publicado; tampoco editar la visita', () => {
  const S = publicada(), antes = JSON.stringify(S.prop(CLAVE.ana, 'ver'));
  S.estudio('vinculo', 'obraA1', { tbl: 'visitas', id: 'visA', vinculo: { vinculos: [], campos: ['observations'], fotos: [] } });
  S.estudio('vinculo', 'obraA1', { tbl: 'visitas', id: 'visA2', vinculo: vinc }); S.estudio('modelo', 'obraA1', { paquete: casa('MODELO NUEVO', 20) });
  A.ok(S.guardar(d => { const v = d.visitas.find(x => x.id === 'visA'); v.description = 'CAMBIADO'; v.updatedAt = '2026-12-20T00:00:00Z'; }).ok);
  A.equal(JSON.stringify(S.prop(CLAVE.ana, 'ver')), antes); A.equal(S.estudio('ver', 'obraA1').registros.find(r => r.id === 'visA').cambio, true);
});
test('volver a publicar reemplaza, no duplica, y no toca los datos de la app', () => {
  const S = publicada(), d0 = JSON.stringify(S.leer()); A.ok(S.estudio('publicar', 'obraA1', { tbl: 'visitas', id: 'visA' }).ok);
  A.equal(S.prop(CLAVE.ana, 'ver').avances.length, 1); A.equal(JSON.stringify(S.leer()), d0); A.equal(S.leer().visitas.length, 3); A.equal(S.archivos.size, [...S.archivos.values()].length);
  A.ok(S.estudio('despublicar', 'obraA1', { tbl: 'visitas', id: 'visA' }).ok); A.equal(S.prop(CLAVE.ana, 'ver').avances.length, 0);
});
test('la obra cambia de nombre: mismo acceso', () => {
  const S = publicada(); S.guardar(d => { d.projects[0].name = 'OTRO NOMBRE'; }); A.equal(S.prop(CLAVE.ana, 'ver', { obra: 'obraA1' }).avances.length, 1); A.equal(S.estudio('ver', 'obraA1').obra.nombre, 'OTRO NOMBRE');
});
test('baja del propietario: corta modelo y fotos en el momento; reactivar lo devuelve', () => {
  const S = publicada(), f = S.prop(CLAVE.ana, 'ver').avances[0].fotos[0].fid;
  S.guardar(d => { d.colaboradores[0].estado = 'revocado'; }); A.ok(S.prop(CLAVE.ana, 'ver').sinAcceso); A.ok(S.prop(CLAVE.ana, 'foto', { foto: f }).sinAcceso); A.ok(S.prop(CLAVE.beto, 'ver').publicado);
  S.guardar(d => { d.colaboradores[0].estado = 'aceptado'; }); A.ok(S.prop(CLAVE.ana, 'ver').publicado);
  S.guardar(d => { d.colaboradores = d.colaboradores.filter(c => c.id !== 'colAna'); }); A.ok(S.prop(CLAVE.ana, 'ver').sinAcceso);
});
test('montos, notas personales y registros de otra obra no se publican', () => {
  const S = publicada(), v = { vinculos: vinc.vinculos, campos: ['texto'], fotos: [] };
  A.ok(S.estudio('vinculo', 'obraA1', { tbl: 'notas', id: 'notaA', vinculo: v }).ok); A.ok(S.estudio('publicar', 'obraA1', { tbl: 'notas', id: 'notaA' }).monto);
  A.equal(S.estudio('vinculo', 'obraA1', { tbl: 'notas', id: 'notaP', vinculo: v }).ok, false); A.equal(S.estudio('vinculo', 'obraA1', { tbl: 'visitas', id: 'visB', vinculo: vinc }).ok, false); A.equal(S.estudio('vinculo', 'obraA1', { tbl: 'economia', id: 'ecoA', vinculo: v }).ok, false);
  for (const t of ['$450', 'USD 300', '2.000 pesos', '3 millones de pesos', 'u$s 40']) A.ok(S.ctx._segTieneMonto(t), t); for (const t of ['4,80 × 7,60 m', '12 m2 de muro', 'arsenal 3']) A.ok(!S.ctx._segTieneMonto(t), t);
});
test('lo que ya existía sigue andando', () => {
  const S = crear(); A.ok(S.get({ action: 'ping', secreto: SECRETO }).ok); A.ok(S.post({ accion: 'sync_bandeja', eq: EQUIPO, token: 'colAna', mensajes: [{ id: 'x' }] }).ok); A.equal(S.bandeja('colAna').mensajes[0].id, 'x');
  A.ok(S.post({ secreto: SECRETO, payload: { id: 'inf1', obraName: 'x', ayudante: 'y', mensajeGeneral: 'dice "seg_ver" en el texto' } }).ok); const l = S.ctx.__locks; S.prop(CLAVE.ana, 'ver'); A.equal(S.ctx.__locks, l);
});
test('con la clave de los links no se listan, leen, sacan ni recuperan informes, ni se publican bandejas', () => {
  const S = crear(); A.ok(S.enviar('colBeto', CLAVE.beto).ok);
  for (const a of ['list', 'get', 'ack', 'recuperar', 'aviso_hoy']) for (const n of [a, 'sync_inf_' + a]) for (const eq of ['', SECRETO, CLAVE.ana]) { const t = JSON.stringify(S.get({ action: n, secreto: SECRETO, clave: CLAVE.ana, eq, id: 'inf_colBeto' })); A.ok(t.includes('"ok":false'), n); A.ok(!t.includes('INFORME-DE') && !t.includes('colBeto'), n); }
  for (const accion of ['bandeja', 'sync_bandeja']) A.equal(S.post({ secreto: SECRETO, accion, token: 'colBeto', mensajes: [{ id: 'FALSO' }] }).ok, false);
  A.ok(!JSON.stringify(S.bandeja('colBeto', CLAVE.beto)).includes('FALSO'));
  for (const accion of ['push_alta', 'push_baja']) A.equal(S.post({ secreto: SECRETO, accion, token: '_arq', sub: { endpoint: 'https://x/1' } }).ok, false);
});
test('el estudio lista, lee y saca informes desde un equipo vinculado', () => {
  const S = crear(); S.enviar('colAna', CLAVE.ana); A.equal(S.informes('list').informes.length, 1); A.equal(S.informes('get', { id: 'inf_colAna' }).payload.mensajeGeneral, 'INFORME-DE-colAna');
  A.ok(S.informes('ack', { id: 'inf_colAna' }).ok); A.equal(S.informes('list').informes.length, 0); A.equal(S.informes('recuperar', { id: 'inf_colAna' }).payload.mensajeGeneral, 'INFORME-DE-colAna'); A.ok(S.informes('aviso_hoy').ok); A.ok(S.post({ accion: 'sync_push_alta', eq: EQUIPO, sub: { endpoint: 'https://x/1' } }).ok);
});
test('link viejo sigue andando; al anularlo solo entra el nuevo', () => {
  const S = crear(); A.ok(S.bandeja('colAna').ok); A.ok(S.enviar('colAna').ok);
  S.guardar(d => { d.colaboradores[0].segClave = 'd4'.repeat(24); d.colaboradores[0].soloClave = true; });
  for (const k of [undefined, '', CLAVE.ana, CLAVE.beto, 'z'.repeat(48)]) { A.equal(S.bandeja('colAna', k).sinAcceso, 'anulado'); A.equal(S.enviar('colAna', k).sinAcceso, 'anulado'); A.equal(S.get({ action: 'archivo', secreto: SECRETO, token: 'colAna', clave: k, id: S.f.a1.id }).sinAcceso, 'anulado'); }
  A.ok(S.prop(CLAVE.ana, 'ver').sinAcceso); A.ok(S.bandeja('colAna', 'd4'.repeat(24)).ok); A.ok(S.enviar('colAna', 'd4'.repeat(24)).ok); A.ok(S.prop('d4'.repeat(24), 'ver').ok); A.ok(S.bandeja('colBeto').ok);
});
test('dado de baja no lee ni manda; también si se guardó por Google', () => {
  const S = crear(); A.ok(S.bandeja('colAna', CLAVE.ana).ok);
  const d = S.leer(); d.colaboradores[0].estado = 'revocado'; [...S.archivos.values()].find(f => f.nom === 'ObraControl_datos.json').setContent(JSON.stringify(d)); // sin pasar por el script
  A.equal(S.bandeja('colAna', CLAVE.ana).sinAcceso, 'baja'); A.equal(S.enviar('colAna', CLAVE.ana).sinAcceso, 'baja'); A.ok(S.prop(CLAVE.ana, 'ver').sinAcceso);
});
test('nadie pisa el informe de otro; una persona nueva sin sincronizar puede mandar pero no leer', () => {
  const S = crear(); S.enviar('colAna'); S.enviar('colBeto', '', { id: 'inf_colAna' }); A.equal(S.informes('get', { id: 'inf_colAna' }).payload.token, 'colAna'); A.equal(S.informes('list').informes.length, 2);
  S.enviar('colAna'); A.equal(S.informes('list').informes.length, 2); A.ok(S.enviar('recienCreado', 'x'.repeat(48)).ok); A.equal(S.bandeja('recienCreado', 'x'.repeat(48)).ok, false);
});
const conWa = (S, wa, pid = 'obraA1', id = 'visA') => S.estudio('vinculo', pid, { tbl: 'visitas', id, vinculo: { ...vinc, fotos: [], wa } });
test('Fotos WhatsApp: el estudio las ve por día, sin videos y solo las de esa obra', () => {
  const S = publicada(), l = S.estudio('wa', 'obraA1'); A.deepEqual(l.dias, [{ dia: '2026-12-14', n: 1 }, { dia: '2026-12-10', n: 2 }]); A.equal(l.fuera, 1);
  S.f.w2.sinMini = true; const d = S.estudio('wa', 'obraA1', { dia: '2026-12-10' }).fotos; A.deepEqual(d.map(x => x.id), [S.f.w1.id, S.f.w2.id]); A.match(d[0].mini, /^data:image\/png;base64,/); A.equal(d[1].mini, '');
  A.ok(S.estudio('foto', 'obraA1', { wa: S.f.w1.id }).b64); for (const x of [S.f.wb.id, S.f.a1.id]) A.equal(S.estudio('foto', 'obraA1', { wa: x }).ok, false);
  for (const eq of [SECRETO, CLAVE.ana]) for (const accion of ['sync_seg_wa', 'sync_fw_listar']) A.ok(S.post({ accion, eq, secreto: SECRETO, pid: 'obraA1' }).sinPermiso);
});
test('Fotos WhatsApp: el propietario ve solo las elegidas y publicadas, sin ids de Drive ni copias', () => {
  const S = publicada(), n = S.archivos.size, d0 = JSON.stringify(S.leer()); const antes = JSON.stringify(S.prop(CLAVE.ana, 'ver'));
  A.equal(conWa(S, [{ id: S.f.w2.id }, { id: S.f.w3.id }]).perdidas, 0); A.equal(JSON.stringify(S.prop(CLAVE.ana, 'ver')), antes, 'el borrador se vio');
  const fw2 = S.estudio('wa', 'obraA1', { dia: '2026-12-10' }).fotos[1].fid; A.ok(S.prop(CLAVE.ana, 'foto', { foto: fw2 }).sinAcceso);
  A.ok(S.estudio('publicar', 'obraA1', { tbl: 'visitas', id: 'visA' }).ok); const j = S.prop(CLAVE.ana, 'ver'), t = JSON.stringify(j);
  A.deepEqual(j.avances[0].fotos.map(x => x.titulo), ['', 'Foto del 14/12/2026']); for (const x of ['DRIVE_', S.f.w2.id, 'prueba/', 'NORTE 0']) A.ok(!t.includes(x), x);
  for (const x of j.avances[0].fotos) { A.ok(S.prop(CLAVE.ana, 'foto', { foto: x.fid }).b64); A.ok(S.prop(CLAVE.beto, 'foto', { foto: x.fid }).sinAcceso); }
  const w1 = S.estudio('wa', 'obraA1', { dia: '2026-12-10' }).fotos[0]; for (const x of [w1.fid, w1.id, S.f.w2.id]) A.ok(S.prop(CLAVE.ana, 'foto', { foto: x }).sinAcceso);
  A.equal(S.archivos.size, n, 'se copió un archivo'); A.equal(JSON.stringify(S.leer()), d0);
  S.estudio('despublicar', 'obraA1', { tbl: 'visitas', id: 'visA' }); A.ok(S.prop(CLAVE.ana, 'foto', { foto: fw2 }).sinAcceso);
});
test('Fotos WhatsApp: no entran las de otra obra, los videos ni las que ya no están', () => {
  const S = publicada(); A.equal(conWa(S, [S.f.wb.id, S.f.wv.id, S.f.a1.id, 'inventado', S.f.w1.id, S.f.w1.id]).perdidas, 5);
  const v = S.estudio('ver', 'obraA1').registros.find(r => r.id === 'visA').vinculo; A.deepEqual(v.wa.map(x => x.id), [S.f.w1.id]);
  S.f.w1.setTrashed(true); const r = S.estudio('publicar', 'obraA1', { tbl: 'visitas', id: 'visA' }); A.equal(r.ok, false); A.match(r.error, /ya no están/);
});
