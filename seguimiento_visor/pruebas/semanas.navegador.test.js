// Obra por semanas en el navegador. Mismo uso que navegador.test.js. Todo inventado.
const { test, before, after } = require('node:test'), A = require('node:assert/strict');
const { chromium, devices } = require('playwright'), { crear, servir, casa, EQUIPO, CLAVE } = require('./simulador');
let nav, S, srv, U, f; const errores = [];
const it = (n, d, ac) => ({ n, desc: d, incid: .5, importe_base: 7777, importe_actual: 7777, pct_acum: ac }), ce = (id, fecha, a, b) => ({ id, label: 'C' + id, fecha_medicion: fecha, items_c: [it(1, 'Muros', a), it(2, 'Losa', b)], items_mo: [] });
const certs = l => f.setContent(JSON.stringify({ id: 'oc_prueba1', certs: l }));
before(async () => {
  S = crear(); srv = await servir(S); U = 'http://127.0.0.1:' + srv.address().port; nav = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  f = S.raiz.createFolder('ObraCertif_Datos').createFolder('P [oc_prueba1]').createFile(S.ctx.Utilities.newBlob('', 'application/json', 'datos.json')); certs([ce(1, '2026-12-02', .4, 0)]);
  const p = casa('CASA NORTE', 12); Object.assign(p, { inicio: '2026-12-01', semanas: true, certificados: 'oc_prueba1', piezas: { muro: { n: 'Muro', d: '' }, losa: { n: 'Losa', d: '' } }, rubros: { 1: { t: 'Paredes', piezas: ['muro'] }, 2: { t: 'Techo', piezas: ['losa'] } },
    cruces: [{ id: 'c1', n: 1, niv: 'critico', t: 'CRUCE-INTERNO', que: 'x', hacer: ['y'], quien: 'z', sis: [], p: [1, 1, 1] }], partes: [{ n: 1, tipo: 'semana', fecha: '2026-11-30', hasta: '2026-12-06', titulo: 'Primera semana', resumen: '', hizo: [], sigue: [], etapas: {}, fotos: [] }] });
  p.modelo.elementos.forEach(e => { e.pieza = e.tipo === 'losa' ? 'losa' : 'muro'; e.desde = null; });
  A.ok(S.estudio('modelo', 'obraA1', { paquete: p }).ok); A.ok(S.estudio('modelo_publicar', 'obraA1').ok);
});
after(async () => { await nav.close(); srv.close(); });
async function abrir(op, ini, dir) { const p = await (await nav.newContext({ locale: 'es-AR', ...op })).newPage(); p.on('pageerror', e => errores.push(e.message)); p.on('dialog', d => { p.ultimo = d.message(); d.accept(); }); await p.addInitScript(ini[0], ini[1]); await p.goto(U + dir); await p.waitForFunction(() => document.querySelector('#lienzo canvas') && document.querySelector('#segMsg').hidden); return p; }
const cliente = () => abrir(devices['Pixel 7'], [([u, c]) => sessionStorage.setItem('seg_prop', JSON.stringify({ api: u + '/exec', clave: c, obra: 'obraA1', volver: '' })), [U, CLAVE.ana]], '/seguimiento.html?obra=obraA1');
const estudio = () => abrir({ viewport: { width: 1280, height: 860 } }, [([u, e]) => { localStorage.setItem('oc_equipo', JSON.stringify({ clave: e })); localStorage.setItem('obracontrol-sync', JSON.stringify({ apiUrl: u + '/exec' })); }, [U, EQUIPO]], '/seguimiento.html?proj=obraA1');
test('un certificado nuevo mueve la barra y crea su semana sola', async () => {
  let p = await cliente(); A.match(await p.locator('#avz').innerText(), /20\s*%/); A.equal(await p.locator('#tira button', { hasText: 'Sem.' }).count(), 1); await p.close();
  certs([ce(1, '2026-12-02', .4, 0), ce(2, '2026-12-16', 1, .2)]); p = await cliente();
  A.match(await p.locator('#avz').innerText(), /60\s*%[\s\S]*\+40,0 % esta semana/); A.match(await p.locator('#tira [aria-current=true]').innerText(), /Sem\. 3/); A.match(await p.locator('#informe').innerText(), /Paredes: terminado/);
  A.ok(!/CRUCE-INTERNO|7777/.test(await p.content())); A.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.close();
});
test('estudio: ve los cruces, el contador avisa si faltan fotos y lo publicado cae en su semana', async () => {
  const e = await estudio(); await e.locator('.cz summary').click(); await e.getByText('CRUCE-INTERNO').first().waitFor();
  await e.locator('#segReg').selectOption('visitas:visA'); await e.locator('.cuenta.mal').waitFor(); const n = +(/semana (\d+)/.exec(await e.locator('.cuenta b').innerText())[1]);
  await e.locator('#segPie').selectOption('losa'); await e.locator('[data-est]').selectOption('terminado'); await e.locator('[data-a=publicar]').click(); await e.getByText('Avance publicado').waitFor(); A.match(e.ultimo, /el mínimo es 10/);
  A.match(await e.locator('#tira [aria-current=true]').innerText(), new RegExp('Sem\\. ' + n)); A.ok(!/borrador/.test(await e.locator('#tira').innerText())); await e.close();
  const p = await cliente(); await p.locator('#tira button', { hasText: 'Sem. ' + n }).click(); A.match(await p.locator('#informe').innerText(), /Losa · terminado/); await p.close();
});
test('recorrido 360: hoy y así queda desde el mismo lugar; tres secciones, sin guía ni lista de estimados', async () => {
  const p = await cliente(); A.deepEqual((await p.locator('.tabs button').allInnerTexts()).map(t => t.replace(/ \(.*/, '')), ['3D', 'Fotos', 'Plano']); A.ok(!/Guía|estimado/.test(await p.locator('body').innerText()));
  await p.click('#bRec'); await p.locator('#cortina').waitFor(); A.equal(await p.locator('#rec [data-m=cmp]').getAttribute('aria-pressed'), 'true'); A.ok(await p.locator('#recSel option').count() >= 1); A.ok(await p.locator('#recWeb').isHidden());
  await p.click('#rec [data-m=fin]'); A.ok(await p.locator('#cortina').isHidden()); await p.click('#recGr'); A.ok(await p.evaluate(() => document.querySelector('#p3d').getBoundingClientRect().height >= innerHeight - 1 && document.documentElement.scrollWidth <= innerWidth)); await p.click('#recGr');
  await p.click('#bReset'); A.ok(await p.locator('#rec').isHidden()); await p.close();
});
test('sin errores de página', () => A.deepEqual(errores, []));
