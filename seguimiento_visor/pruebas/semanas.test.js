// Obra por semanas: % leído de ObraCertif, fotos preparadas o tapadas, y lo interno que no sale. Todo inventado.
const { test } = require('node:test'), A = require('node:assert/strict'), { crear, casa, dibujo, CLAVE } = require('./simulador');
const JPG = n => Buffer.concat([Buffer.from([255, 216, 255]), Buffer.from('foto-' + n)]).toString('base64');
const item = (n, desc, imp, ac) => ({ n, desc, incid: 0.5, grupo: 'gruesa', importe_base: imp, importe_actual: imp, pct_acum: ac });
const cert = (id, fecha, a, b) => ({ id, label: 'Certif. ' + id, fecha_medicion: fecha, pagado_anterior: 888777, pago_recibido: 999111, items_c: [item(1, 'Muros', 300000, a), item(2, 'Losa', 100000, b)], items_mo: [] });
function armar(ext) {
  const S = crear(), car = S.raiz.createFolder('ObraCertif_Datos').createFolder('Prueba — Casa [oc_prueba1]');
  const p = casa('CASA NORTE', 12); p.inicio = '2026-11-01'; p.semanas = true; p.certificados = 'oc_prueba1'; p.piezas = { muro: { n: 'Muro', d: '' }, losa: { n: 'Losa', d: '' } }; p.rubros = { 1: { t: 'Paredes', piezas: ['muro'] }, 2: { t: 'Techo', piezas: ['losa'] } };
  p.cruces = [{ id: 'c1', n: 1, t: 'CRUCE-INTERNO', que: 'x' }]; p.partes = [{ n: 1, tipo: 'semana', fecha: '2026-10-26', hasta: '2026-11-01', titulo: 'Primera', resumen: '', hizo: [], fotos: [{ fid: 's01-1', titulo: 'Terreno' }] }];
  if (ext) ext(p);
  const f = car.createFile(S.ctx.Utilities.newBlob('', 'application/json', 'datos.json'));
  const certs = l => f.setContent(JSON.stringify({ id: 'oc_prueba1', certs: l }));
  certs([cert(1, '2026-11-04', .4, 0), cert(2, '', .8, 0), cert(3, '2026-11-19', 1, .2)]);
  A.ok(S.estudio('modelo', 'obraA1', { paquete: p }).ok); A.ok(S.estudio('modelo_publicar', 'obraA1').ok);
  return { S, certs };
}
test('el % sale del certificado y se actualiza solo; no sale ningún importe', () => {
  const { S, certs } = armar(), v = () => S.prop(CLAVE.ana, 'ver').paquete.avance;
  A.deepEqual(v().semanas.map(s => [s.s, s.pct]), [[2, 30], [3, 60], [4, 80]]);
  certs([cert(1, '2026-11-04', .4, 0), cert(2, '', .8, 0), cert(3, '2026-11-19', 1, .2), cert(4, '', 1, .9)]);
  A.equal(v().semanas.length, 3, 'un certificado sin fecha de medición todavía se está cargando');
  certs([cert(1, '2026-11-04', .4, 0), cert(2, '', .8, 0), cert(3, '2026-11-19', 1, .2), cert(4, '2026-11-26', 1, 1)]);
  A.deepEqual(v().semanas.pop(), { s: 5, pct: 100, cert: 4, fecha: '2026-11-26' }); A.equal(v().rubros[1].v[5], 100);
  for (const t of [JSON.stringify(S.prop(CLAVE.ana, 'ver')), JSON.stringify(S.estudio('ver', 'obraA1'))]) for (const m of ['300000', '888777', '999111', 'importe', 'incid', 'pagado', 'oc_prueba1']) A.ok(!t.includes(m), m);
});
test('si ObraCertif no está o el archivo está roto, el seguimiento abre igual', () => {
  const { S } = armar(); S.raiz.cs.find(c => c.nom === 'ObraCertif_Datos').cs[0].fs[0].setContent('{roto');
  const j = S.prop(CLAVE.ana, 'ver'); A.ok(j.ok && j.publicado); A.equal(j.paquete.avance, null);
});
test('los cruces entre instalaciones son solo del estudio', () => {
  const { S } = armar(), e = S.estudio('ver', 'obraA1');
  A.ok(!JSON.stringify(S.prop(CLAVE.ana, 'ver')).includes('CRUCE-INTERNO')); A.equal(e.paquete.cruces.length, 1); A.ok(!JSON.stringify(e.vista).includes('CRUCE-INTERNO'));
});
test('fotos preparadas: las sube el estudio y solo se ven las del modelo publicado', () => {
  const { S } = armar(); A.ok(!S.prop(CLAVE.ana, 'foto', { foto: 's01-1' }).ok);
  A.ok(S.estudio('foto_subir', 'obraA1', { nombre: 's01-1', b64: JPG(1) }).ok); A.ok(S.estudio('foto_subir', 'obraA1', { nombre: 's09-9', b64: JPG(9) }).ok);
  A.equal(S.prop(CLAVE.ana, 'foto', { foto: 's01-1' }).b64, JPG(1)); A.ok(!S.prop(CLAVE.ana, 'foto', { foto: 's09-9' }).ok); A.ok(!S.prop(CLAVE.beto, 'foto', { foto: 's01-1' }).ok);
  for (const n of ['../x', 'estado_obraA1', 's01-1.html', '']) A.ok(!S.estudio('foto_subir', 'obraA1', { nombre: n, b64: JPG(1) }).ok, n);
  A.ok(!S.estudio('foto_subir', 'obraA1', { nombre: 's01-2', b64: Buffer.from('<html>').toString('base64') }).ok); A.ok(!S.post({ accion: 'seg_foto_subir', clave: CLAVE.ana, nombre: 's01-1', b64: JPG(2) }).ok);
});
test('recorrido en fotos 360: las caras se suben, viajan con el modelo y solo las ve su propietario', () => {
  const { S } = armar(p => { p.recorrido = { web: 'https://ejemplo.test', giro: 0, puntos: [{ id: 'estar', n: 'Estar', p: [1, 1, 1.6], caras: { n: 'rec_estar_n' } }] }; });
  A.equal(S.prop(CLAVE.ana, 'ver').paquete.recorrido.puntos.length, 1); A.ok(!S.prop(CLAVE.ana, 'foto', { foto: 'rec_estar_n' }).ok);
  for (const n of ['rec_estar_n', 'rec_otra_n']) A.ok(S.estudio('foto_subir', 'obraA1', { nombre: n, b64: JPG(3) }).ok);
  A.equal(S.prop(CLAVE.ana, 'foto', { foto: 'rec_estar_n' }).b64, JPG(3)); A.ok(!S.prop(CLAVE.ana, 'foto', { foto: 'rec_otra_n' }).ok); A.ok(!S.prop(CLAVE.beto, 'foto', { foto: 'rec_estar_n' }).ok);
  A.ok(!S.estudio('foto_subir', 'obraA1', { nombre: 'rec_../x_n', b64: JPG(3) }).ok);
});
test('foto tapada: al propietario le llega solo la tapada', () => {
  const { S } = armar(), r = { tbl: 'visitas', id: 'visA' }, fid = S.estudio('ver', 'obraA1').registros.find(x => x.id === 'visA').fotos[0].fid;
  S.estudio('vinculo', 'obraA1', { ...r, vinculo: { vinculos: [{ t: 'sector', id: 'Cocina' }], campos: [], fotos: [fid], wa: [] } }); A.ok(S.estudio('publicar', 'obraA1', r).ok);
  const o = S.prop(CLAVE.ana, 'foto', { foto: fid }).b64; S.estudio('foto_subir', 'obraA1', { nombre: 't_' + fid, b64: JPG('tapada') });
  A.equal(S.prop(CLAVE.ana, 'foto', { foto: fid }).b64, JPG('tapada')); A.equal(S.estudio('foto', 'obraA1', { ...r, foto: fid, original: 1 }).b64, o);
  A.ok(S.estudio('ver', 'obraA1').preparadas.includes('t_' + fid)); S.estudio('foto_destapar', 'obraA1', { foto: fid }); A.equal(S.prop(CLAVE.ana, 'foto', { foto: fid }).b64, o);
});
test('más de 30 fotos no se publican', () => {
  const { S } = armar(), c = S.raiz.cs.find(x => x.nom === 'fotos').cs[0].cs[0], r = { tbl: 'visitas', id: 'visA' };
  const l = [...Array(31)].map((_, i) => ({ id: c.createFile(S.ctx.Utilities.newBlob([1, 2, i], 'image/png', '2026-12-11 X ' + i + '.png')).id }));
  const v = wa => S.estudio('vinculo', 'obraA1', { ...r, vinculo: { vinculos: [{ t: 'sector', id: 'Cocina' }], campos: [], fotos: [], wa } });
  v(l); const j = S.estudio('publicar', 'obraA1', r); A.ok(!j.ok); A.match(j.error, /31 fotos/); v(l.slice(0, 30)); A.ok(S.estudio('publicar', 'obraA1', r).ok);
});
