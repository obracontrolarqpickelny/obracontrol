/* Conexión del visor con Obra Control. Dos formas de entrar:
   - estudio: seguimiento.html?proj=<id>, con el equipo vinculado de Obra Control (misma dirección, mismo navegador)
   - propietario: desde la pestaña de su link, con su clave propia (sessionStorage, nunca en la dirección)
   El id de obra solo ubica: el permiso lo decide siempre el servidor. */
(function () {
  const q = new URLSearchParams(location.search), $ = s => document.querySelector(s);
  const lee = (a, k) => { try { return JSON.parse(a.getItem(k) || "null"); } catch (_) { return null; } };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const sync = lee(localStorage, "obracontrol-sync") || {}, equipo = lee(localStorage, "oc_equipo") || {}, prop = lee(sessionStorage, "seg_prop");
  const pid = q.get("proj") || "", ESTUDIO = !!pid;
  const api = String((ESTUDIO ? sync.apiUrl : prop && prop.api) || "").replace(/\?.*$/, "");
  const VACIA = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
  let V = null, D = null, reg = null, borr = null, sucio = false;
  let W = {dias: null, dia: "", error: "", fuera: 0};   // fotos de «Fotos WhatsApp» de la obra
  const waDia = new Map(), waId = new Map();        // día → fotos; fid → id en Drive (solo estudio)

  async function pedir(accion, datos) {
    const cuerpo = ESTUDIO ? {accion: "sync_seg_" + accion, eq: equipo.clave, pid} : {accion: "seg_" + accion, clave: prop.clave, obra: q.get("obra") || prop.obra};
    const c = new AbortController(), t = setTimeout(() => c.abort(), 90000);
    try {
      const r = await fetch(api, {method: "POST", headers: {"Content-Type": "text/plain;charset=utf-8"}, body: JSON.stringify({...cuerpo, ...datos}), signal: c.signal});
      return await r.json();
    } finally { clearTimeout(t); }
  }

  // ---- mensajes a pantalla completa
  const caja = document.createElement("div"); caja.id = "segMsg"; document.body.appendChild(caja);
  function mensaje(t, p, reintentar) {
    caja.hidden = false;
    caja.innerHTML = `<div><h1>${esc(t)}</h1>${p ? `<p>${esc(p)}</p>` : ""}<div class="acc" style="justify-content:center">${reintentar ? '<button class="btn pri" id="segRe">Probar de nuevo</button>' : ""}<button class="btn" id="segVol">${ESTUDIO ? "Volver a Obra Control" : "Volver a Mi obra"}</button></div></div>`;
    $("#segVol").onclick = SEG.volver; if (reintentar) $("#segRe").onclick = () => location.reload();
  }

  const clave = v => v.t + ":" + v.id;
  const tiene = (p, k) => (p.vin || []).some(v => clave(v) === k);
  const antes = (o, k, c) => o.partes.slice(0, k).some(p => tiene(p, c));
  const SEG = window.SEG = {
    textoVolver: ESTUDIO ? "← Obra Control" : "← Mi obra",
    volver() {
      if (sucio && !confirm("Hay cambios sin guardar en el borrador. ¿Salir igual?")) return;
      sucio = false;
      if (ESTUDIO) location.href = "index.html?proj=" + encodeURIComponent(pid);
      else location.href = "form.html" + ((prop && prop.volver) || "?app=1") + "#miobra";
    },
    estado(P, e, O, k) {
      const c = "elemento:" + e.id;
      return tiene(P, c) ? "actual" : antes(O, k, c) ? "hecho" : e.tipo === "terreno" ? "fin" : "pendiente";
    },
    linea(o, k) {
      const p = o.partes[k], n = (p.vin || []).length;
      if (p.tipo === "terminada") return o.partes.length > 1 ? "Así va a quedar la casa." : "Así va a quedar la casa. Todavía no hay avances publicados.";
      return (p.borrador ? "BORRADOR, no lo ve el propietario. " : "") + (n === 1 ? "1 lugar del modelo" : n + " lugares del modelo") + " en este avance.";
    },
    sectores(R3, P, O, k) {
      if (R3.sec) { R3.sec.traverse(x => { if (x.geometry) x.geometry.dispose(); }); R3.esc.remove(R3.sec); }
      R3.sec = new THREE.Group(); R3.esc.add(R3.sec);
      if (!P.seg) return;
      for (const a of O.modelo.ambientes) {
        const c = "sector:" + a.nombre, hoy = tiene(P, c); if (!hoy && !antes(O, k, c)) continue;
        const g = new THREE.ShapeGeometry(new THREE.Shape(a.pl.map(p => new THREE.Vector2(p[0], p[1]))));
        g.rotateX(-Math.PI / 2); g.translate(0, O.modelo.piso + .06, 0);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({color: hoy ? 0xe2741c : 0x9aa0a6, transparent: true, opacity: .6, side: THREE.DoubleSide, depthTest: false}));
        m.renderOrder = 5; R3.sec.add(m);
      }
    },
    tocar(ev, R3) {
      if (!ESTUDIO || !borr) return false;
      if (Math.hypot(ev.clientX - baja[0], ev.clientY - baja[1]) > 6) return true;   // estaba girando el modelo
      const r = R3.ren.domElement.getBoundingClientRect(), rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, 1 - (ev.clientY - r.top) / r.height * 2), R3.cam);
      const h = rc.intersectObjects(R3.objetos.filter(m => m.visible && m.userData.tipo !== "terreno"), false).find(x => x.point.y <= R3.corte.constant);
      if (h) alternar("elemento", h.object.userData.id);
      return true;
    }
  };
  let baja = [0, 0]; document.addEventListener("pointerdown", e => { baja = [e.clientX, e.clientY]; }, true);

  // ---- datos → obra del visor
  function nombreDe(v, m) { if (v.t === "sector") return v.id; const e = m.elementos.find(x => x.id === v.id); return e ? e.nombre || e.tipo : "Ya no está en el modelo"; }
  function puntoDe(v, m) {
    if (v.t === "sector") { const a = m.ambientes.find(x => x.nombre === v.id); return a ? [a.c[0], a.c[1], m.piso + 1] : null; }
    const e = m.elementos.find(x => x.id === v.id); if (!e) return null;
    return [e.e.reduce((s, p) => s + p[0], 0) / e.e.length, e.e.reduce((s, p) => s + p[1], 0) / e.e.length, (e.z0 + e.z1) / 2];
  }
  function parte(a, m, n) {
    return {n, seg: true, id: a.id, borrador: a.borrador, fecha: a.fecha, titulo: a.titulo || "Avance de obra", resumen: a.texto || "", vin: a.vinculos,
      hizo: a.vinculos.map(v => ({t: nombreDe(v, m) + (v.estado === "terminado" ? " · terminado" : " · en curso"), p: puntoDe(v, m)})),
      fotos: (a.fotos || []).map(f => ({fid: f.fid, src: fotos.get(f.fid) || VACIA, titulo: f.titulo || "Foto de obra"}))};
  }
  function partes(paq, av) {
    const t = paq.terminada || {};
    return [{n: 0, tipo: "terminada", fecha: "", titulo: "Así va a quedar la casa", resumen: t.resumen || "", hizo: t.hizo || []}].concat(av.map((a, i) => parte(a, paq.modelo, i + 1)));
  }
  function arrancar(paq, av) {
    paq.modelo.ambientes = paq.modelo.ambientes || []; paq.modelo.aberturas = paq.modelo.aberturas || []; paq.modelo.futuro_poly = paq.modelo.futuro_poly || [];
    const o = {id: "obra", nombre: paq.nombre || (D.obra && D.obra.nombre) || "Tu obra", rol: paq.rol || "", inicio: paq.inicio || "", estado: paq.estado || "", etapas: paq.etapas,
      glosario: paq.glosario || {}, guia: Object.assign({tapado: [], reglas: []}, paq.guia), estimado: paq.estimado || [], modelo: paq.modelo, partes: partes(paq, av)};
    history.replaceState(null, "", location.pathname + location.search + "#obra-parte-" + (o.partes.length - 1));
    V = window.SEG_VISOR({estudio: {nombre: "FEDERICO PICKELNY ARQUITECTO"}, cliente: true, obras: [o]});
    if (!paq.modelo.futuro_poly.length) { $("#bFut").hidden = true; document.body.classList.add("sinfut"); }
    $("#volver").setAttribute("aria-label", ESTUDIO ? "Volver a Obra Control" : "Volver a Mi obra");
    const ti = document.createElement("div"); ti.className = "titulos"; $("#cabObra").before(ti); ti.append($("#cabObra"));
    document.title = o.nombre + " · Seguimiento de obra";
    window.addEventListener("hashchange", traerFotos); traerFotos();
  }
  function cabecera(iso) {
    const s = document.createElement("span"); s.id = "segFecha";
    s.textContent = iso ? "Última actualización: " + new Date(iso).toLocaleDateString("es-AR", {day: "numeric", month: "short", year: "numeric", timeZone: "America/Argentina/Buenos_Aires"}) : "Sin publicar";
    $("#cabObra").after(s);
  }

  // ---- fotos: se piden de a una al servidor, que controla el permiso en cada una
  const fotos = new Map(), enCurso = new Set();
  async function traerFoto(fid, datos) {
    if (fotos.has(fid) || enCurso.has(fid)) return; enCurso.add(fid);
    try {
      const j = await pedir("foto", Object.assign({foto: fid}, datos)); if (!j.ok) return;
      const b = Uint8Array.from(atob(j.b64), c => c.charCodeAt(0));
      fotos.set(fid, URL.createObjectURL(new Blob([b], {type: j.mime}))); ponerFotos();
    } catch (_) {} finally { enCurso.delete(fid); }
  }
  function ponerFotos() {
    document.querySelectorAll("img[data-fid]").forEach(i => { const u = fotos.get(i.dataset.fid); if (u && i.src !== u) i.src = u; });
    if (V) V.OBRAS[0].partes.forEach(p => (p.fotos || []).forEach(f => { if (fotos.has(f.fid)) f.src = fotos.get(f.fid); }));
  }
  async function traerFotos() {
    const p = V && V.parte(); if (!p) return;
    const l = (p.fotos || []).map(f => f.fid).filter(Boolean);
    await Promise.all([0, 1, 2].map(async k => { for (let i = k; i < l.length; i += 3) await traerFoto(l[i], waId.has(l[i]) ? {wa: waId.get(l[i])} : reg ? {tbl: reg.tbl, id: reg.id} : {}); }));
  }

  // ---- fotos de WhatsApp: se eligen de la carpeta de la obra, no se copian
  const huellas = new Map();   // fid → huella de la imagen reducida (misma foto aunque cambien los bytes)
  async function huella(fid, src) {
    if (huellas.has(fid) || !src || src === VACIA) return;
    try {
      const i = new Image(); i.src = src; await i.decode();
      const c = document.createElement("canvas"); c.width = 17; c.height = 16;
      const x = c.getContext("2d", {willReadFrequently: true}); x.imageSmoothingQuality = "high"; x.drawImage(i, 0, 0, 17, 16);
      const d = x.getImageData(0, 0, 17, 16).data, g = k => d[k * 4] * .3 + d[k * 4 + 1] * .59 + d[k * 4 + 2] * .11;
      const h = []; for (let f = 0; f < 16; f++) for (let k = 0; k < 16; k++) h.push(g(f * 17 + k) > g(f * 17 + k + 1) ? 1 : 0);
      huellas.set(fid, h);
    } catch (_) {}
  }
  const TOPE_IGUAL = 78;   // de 256. Medido con 10 fotos reales: la misma recomprimida, hasta 56; distintas, desde 104
  function iguales(a, b) { const x = huellas.get(a), y = huellas.get(b); if (!x || !y) return false; let n = 0; for (let i = 0; i < 256; i++) n += x[i] !== y[i]; return n <= TOPE_IGUAL; }
  function avisoFoto(f) {
    if (reg.fotos.some(x => x.fid && iguales(x.fid, f.fid))) return "Repetida: ya está en este registro";
    if ((D.vista.avances || []).some(a => a.id !== reg.pubId && a.fotos.some(x => x.fid === f.fid))) return "Ya publicada en otro avance";
    return "";
  }
  async function waAbrir(dia) {
    if (dia) W.dia = dia;
    try {
      if (!W.dias) {
        const j = await pedir("wa", {}); if (!j.ok) throw new Error(j.error);
        W.dias = j.dias; W.fuera = j.fuera; W.error = "";
      }
      if (reg && !W.dia && W.dias.length) {   // el día del registro o, si no hubo fotos, el más cercano
        const t = Date.parse(reg.fecha) || Date.now();
        W.dia = W.dias.slice().sort((a, b) => Math.abs(Date.parse(a.dia) - t) - Math.abs(Date.parse(b.dia) - t))[0].dia;
      }
      const pide = W.dia;
      if (pide && !waDia.has(pide)) {
        pintarPanel();
        const j = await pedir("wa", {dia: pide}); if (!j.ok) throw new Error(j.error);
        waDia.set(pide, j.fotos); j.fotos.forEach(f => waId.set(f.fid, f.id));
        await Promise.all(j.fotos.map(async f => { if (!f.mini) await traerFoto(f.fid, {wa: f.id}); await huella(f.fid, f.mini || fotos.get(f.fid)); }));
      }
      W.error = "";
    } catch (e) { W.error = (e && e.message) || "No se pudieron traer las fotos."; }
    if (reg) { await Promise.all(reg.fotos.filter(f => f.fid).map(f => huella(f.fid, fotos.get(f.fid)))); pintarPanel(); ponerFotos(); }
  }
  // una foto para elegir: la marca va sobre la imagen; abajo, solo lo que haga falta decir
  function tarjeta(f, dato, marcada, pie) {
    return `<label class="fo"><img ${f.mini ? `src="${f.mini}"` : `data-fid="${esc(f.fid)}" src="${fotos.get(f.fid) || VACIA}"`} alt=""><input type="checkbox" ${dato}="${esc(f.fid)}" aria-label="Mostrar esta foto al propietario" ${marcada ? "checked" : ""}>${pie ? `<span>${esc(pie)}</span>` : ""}</label>`;
  }
  function waCaja() {
    const l = waDia.get(W.dia), otras = borr.wa.filter(f => f.dia !== W.dia);
    const una = f => tarjeta(f, "data-wa", borr.wa.some(x => x.fid === f.fid), [f.dia === W.dia ? "" : fecha(f.dia), avisoFoto(f)].filter(Boolean).join(" · "));
    return `<div id="segWa"><label class="sub" for="segWaDia">De Fotos WhatsApp, por día</label>
      ${W.error ? `<div class="aten">${esc(W.error)}<button class="btn" data-a="wa">Probar de nuevo</button></div>`
      : !W.dias ? '<span class="vac">Buscando fotos…</span>'
      : !W.dias.length ? '<span class="vac">Esta obra no tiene fotos en Fotos WhatsApp.</span>'
      : `<select class="btn" id="segWaDia">${W.dias.map(d => `<option value="${d.dia}" ${d.dia === W.dia ? "selected" : ""}>${fecha(d.dia)} · ${d.n} ${d.n === 1 ? "foto" : "fotos"}${d.dia === reg.fecha ? " · día de este registro" : ""}</option>`).join("")}</select>
      ${l ? `<div class="vf">${l.map(una).join("")}</div>` : '<span class="vac">Trayendo las fotos del día…</span>'}`}
      ${otras.length ? `<span class="sub">Elegidas de otros días</span><div class="vf">${otras.map(f => una((waDia.get(f.dia) || []).find(x => x.fid === f.fid) || f)).join("")}</div>` : ""}
      ${W.fuera ? `<span class="sub">${W.fuera === 1 ? "Hay 1 video o archivo que el visor no muestra." : "Hay " + W.fuera + " videos o archivos que el visor no muestra."}</span>` : ""}</div>`;
  }

  // ---- panel del estudio: vincular un registro existente con el modelo y publicarlo
  const panel = document.createElement("div"); panel.id = "seg";
  const previa = document.createElement("div"); previa.className = "previa"; previa.textContent = "Vista previa: así lo va a ver el propietario"; previa.hidden = true;
  const kreg = r => r.tbl + ":" + r.id;
  const fecha = f => f ? f.split("-").reverse().join("/") : "sin fecha";
  function pintarPanel() {
    const m = D.modelo, paq = D.paquete;
    const est = r => r.publicado ? (r.cambio ? " · publicado, con cambios sin publicar" : " · publicado") : r.vinculo ? " · borrador" : "";
    let h = `<div class="fila"><h4>Modelo 3D</h4><span class="chip ${m.publicado ? "si" : ""}">${m.publicado ? "publicado" : "sin publicar"}</span>${m.borrador ? `<span class="sub">${m.publicado ? "Hay una versión nueva sin publicar" : "El propietario todavía no lo ve"}</span>` : ""}<span class="esp"></span>
      ${m.publicado ? '<button class="btn sua" data-a="ocultar">Ocultar modelo</button>' : ""}<button class="btn ${paq ? "sua" : "pri"}" data-a="cargar">${paq ? "Cargar otra versión" : "Cargar modelo"}</button>${m.borrador ? '<button class="btn pri" data-a="pubmod">Publicar modelo</button>' : ""}<input type="file" id="segArch" accept=".json,application/json" hidden></div>`;
    if (paq) {
      h += `<div class="campo"><label for="segReg">Avance</label><select class="btn" id="segReg"><option value="">Elegí una visita o nota ya cargada…</option>${D.registros.map(r => `<option value="${esc(kreg(r))}" ${reg && kreg(r) === kreg(reg) ? "selected" : ""}>${r.tbl === "visitas" ? "Visita" : "Nota"} · ${fecha(r.fecha)} · ${esc((r.titulo || (r.campos[0] && r.campos[0].t) || "Sin título").slice(0, 70))}${est(r)}</option>`).join("")}</select></div>`;
      if (D.huerfanos.length) h += `<div class="aten">Publicados cuyo registro ya no está en Obra Control: ${D.huerfanos.map(x => `${esc(x.titulo)} <button class="btn" data-a="huerfano" data-k="${esc(x.clave)}">Dejar de publicar</button>`).join(" ")}</div>`;
      if (reg) h += detalle();
    }
    previa.hidden = !reg;
    const lis = panel.querySelector("#segWa .vf"), alto = lis ? lis.scrollTop : 0;
    panel.innerHTML = h;
    if (alto && panel.querySelector("#segWa .vf")) panel.querySelector("#segWa .vf").scrollTop = alto;
  }
  function detalle() {
    const m = D.paquete.modelo, libres = m.ambientes.filter(a => !borr.vinculos.some(v => clave(v) === "sector:" + a.nombre));
    return `<div class="detalle"><div class="caja"><h4>Dónde fue</h4><span class="sub">Tocá el elemento en el 3D para sumarlo o sacarlo, o elegí un sector.</span>
      ${borr.vinculos.map((v, i) => `<div class="vin"><b>${esc(nombreDe(v, m))}</b><select class="btn" data-est="${i}" aria-label="Estado de ${esc(nombreDe(v, m))}"><option value="curso" ${v.estado !== "terminado" ? "selected" : ""}>En curso</option><option value="terminado" ${v.estado === "terminado" ? "selected" : ""}>Terminado</option></select><button class="btn sua" data-a="quitar" data-i="${i}" aria-label="Quitar ${esc(nombreDe(v, m))}" title="Quitar">×</button></div>`).join("")}
      <select class="btn" id="segSec" aria-label="Sumar un sector"><option value="">Sumar un sector…</option>${libres.map(a => `<option>${esc(a.nombre)}</option>`).join("")}</select></div>
     <div class="caja"><h4>Qué ve el propietario</h4><span class="sub">El título «${esc(reg.titulo || "Avance de obra")}» y la fecha ${fecha(reg.fecha)} van siempre. El resto, solo si lo marcás.</span>
      ${reg.campos.map(c => `<label class="op"><input type="checkbox" data-campo="${esc(c.c)}" ${borr.campos.includes(c.c) ? "checked" : ""}><span>${esc(c.n)}<span class="txt">${esc(c.t)}</span></span></label>`).join("")}</div>
     <div class="caja"><h4>Fotos</h4>${reg.fotos.length ? `<span class="sub">De ${reg.tbl === "visitas" ? "esta visita" : "esta nota"}</span><div class="vf">${reg.fotos.map(f => f.fid ? tarjeta(f, "data-foto", borr.fotos.includes(f.fid), f.titulo) : '<span class="sub">Foto todavía sin subir a Drive</span>').join("")}</div>` : ""}${waCaja()}</div></div>
     <div class="cierre"><span class="sub">${sucio ? "Cambios sin guardar" : reg.publicado ? "Publicado" : reg.vinculo ? "En borrador" : "Sin guardar"}</span>${reg.publicado ? '<button class="btn sua" data-a="despublicar">Dejar de publicar</button>' : ""}<button class="btn" data-a="guardar">Guardar borrador</button><button class="btn pri" data-a="publicar">${reg.publicado ? "Volver a publicar" : "Publicar avance"}</button></div>`;
  }
  function armarBorrador() {
    const av = D.vista.avances || [], otros = av.filter(a => !reg || a.id !== reg.pubId);
    if (!reg) return av;
    return otros.concat([{borrador: true, fecha: reg.fecha, titulo: reg.titulo, texto: reg.campos.filter(c => borr.campos.includes(c.c)).map(c => c.t).join("\n\n"), vinculos: borr.vinculos, fotos: reg.fotos.filter(f => f.fid && borr.fotos.includes(f.fid)).concat(borr.wa.map(f => ({fid: f.fid, titulo: f.dia !== reg.fecha ? "Foto del " + fecha(f.dia) : ""})))}]);
  }
  function refrescar() {
    pintarPanel();
    if (!V) return;
    V.OBRAS[0].partes = partes(D.paquete, armarBorrador());
    const k = V.OBRAS[0].partes.length - 1;
    history.replaceState(null, "", location.pathname + location.search + "#obra-parte-" + k);
    V.abrirParte("obra", k); traerFotos();
  }
  function elegir(k) {
    if (!reg || kreg(reg) !== k) W.dia = "";
    reg = D.registros.find(r => kreg(r) === k) || null; sucio = false;
    const v = reg && reg.vinculo; borr = reg ? {vinculos: (v ? v.vinculos : []).map(x => ({...x})), campos: v ? v.campos.slice() : [], fotos: v ? v.fotos.slice() : [], wa: ((v && v.wa) || []).map(x => ({...x}))} : null;
    if (reg) borr.wa.forEach(f => waId.set(f.fid, f.id));
    refrescar();
    if (reg) Promise.all(reg.fotos.filter(f => f.fid).map(f => traerFoto(f.fid, {tbl: reg.tbl, id: reg.id}))).then(() => waAbrir());
  }
  function alternar(t, id) {
    const i = borr.vinculos.findIndex(v => v.t === t && v.id === id);
    if (i >= 0) borr.vinculos.splice(i, 1); else borr.vinculos.push({t, id, estado: "curso"});
    sucio = true; refrescar();
  }
  async function hacer(accion, datos, listo) {
    panel.querySelectorAll("button,select,input").forEach(b => b.disabled = true);
    let j; try { j = await pedir(accion, datos); } catch (_) { j = {ok: false, error: "No hubo respuesta del servidor. Probá de nuevo."}; }
    if (!j.ok) { pintarPanel(); ponerFotos(); alert(j.error || "No se pudo."); return false; }
    if (j.perdidas) {
      alert("Fotos que ya no están en Fotos WhatsApp y se sacaron del borrador: " + j.perdidas + ". Revisalo antes de publicar.");
      W.dias = null; waDia.clear(); await recargar(); return false;
    }
    if (listo) { await recargar(); V ? V.aviso(listo) : 0; }
    return true;
  }
  async function recargar() {
    const k = reg && kreg(reg), habia = D && D.paquete && JSON.stringify(D.modelo), j = await pedir("ver", {});
    if (!j.ok) return mensaje("No se pudo abrir el seguimiento", j.error, true);
    D = j; marcarIds(); sucio = false;
    if (habia && habia !== JSON.stringify(D.modelo) || !V && D.paquete) return location.reload();
    $("#segFecha") && $("#segFecha").remove(); cabecera(D.vista.actualizado);
    elegir(k || "");
  }
  // qué avance publicado corresponde a cada registro (el id público es una huella, no el id del registro)
  function marcarIds() { const av = D.vista.avances || []; D.registros.forEach(r => { const a = r.publicado && av.find(x => x.publicado === r.publicado); r.pubId = a ? a.id : ""; }); }

  panel.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "segReg") { if (sucio && !confirm("Hay cambios sin guardar en el borrador. ¿Cambiar igual?")) { t.value = kreg(reg); return; } return elegir(t.value); }
    if (t.id === "segSec" && t.value) return alternar("sector", t.value);
    if (t.id === "segArch" && t.files[0]) return cargar(t.files[0]);
    if (t.id === "segWaDia") return waAbrir(t.value);
    if (t.dataset.est) borr.vinculos[+t.dataset.est].estado = t.value;
    else if (t.dataset.campo) borr.campos = reg.campos.map(c => c.c).filter(c => c === t.dataset.campo ? t.checked : borr.campos.includes(c));
    else if (t.dataset.foto) borr.fotos = reg.fotos.map(f => f.fid).filter(f => f && (f === t.dataset.foto ? t.checked : borr.fotos.includes(f)));
    else if (t.dataset.wa) {
      const f = (waDia.get(W.dia) || []).find(x => x.fid === t.dataset.wa);
      borr.wa = borr.wa.filter(x => x.fid !== t.dataset.wa); if (t.checked && f) borr.wa.push({fid: f.fid, id: f.id, dia: f.dia});
    }
    else return;
    sucio = true; refrescar();
  });
  async function cargar(a) {
    let p; try { p = JSON.parse(await a.text()); } catch (_) { return alert("Ese archivo no se puede leer."); }
    if (await hacer("modelo", {paquete: p})) location.reload();
  }
  panel.addEventListener("click", async e => {
    const b = e.target.closest("[data-a]"); if (!b) return;
    const a = b.dataset.a, r = reg && {tbl: reg.tbl, id: reg.id};
    if (a === "cargar") $("#segArch").click();
    else if (a === "wa") { W.error = ""; pintarPanel(); waAbrir(); }
    else if (a === "quitar") { borr.vinculos.splice(+b.dataset.i, 1); sucio = true; refrescar(); }
    else if (a === "pubmod") { if (confirm("El propietario va a ver este modelo. ¿Publicarlo?") && await hacer("modelo_publicar", {})) location.reload(); }
    else if (a === "ocultar") { if (confirm("El propietario deja de ver el modelo y los avances. ¿Seguir?") && await hacer("modelo_ocultar", {})) location.reload(); }
    else if (a === "guardar") hacer("vinculo", {...r, vinculo: borr}, "Borrador guardado");
    else if (a === "publicar") { if (await hacer("vinculo", {...r, vinculo: borr})) hacer("publicar", r, "Avance publicado"); }
    else if (a === "despublicar") hacer("despublicar", r, "Ya no lo ve el propietario");
    else if (a === "huerfano") hacer("despublicar", {clave: b.dataset.k}, "Ya no lo ve el propietario");
  });
  window.addEventListener("beforeunload", e => { if (sucio) e.preventDefault(); });

  // ---- arranque
  (async function () {
    if (ESTUDIO && !(api && equipo.clave)) return mensaje("Este equipo no está vinculado", "Vinculalo desde Obra Control, en el panel de Drive, y volvé a entrar.");
    if (!ESTUDIO && !(prop && prop.api && prop.clave)) return mensaje("Entrá desde tu link", "Abrí el link que te mandó el estudio y tocá «Seguimiento de obra». Si no te aparece, pedile al estudio el link nuevo.");
    mensaje("Abriendo el seguimiento…"); caja.querySelector(".acc").remove();
    let j; try { j = await pedir("ver", {}); } catch (_) { return mensaje("No se pudo abrir el seguimiento", "Revisá la conexión.", true); }
    if (j.sinAcceso) return mensaje("Este acceso no está habilitado", "Si creés que es un error, escribile al estudio.");
    if (!j.ok) return mensaje("No se pudo abrir el seguimiento", j.error, true);
    D = j;
    if (!ESTUDIO) {
      if (!j.publicado) return mensaje("Seguimiento 3D todavía no publicado", "Cuando el estudio lo publique, lo vas a ver acá.");
      caja.hidden = true; arrancar(j.paquete, j.avances); cabecera(j.actualizado); return;
    }
    marcarIds();
    if (!D.paquete) {
      mensaje("Seguimiento 3D todavía no publicado", "Cargá el modelo de «" + D.obra.nombre + "» para empezar."); caja.firstChild.appendChild(panel); pintarPanel(); return;
    }
    caja.hidden = true; arrancar(D.paquete, D.vista.avances || []); cabecera(D.vista.actualizado);
    const col = document.createElement("div"); col.className = "segder"; $("#informe").before(col); col.append(panel, previa, $("#informe")); pintarPanel();
    const k = q.get("reg"); if (k && D.registros.some(r => kreg(r) === k)) elegir(k);
    else if (k) alert("Ese registro todavía no llegó al servidor. Volvé a Obra Control y esperá a que diga «Sincronizado».");
  })();
})();
