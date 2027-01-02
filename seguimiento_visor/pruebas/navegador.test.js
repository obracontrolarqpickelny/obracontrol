// Recorrido real en Chromium. NODE_PATH=<carpeta global de npm> node --test navegador.test.js   (CAPTURAS=<carpeta> para guardar imágenes)
const { test, before, after } = require('node:test'), A = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { chromium, devices } = require('playwright'), { crear, servir, casa, SECRETO, EQUIPO, CLAVE } = require('./simulador');
let nav, S, srv, U; const errores = [];
const foto = (p, n) => process.env.CAPTURAS ? p.screenshot({ path: path.join(process.env.CAPTURAS, n + '.png') }) : null;
before(async () => { S = crear(); srv = await servir(S); U = 'http://127.0.0.1:' + srv.address().port; nav = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] }); });
after(async () => { await nav.close(); srv.close(); });
async function pagina(op) { const c = await nav.newContext({ locale: 'es-AR', ...op }), p = await c.newPage(); p.on('pageerror', e => errores.push(p.url().split('/').pop().slice(0, 40) + ': ' + e.message)); p.on('dialog', d => { p.ultimo = d.message(); d.accept(); }); return p; }
async function estudio() {
  const p = await pagina({ viewport: { width: 1280, height: 860 } }), D = S.leer();
  await p.addInitScript(([d, u, sec, eq]) => { if (localStorage.getItem('oc_equipo')) return; localStorage.setItem('oc_acceso', JSON.stringify({ email: 'federicopickelny@gmail.com' })); localStorage.setItem('obracontrol-v4', JSON.stringify(d)); localStorage.setItem('obracontrol-sync', JSON.stringify({ apiUrl: u, apiSecret: sec, archTel: '1' })); localStorage.setItem('oc_equipo', JSON.stringify({ id: 'eq1', clave: eq, nombre: 'Prueba', altaMs: 1 })); }, [D, U + '/exec', SECRETO, EQUIPO]);
  return p;
}
const link = (col, obra, clave) => `${U}/form.html?token=${col}&obra=${obra}&obraName=Obra&colName=Prueba&api=${encodeURIComponent(U + '/exec')}&sec=${SECRETO}` + (clave ? '#sg=' + clave : '');
async function propietario(col, obra, clave, movil) {
  const p = await pagina(movil ? devices['Pixel 7'] : { viewport: { width: 1280, height: 860 } });
  await p.goto(link(col, obra, clave)); return p;
}
const abrir = p => p.locator('#tab-seg').click();
const listo = p => p.waitForFunction(() => document.querySelector('#lienzo canvas') && document.querySelector('#segMsg').hidden);

test('estudio y propietarios, de punta a punta', { timeout: 110000 }, async t => {
  const e = await estudio();
  await t.test('obra sin modelo publicado (celular)', async () => {
    const p = await propietario('colAna', 'obraA1', CLAVE.ana, true); await abrir(p); await p.getByText('Seguimiento 3D todavía no publicado').waitFor(); await foto(p, '1_sin_publicar'); await p.context().close();
  });
  await t.test('desde la visita se abre el visor de esa obra, en la misma ventana', async () => {
    await e.goto(U + '/index.html?proj=obraA1'); await e.getByRole('button', { name: 'Seguimiento', exact: true }).waitFor(); await foto(e, '2_panel');
    await e.evaluate(() => { S.mod = 'visitas'; S.visitaDetail = 'visA'; render(); }); await e.getByRole('button', { name: 'Seguimiento 3D' }).click();
    await e.waitForURL(/seguimiento\.html\?proj=obraA1&reg=visitas/); A.equal(e.context().pages().length, 1);
  });
  await t.test('cargar y publicar el modelo de cada obra', async () => {
    for (const [pid, n] of [['obraB2', 'CASA SUR'], ['obraA1', 'CASA NORTE']]) {
      const a = path.join(os.tmpdir(), 'seg_' + pid + '.json'); fs.writeFileSync(a, JSON.stringify(casa(n, 12)));
      await e.goto(U + '/seguimiento.html?proj=' + pid + (pid === 'obraA1' ? '&reg=visitas:visA' : '')); await e.locator('#segArch').setInputFiles(a);
      await listo(e); await e.getByRole('button', { name: 'Publicar modelo' }).click(); await e.getByText('publicado', { exact: true }).waitFor(); await listo(e); fs.unlinkSync(a);
    }
  });
  await t.test('borrador: vincular tocando el modelo; el propietario no lo ve', async () => {
    await e.getByText('Dónde fue').waitFor(); await e.locator('#lienzo canvas').click({ position: { x: 300, y: 260 } }); A.ok(await e.locator('#seg .vin').count() >= 1, 'el toque no vinculó nada');
    await e.locator('#segSec').selectOption('Cocina'); await e.locator('[data-campo=description]').check(); await e.locator('[data-foto]').first().check();
    await e.getByRole('button', { name: 'Guardar borrador' }).click(); await e.getByText('Borrador guardado').waitFor(); await foto(e, '3_estudio_borrador');
    const p = await propietario('colAna', 'obraA1', CLAVE.ana); await abrir(p); await listo(p); await p.getByText('Todavía no hay avances publicados').first().waitFor(); A.ok(!(await p.content()).includes('Muros de la cocina')); await p.context().close();
  });
  await t.test('Fotos WhatsApp: se eligen por día, avisa las repetidas y llegan al propietario', async () => {
    const caja = e.locator('#segWa'); await caja.getByText('día de este registro').waitFor({ state: 'attached' }); await e.waitForFunction(() => document.querySelectorAll('#segWa [data-wa]').length === 2);
    A.equal(await caja.getByText('Repetida: ya está en este registro').count(), 1); A.ok((await caja.locator('.fo').first().innerText()).includes('Repetida')); await caja.getByText('Hay 1 video').waitFor();
    await caja.locator('[data-wa]').nth(1).check(); await caja.locator('#segWaDia').selectOption('2026-12-14'); await caja.getByText('Elegidas de otros días').waitFor(); await e.waitForFunction(() => document.querySelectorAll('#segWa [data-wa]').length === 2);
    await caja.locator('[data-wa]').first().check(); await e.getByRole('button', { name: 'Guardar borrador' }).click(); await e.getByText('Borrador guardado').waitFor();
    A.deepEqual(S.estudio('ver', 'obraA1').registros.find(r => r.id === 'visA').vinculo.wa.map(x => x.id), [S.f.w2.id, S.f.w3.id]);
    await e.click('#tfotos'); await e.waitForFunction(() => document.querySelectorAll('#pfotos img[data-fid]').length === 3 && [...document.querySelectorAll('#pfotos img[data-fid]')].every(i => i.src.startsWith('blob:')));
    await caja.scrollIntoViewIfNeeded(); await foto(e, '9_fotos_whatsapp');
  });
  await t.test('publicar dos veces no duplica', async () => {
    await e.getByRole('button', { name: 'Publicar avance' }).click(); await e.getByRole('button', { name: 'Volver a publicar' }).waitFor(); await e.getByText('Avance publicado', { exact: true }).waitFor();
    await e.getByRole('button', { name: 'Volver a publicar' }).click(); await e.waitForTimeout(600);
    A.equal(S.prop(CLAVE.ana, 'ver').avances.length, 1); A.equal(S.leer().visitas.length, 3);
  });
  for (const movil of [false, true]) await t.test('propietario: un clic y ve el último avance' + (movil ? ' (celular)' : ''), async () => {
    const p = await propietario('colAna', 'obraA1', CLAVE.ana, movil); A.ok(!p.url().includes('sg=')); await abrir(p); await listo(p); await p.getByRole('heading', { name: 'Muros de la cocina' }).waitFor(); await p.getByText('Última actualización').waitFor();
    await p.click('#tfotos'); await p.waitForFunction(() => [...document.querySelectorAll('#pfotos img[data-fid]')].every(i => i.src.startsWith('blob:') && i.naturalWidth > 10)); A.equal(await p.locator('#pfotos img[data-fid]').count(), 3); A.ok(await p.getByText('Foto del 14/12/2026').count() >= 1);
    A.ok(!p.url().includes(CLAVE.ana)); A.equal(await p.locator('#seg').count(), 0);
    const x = await p.content(); for (const m of ['OBSERVACION-PRIVADA', 'FOTO-NO-ELEGIDA', 'drive.google', '777123']) A.ok(!x.includes(m), m);
    A.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'se desborda a lo ancho'); await foto(p, movil ? '5_propietario_celular' : '4_propietario');
    await p.getByRole('button', { name: /Volver a Mi obra/ }).click(); await p.waitForURL(/form\.html\?token=colAna/); await p.locator('#tab-seg').waitFor(); await p.locator('#tab-obra').waitFor(); if (movil) await foto(p, '6_pestana');
    if (movil) { await p.goto(U + '/seguimiento.html?obra=obraB2'); await p.getByText('Este acceso no está habilitado').waitFor(); }
    await p.context().close();
  });
  await t.test('el otro propietario ve solo la suya; sin clave no entra', async () => {
    const p = await propietario('colBeto', 'obraB2', CLAVE.beto); await abrir(p); await listo(p); await p.getByText('CASA SUR').first().waitFor(); A.ok(!(await p.content()).includes('CASA NORTE')); await p.context().close();
    const q = await pagina({}); await q.goto(U + '/seguimiento.html?proj=obraA1'); await q.getByText('Este equipo no está vinculado').waitFor(); await q.goto(U + '/seguimiento.html?obra=obraA1'); await q.getByText('Entrá desde tu link').waitFor(); await q.context().close();
  });
  await t.test('volver a la misma obra aunque cambie de nombre', async () => {
    S.guardar(d => { d.projects[0].name = 'NOMBRE NUEVO'; d.projects[0].updatedAt = new Date().toISOString(); });
    await e.getByRole('button', { name: /Volver a Obra Control/ }).click(); await e.waitForURL(/index\.html/); await e.waitForFunction(() => typeof S !== 'undefined' && S.proj === 'obraA1');
    A.equal(await e.evaluate(() => S.mod + ':' + S.visitaDetail), 'visitas:visA'); await e.waitForFunction(() => D.projects.find(p => p.id === 'obraA1').name === 'NOMBRE NUEVO', null, { timeout: 45000 });
    await e.evaluate(() => _segAbrir('obraA1')); await e.waitForURL(/seguimiento/); await listo(e); await e.getByRole('button', { name: /Volver a Obra Control/ }).click(); await e.waitForFunction(() => typeof S !== 'undefined' && S.proj === 'obraA1');
  });
  await t.test('informes con claves propias: enviar, recibir, anular el link viejo', async () => {
    const viejo = await propietario('colCapataz', 'obraA1', null, true); await viejo.waitForFunction(() => typeof _postServidor === 'function'); A.equal(await viejo.locator('#linkAnulado').count(), 0); A.ok(!await viejo.locator('#tab-seg').isVisible());
    A.ok((await viejo.evaluate(() => _postServidor({ id: 'nav1', token: TOKEN, obraId: OBRA_ID, obraName: 'Obra', ayudante: 'Capataz', mensajeGeneral: 'MENSAJE-DEL-CAPATAZ', fecha: new Date().toISOString() }))).ok);
    await e.evaluate(() => revisarServidor(true)); await e.waitForFunction(() => JSON.stringify(D.formulariosPendientes).includes('MENSAJE-DEL-CAPATAZ')); A.ok(!S.informes('list').informes.some(i => i.id === 'nav1'));
    A.equal(await e.evaluate(() => _publicarBandejaColab('colCapataz', 'obraA1')), true);
    await e.evaluate(async () => { anularLinksColab('colCapataz'); await saveToDrive(); }); await viejo.reload(); await viejo.locator('#linkAnulado').waitFor(); await foto(viejo, '7_link_anulado'); await viejo.context().close();
    const h = await e.evaluate(() => _segEnLink(D.colaboradores.find(c => c.id === 'colCapataz'))), q = await pagina(devices['Pixel 7']); await q.goto(link('colCapataz', 'obraA1') + h);
    A.ok(!q.url().includes('cl=')); const r = q.waitForResponse(x => x.url().includes('action=bandeja')); await q.reload(); A.ok((await (await r).json()).ok); A.equal(await q.locator('#linkAnulado').count(), 0); A.ok(!await q.locator('#tab-seg').isVisible()); await q.context().close();
  });
  await t.test('equipo sin vincular: avisa y no recibe nada', async () => {
    const q = await e.context().newPage(); await q.goto(U + '/index.html?proj=obraA1'); await q.waitForFunction(() => typeof S !== 'undefined' && S.proj === 'obraA1');
    await q.evaluate(() => { const v = _eqDatos; window._eqDatos = () => null; S.mod = 'colaboradores'; render(); window.__v = v; }); await q.getByText('Este equipo no está vinculado.').waitFor(); await foto(q, '8_sin_vincular');
    A.equal(await q.evaluate(() => _publicarBandejaColab('colAna', 'obraA1')), false); await q.close();
  });
  await t.test('el link nuevo lleva clave propia y la baja corta el acceso', async () => {
    const h = await e.evaluate(() => _segEnLink(D.colaboradores.find(c => c.id === 'colAna'))); A.equal(h, '#sg=' + CLAVE.ana); A.match(await e.evaluate(() => _segEnLink(D.colaboradores.find(c => c.id === 'colCapataz'))), /^#cl=[0-9a-f]{48}$/);
    const p = await propietario('colAna', 'obraA1', CLAVE.ana, true); await abrir(p); await listo(p);
    await e.evaluate(async () => { revokeColab('colAna'); await saveToDrive(); }); await p.reload(); await p.getByText('Este acceso no está habilitado').waitFor(); await p.context().close();
  });
  A.deepEqual(errores, []);
});
