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
  let tapadas = new Set(), preparadas = new Set(), subiendo = "";
  const MIN = 10, MAX = 30;                         // fotos por semana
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
    async cara(fid) { for (let i = 0; i < 120 && !fotos.has(fid); i++) { if (!enCurso.has(fid)) { await traerFoto(fid, {}); if (!fotos.has(fid)) break; } else await new Promise(r => setTimeout(r, 250)); } if (!fotos.has(fid)) throw new Error("sin imagen"); return fotos.get(fid); },   // recorrido en fotos 360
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
    alAbrir() { clearTimeout(SEG.t); SEG.t = setTimeout(traerFotos, V && V.pasando() ? 2600 : 60); },
    sectores(R3, P, O, k) {
      if (R3.sec) { R3.sec.traverse(x => { if (x.geometry) x.geometry.dispose(); }); R3.esc.remove(R3.sec); }
      R3.sec = new THREE.Group(); R3.esc.add(R3.sec);
      if (!P.vin || !P.vin.length) return;
      for (const a of O.modelo.ambientes) {
        const c = "sector:" + a.nombre, hoy = tiene(P, c); if (!hoy && (O.semanas || !antes(O, k, c))) continue;
        const g = new THREE.ShapeGeometry(new THREE.Shape(a.pl.map(p => new THREE.Vector2(p[0], p[1]))));
        g.rotateX(-Math.PI / 2); g.translate(0, O.modelo.piso + .06, 0);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({color: hoy ? 0xe2741c : 0x9aa0a6, transparent: true, opacity: .6, side: THREE.DoubleSide, depthTest: false}));
        m.renderOrder = 5; R3.sec.add(m);
      }
    },
    tocar(ev, R3, inst) {
      if (!ESTUDIO || !borr || inst) return false;
      if (Math.hypot(ev.clientX - baja[0], ev.clientY - baja[1]) > 6) return true;   // estaba girando el modelo
      const r = R3.ren.domElement.getBoundingClientRect(), rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, 1 - (ev.clientY - r.top) / r.height * 2), R3.cam);
      const h = rc.intersectObjects(R3.objetos.filter(m => m.visible && !["terreno", "tierra", "ripio"].includes(m.userData.tipo)), false).find(x => x.point.y <= R3.corte.constant);
      if (h && h.object.userData.sis) V.aviso("Las instalaciones ya salen de su plano"); else if (h) alternar("elemento", h.object.userData.id);
      return true;
    }
  };
  let baja = [0, 0]; document.addEventListener("pointerdown", e => { baja = [e.clientX, e.clientY]; }, true);

  // ---- datos → obra del visor
  function nombreDe(v, m) { if (v.t === "sector") return v.id; const e = m.elementos.find(x => x.id === v.id); return e ? e.nombre || e.tipo : "Ya no está en el modelo"; }
  function puntoDe(v, m) {
    if (v.t === "sector") { const a = m.ambientes.find(x => x.nombre === v.id); return a ? [a.c[0], a.c[1], m.piso + 1] : null; }
    const e = m.elementos.find(x => x.id === v.id); if (!e) return null;
    if (e.b) { const n = e.b.length * 2, t = [0, 0, 0]; e.b.forEach(b => [0, 1, 2].forEach(i => { t[i] += (b[i] + b[i + 3]) / n; })); return t; }
    return [e.e.reduce((s, p) => s + p[0], 0) / e.e.length, e.e.reduce((s, p) => s + p[1], 0) / e.e.length, (e.z0 + e.z1) / 2];
  }
  // varios elementos de la misma pieza se leen como uno solo: «Hormigón de la losa · 4 de 6 partes»
  function grupos(vins, paq) {
    const m = paq.modelo, G = new Map();
    for (const v of vins) {
      const e = v.t === "elemento" && m.elementos.find(x => x.id === v.id), z = e && (paq.piezas || {})[e.pieza], k = z ? "pieza:" + e.pieza : clave(v);
      if (!G.has(k)) G.set(k, {k, n: z ? z.n : nombreDe(v, m), pieza: z ? e.pieza : "", l: []}); G.get(k).l.push(v);
    }
    for (const g of G.values()) {
      if (g.pieza) { const tot = m.elementos.filter(e => e.pieza === g.pieza && !e.final).length; if (g.l.length < tot) g.n += ` · ${g.l.length} de ${tot} partes`; }
      const P = g.l.map(v => puntoDe(v, m)).filter(Boolean); g.p = P.length ? [0, 1, 2].map(i => P.reduce((s, p) => s + p[i], 0) / P.length) : null;
      g.estado = g.l.every(v => v.estado === "terminado") ? "terminado" : "curso";
    }
    return [...G.values()];
  }
  const fotoDe = f => ({...f, src: fotos.get(f.fid) || VACIA, titulo: f.titulo || "Foto de obra"});
  const hizoDe = (vins, paq) => grupos(vins, paq).map(g => ({t: g.n + (g.estado === "terminado" ? " · terminado" : " · en curso"), p: g.p}));
  function parte(a, paq, n) {
    return {n, seg: true, id: a.id, borrador: a.borrador, fecha: a.fecha, titulo: a.titulo || "Avance de obra", resumen: a.texto || "", vin: a.vinculos, hizo: hizoDe(a.vinculos, paq), fotos: (a.fotos || []).map(fotoDe)};
  }

  // ---- obra por semanas: las cargadas + las que se arman solas con cada certificado y con cada visita publicada
  const porSemanas = paq => !!(paq.semanas || paq.avance && paq.avance.semanas.length);
  const diaN = f => { const [y, m, d] = String(f).slice(0, 10).split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
  const isoN = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const lunes = paq => { const a = diaN(paq.inicio); return a - (a + 3) % 7; };
  const semanaDe = (paq, f) => Math.max(1, Math.floor((diaN(f) - lunes(paq)) / 7) + 1);
  function semanas(paq, av) {
    paq.modelo.elementos.forEach(e => { if (!("_d" in e)) e._d = e.desde == null ? null : e.desde; e.desde = e._d; });
    const m = paq.modelo, base = (paq.partes || []).filter(p => p.tipo === "semana").map(p => ({...p, hizo: (p.hizo || []).slice(), fotos: (p.fotos || []).map(fotoDe)}));
    const ult = base.reduce((s, p) => Math.max(s, p.n), 0), A = paq.avance ? paq.avance.semanas : [], R = paq.avance ? paq.avance.rubros : [], nr = r => (paq.rubros || {})[r.n] || {t: r.t, piezas: []};
    const de = new Map(); av.forEach(a => { const s = semanaDe(paq, a.fecha), j = base.find(p => p.de && p.de <= s && s <= p.n), n = j ? j.n : s; if (!de.has(n)) de.set(n, []); de.get(n).push(a); });
    for (const n of [...new Set([...de.keys(), ...A.map(a => a.s).filter(s => s > ult)])].sort((a, b) => a - b)) {
      if (base.some(p => p.n === n)) continue;
      const i = A.findIndex(a => a.s === n), c = A[i], as = i > 0 ? A[i - 1].s : 0;
      const sube = c ? R.map(r => ({r, v: r.v[n] || 0, d: (r.v[n] || 0) - (as ? r.v[as] || 0 : 0)})).filter(x => x.d > 0).sort((a, b) => b.d - a.d) : [];
      const hoy = A.filter(a => a.s <= n).pop(), sigue = hoy ? R.filter(r => r.v[hoy.s] > 0 && r.v[hoy.s] < 100) : [], l0 = lunes(paq) + (n - 1) * 7;
      base.push({n, tipo: "semana", auto: true, fecha: isoN(l0), hasta: isoN(l0 + 6), titulo: sube.length ? "Avanzó: " + nr(sube[0].r).t.toLowerCase() : "Semana de obra",
        resumen: c ? `El certificado ${c.cert} marca ${Math.round(c.pct)} % de avance.` : "", hizo: sube.map(x => ({t: `${nr(x.r).t}: ${x.v === 100 ? "terminado" : x.v + " %"}`})),
        sigue: [], sigue_piezas: sigue.flatMap(r => nr(r).piezas || []), fotos: [], etapas: {}});
    }
    base.sort((a, b) => a.n - b.n);
    for (const p of base) {
      const l = de.get(p.n) || []; if (!l.length) continue;
      if (p.auto) { p.titulo = l[l.length - 1].titulo || p.titulo; p.resumen = l.map(a => a.texto).filter(Boolean).join("\n\n") || p.resumen; }
      p.borrador = l.some(a => a.borrador); p.vin = l.flatMap(a => a.vinculos); p.hizo = hizoDe(p.vin, paq).concat(p.hizo);
      l.flatMap(a => a.fotos || []).forEach(f => { if (!p.fotos.some(x => x.fid === f.fid)) p.fotos.push(fotoDe(f)); });
      if (p.borrador) p.sigue_piezas = [...new Set(m.elementos.filter(e => e._d == null && !e.final && !e.sis).map(e => e.pieza))];   // para poder tocar lo que falta
    }
    // desde qué semana se ve cada elemento: el modelo cargado, y después lo vinculado y los rubros que llegan al 100 %
    const poner = (e, n) => { if (e && e.desde == null && !e.final && !e.sis) e.desde = n; };
    for (const p of base) {
      (p.vin || []).forEach(v => v.t === "elemento" && poner(m.elementos.find(e => e.id === v.id), p.n));
      if (p.n > ult && A.some(a => a.s === p.n)) R.forEach(r => { const q = nr(r), z = (r.v[p.n] === 100 ? q.piezas || [] : []).concat(r.v[p.n] > 0 ? q.implica || [] : []); m.elementos.forEach(e => z.includes(e.pieza) && poner(e, p.n)); });
    }
    const t = (paq.partes || []).find(p => p.tipo === "terminada");
    return base.concat(t || paq.terminada ? [{...(t || {tipo: "terminada", titulo: "Así va a quedar la casa", ...paq.terminada}), n: ult + 1000, fotos: []}] : []);
  }
  function partes(paq, av) {
    if (porSemanas(paq)) return semanas(paq, av);
    const t = paq.terminada || {};
    return [{n: 0, tipo: "terminada", fecha: "", titulo: "Así va a quedar la casa", resumen: (av.length ? "" : "Todavía no hay avances publicados. ") + (t.resumen || ""), hizo: t.hizo || []}].concat(av.map((a, i) => parte(a, paq, i + 1)));
  }
  function arrancar(paq, av) {
    paq.modelo.ambientes = paq.modelo.ambientes || []; paq.modelo.aberturas = paq.modelo.aberturas || []; paq.modelo.futuro_poly = paq.modelo.futuro_poly || [];
    const o = {id: "obra", nombre: paq.nombre || (D.obra && D.obra.nombre) || "Tu obra", rol: paq.rol || "", inicio: paq.inicio || "", estado: paq.estado || "", etapas: paq.etapas,
      glosario: paq.glosario || {}, modelo: paq.modelo, recorrido: paq.recorrido,
      semanas: porSemanas(paq), piezas: paq.piezas, rubros: paq.rubros || {}, avance: porSemanas(paq) && paq.avance || null, cruces: ESTUDIO ? paq.cruces || [] : [], paq, partes: partes(paq, av)};
    history.replaceState(null, "", location.pathname + location.search + "#obra-semana-9999");   // no existe: el visor abre la última
    V = window.SEG_VISOR({estudio: {nombre: "FEDERICO PICKELNY ARQUITECTO"}, cliente: true, obras: [o]});
    history.replaceState(null, "", location.pathname + location.search + "#" + V.hash(o, V.k()));
    if (!paq.modelo.futuro_poly.length) document.body.classList.add("sinfut");
    if (!paq.modelo.elementos.some(e => e.sis)) $("#bInst").hidden = true;
    $("#volver").setAttribute("aria-label", ESTUDIO ? "Volver a Obra Control" : "Volver a Mi obra");
    const ti = document.createElement("div"); ti.className = "titulos"; $("#cabObra").before(ti); ti.append($("#cabObra"));
    document.title = o.nombre + " · Seguimiento de obra";
    SEG.alAbrir();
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
    await Promise.all([0, 1, 2].map(async k => { for (let i = k; i < l.length && V.parte() === p; i += 3) await traerFoto(l[i], waId.has(l[i]) ? {wa: waId.get(l[i])} : reg && reg.fotos.some(f => f.fid === l[i]) ? {tbl: reg.tbl, id: reg.id} : {}); }));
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
    const tap = tapadas.has(f.fid);
    return `<div class="fo"><label><img ${f.mini && !tap ? `src="${f.mini}"` : `data-fid="${esc(f.fid)}" src="${fotos.get(f.fid) || VACIA}"`} alt=""><input type="checkbox" ${dato}="${esc(f.fid)}" aria-label="Mostrar esta foto al propietario" ${marcada ? "checked" : ""}></label>${pie ? `<span>${esc(pie)}</span>` : ""}${marcada ? `<button class="btn sua" data-a="tapar" data-fid2="${esc(f.fid)}">${tap ? "Tapada · cambiar" : "Tapar caras o patentes"}</button>` : ""}</div>`;
  }
  // ---- semana del registro elegido y cuenta de fotos (entre 10 y 30)
  function semanaReg() { return V && porSemanas(V.OBRAS[0].paq) && reg && reg.fecha ? semanaDe(V.OBRAS[0].paq, reg.fecha) : 0; }
  function cuentaFotos() { const n = semanaReg(), p = n ? V.OBRAS[0].partes.find(x => x.n === n) : null; return p ? p.fotos.length : borr ? borr.fotos.length + borr.wa.length : 0; }
  function cuentaCaja() {
    const n = cuentaFotos(), s = semanaReg(), mal = n < MIN ? `Faltan ${MIN - n} para el mínimo de ${MIN}.` : n > MAX ? `Sobran ${n - MAX}: el máximo es ${MAX}.` : "Está bien: van entre 10 y 30.";
    return `<div class="cuenta ${n < MIN || n > MAX ? "mal" : ""}"><b>${n} ${n === 1 ? "foto" : "fotos"}${s ? " en la semana " + s : ""}</b><span>${mal}</span>${n < MIN ? '<button class="btn" data-a="sugerir">Elegir por mí</button>' : ""}</div>`;
  }
  // toma fotos de los días de esa semana, repartidas y sin repetidas; el estudio las revisa antes de publicar
  async function sugerir() {
    if (!W.dias) await waAbrir();
    const mia = reg, s = semanaReg(), dias = (W.dias || []).map(d => d.dia).filter(d => s ? semanaDe(V.OBRAS[0].paq, d) === s : d === reg.fecha).sort();
    if (!dias.length) return alert("Esta semana no tiene fotos en Fotos WhatsApp.");
    V.aviso("Buscando fotos de la semana…"); const de = W.dia;
    for (const d of dias) { if (reg !== mia) return; await waAbrir(d); }
    W.dia = dias.includes(de) ? de : dias[dias.length - 1];
    const ya = () => reg.fotos.filter(f => borr.fotos.includes(f.fid)).concat(borr.wa), L = [];
    for (const f of dias.flatMap(d => waDia.get(d) || [])) if (!avisoFoto(f) && !ya().concat(L).some(x => x.fid === f.fid || iguales(x.fid, f.fid))) L.push(f);
    const pide = Math.min(L.length, Math.max(0, 15 - cuentaFotos()));
    for (let i = 0; i < pide; i++) { const f = L[Math.floor((i + .5) * L.length / pide)]; borr.wa.push({fid: f.fid, id: f.id, dia: f.dia}); }
    sucio = true; refrescar(); V.aviso(pide ? `Elegí ${pide}. Revisalas antes de publicar.` : "No hay más fotos distintas esta semana");
  }
  // ---- tapar caras, carteles o patentes: se guarda una copia tapada y al propietario le llega solo esa
  const dlg = document.createElement("dialog"); dlg.id = "segTapar"; document.body.appendChild(dlg);
  const aB64 = b => new Promise((ok, no) => { const l = new FileReader(); l.onload = () => ok(l.result.split(",")[1]); l.onerror = no; l.readAsDataURL(b); });
  async function tapar(fid) {
    const orig = waId.has(fid) ? {wa: waId.get(fid)} : {tbl: reg.tbl, id: reg.id};
    V.aviso("Abriendo la foto…");
    let j; try { j = await pedir("foto", {foto: fid, original: 1, ...orig}); } catch (_) { j = {}; } if (!j.ok) return alert(j.error || "No se pudo abrir la foto.");
    const im = new Image(); im.src = "data:" + j.mime + ";base64," + j.b64; await im.decode();
    const k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement("canvas"), g = c.getContext("2d"), Z = [];
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    const zona = (x, y, w, h) => { const t = document.createElement("canvas"), p = Math.max(w, h) / 7; t.width = Math.max(1, Math.round(w / p)); t.height = Math.max(1, Math.round(h / p)); t.getContext("2d").drawImage(c, x, y, w, h, 0, 0, t.width, t.height); g.drawImage(t, x, y, w, h); };
    const pintar = v => { g.drawImage(im, 0, 0, c.width, c.height); Z.forEach(z => zona(...z)); if (v) { g.strokeStyle = "#e2741c"; g.lineWidth = Math.max(3, c.width / 300); g.strokeRect(...v); } };
    dlg.innerHTML = `<h3>Tapar una parte</h3><p class="sub">Arrastrá el dedo o el mouse sobre cada cara, cartel o patente.</p><div class="lz"></div><div class="acc"><button class="btn" data-t="atras">Deshacer</button>${tapadas.has(fid) ? '<button class="btn" data-t="quitar">Volver a la original</button>' : ""}<button class="btn" data-t="x">Cancelar</button><button class="btn pri" data-t="ok">Guardar</button></div>`;
    dlg.querySelector(".lz").append(c); pintar(); dlg.showModal();
    let a = null; const pt = e => { const q = c.getBoundingClientRect(); return [Math.min(c.width, Math.max(0, (e.clientX - q.left) * c.width / q.width)), Math.min(c.height, Math.max(0, (e.clientY - q.top) * c.height / q.height))]; };
    const caja = e => { const b = pt(e); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])]; };
    c.onpointerdown = e => { a = pt(e); c.setPointerCapture(e.pointerId); }; c.onpointermove = e => { if (a) pintar(caja(e)); };
    c.onpointerup = e => { if (!a) return; const z = caja(e); a = null; if (z[2] > 6 && z[3] > 6) Z.push(z); pintar(); }; c.onpointercancel = () => { a = null; pintar(); };
    dlg.onclick = async e => {
      const q = e.target.dataset.t; if (!q) return;
      if (q === "atras") { Z.pop(); return pintar(); } if (q === "x") return dlg.close();
      if (q === "ok" && !Z.length) return alert("Todavía no marcaste nada.");
      dlg.querySelectorAll("button").forEach(b => b.disabled = true);
      let x, b; try {
        if (q === "ok") { b = await new Promise(ok => c.toBlob(ok, "image/jpeg", .86)); x = await pedir("foto_subir", {nombre: "t_" + fid, b64: await aB64(b)}); } else x = await pedir("foto_destapar", {foto: fid});
      } catch (_) { x = {}; }
      if (!x.ok) { dlg.querySelectorAll("button").forEach(b => b.disabled = false); return alert(x.error || "No se pudo guardar."); }
      fotos.delete(fid); if (q === "ok") { tapadas.add(fid); fotos.set(fid, URL.createObjectURL(b)); } else tapadas.delete(fid);
      dlg.close(); refrescar(); if (q !== "ok") await traerFoto(fid, orig);
    };
  }
  // ---- fotos ya difuminadas de las semanas cargadas: se suben una vez, varias a la par
  const pedidasPaq = () => (D.paquete && D.paquete.partes || []).flatMap(p => (p.fotos || []).map(f => f.fid)).concat((D.paquete && D.paquete.recorrido || {puntos: []}).puntos.flatMap(q => Object.values(q.caras)));
  async function subir(archivos) {
    const quiere = new Set(pedidasPaq().filter(f => !preparadas.has(f))), L = [...archivos].filter(a => quiere.has(a.name.replace(/\.jpe?g$/i, ""))); let n = 0, mal = 0;
    if (!L.length) return alert("Ninguno de esos archivos es una foto que falte en esta obra.");
    await Promise.all([0, 1, 2].map(async k => { for (let i = k; i < L.length; i += 3) {
      const id = L[i].name.replace(/\.jpe?g$/i, "");
      try { const j = await pedir("foto_subir", {nombre: id, b64: await aB64(L[i])}); if (j.ok) preparadas.add(id); else mal++; } catch (_) { mal++; }
      subiendo = `Subiendo ${++n} de ${L.length}…`; pintarPanel(); } }));
    subiendo = ""; pintarPanel(); traerFotos(); alert(mal ? `${mal} no se pudieron subir. Volvé a elegirlas: las demás ya están.` : `Listas: ${L.length} fotos.`);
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
    const faltan = pedidasPaq().filter(f => !preparadas.has(f)).length;
    if (subiendo || faltan) h += `<div class="aten"><span>${subiendo || `Faltan subir ${faltan} fotos.`}</span>${subiendo ? "" : '<button class="btn" data-a="subir">Subir fotos</button>'}<input type="file" id="segFotos" accept="image/jpeg" multiple hidden></div>`;
    const cr = paq && paq.cruces || [], NIV = {critico: "crítico", interferencia: "se molestan", analizar: "medir en obra"};
    if (cr.length) h += `<details class="cz" ${panel.querySelector(".cz[open]") ? "open" : ""}><summary>Cruces entre instalaciones: ${cr.length}</summary><span class="sub">Solo lo ves vos. Tocá uno para verlo en el 3D.</span>${cr.map(c => `<button class="btn" data-a="cruce" data-id="${esc(c.id)}"><b>${c.n}. ${esc(c.t)}</b><span class="sub">${NIV[c.niv] || ""}</span></button>`).join("")}</details>`;
    if (paq) {
      h += `<div class="campo"><label for="segReg">Avance</label><select class="btn" id="segReg"><option value="">Elegí una visita o nota ya cargada…</option>${D.registros.map(r => `<option value="${esc(kreg(r))}" ${reg && kreg(r) === kreg(reg) ? "selected" : ""}>${paq && porSemanas(paq) && r.fecha ? "Semana " + semanaDe(paq, r.fecha) + " · " : ""}${r.tbl === "visitas" ? "Visita" : "Nota"} · ${fecha(r.fecha)} · ${esc((r.titulo || (r.campos[0] && r.campos[0].t) || "Sin título").slice(0, 70))}${est(r)}</option>`).join("")}</select></div>`;
      if (D.huerfanos.length) h += `<div class="aten">Publicados cuyo registro ya no está en Obra Control: ${D.huerfanos.map(x => `${esc(x.titulo)} <button class="btn" data-a="huerfano" data-k="${esc(x.clave)}">Dejar de publicar</button>`).join(" ")}</div>`;
      if (reg) h += detalle();
    }
    previa.hidden = !reg;
    const lis = panel.querySelector("#segWa .vf"), alto = lis ? lis.scrollTop : 0;
    panel.innerHTML = h;
    if (alto && panel.querySelector("#segWa .vf")) panel.querySelector("#segWa .vf").scrollTop = alto;
  }
  function detalle() {
    const paq = D.paquete, m = paq.modelo, G = grupos(borr.vinculos, paq), pz = paq.piezas || {};
    const falta = Object.keys(pz).filter(z => !G.some(g => g.pieza === z) && m.elementos.some(e => e.pieza === z && !e.final && !e.sis && e._d == null));
    const libres = m.ambientes.filter(a => !borr.vinculos.some(v => clave(v) === "sector:" + a.nombre));
    return `<div class="detalle"><div class="caja"><h4>Dónde fue</h4><span class="sub">Tocá el elemento en el 3D para sumarlo o sacarlo, o elegí un sector.</span>
      ${G.map(g => `<div class="vin"><b>${esc(g.n)}</b><select class="btn" data-est="${esc(g.k)}" aria-label="Estado de ${esc(g.n)}"><option value="curso" ${g.estado !== "terminado" ? "selected" : ""}>En curso</option><option value="terminado" ${g.estado === "terminado" ? "selected" : ""}>Terminado</option></select><button class="btn sua" data-a="quitar" data-i="${esc(g.k)}" aria-label="Quitar ${esc(g.n)}" title="Quitar">×</button></div>`).join("")}
      ${falta.length ? `<select class="btn" id="segPie" aria-label="Sumar una pieza completa"><option value="">Sumar una pieza completa…</option>${falta.map(z => `<option value="${esc(z)}">${esc(pz[z].n)}</option>`).join("")}</select>` : ""}
      <select class="btn" id="segSec" aria-label="Sumar un sector"><option value="">Sumar un sector…</option>${libres.map(a => `<option>${esc(a.nombre)}</option>`).join("")}</select></div>
     <div class="caja"><h4>Qué ve el propietario</h4><span class="sub">El título «${esc(reg.titulo || "Avance de obra")}» y la fecha ${fecha(reg.fecha)} van siempre. El resto, solo si lo marcás.</span>
      ${reg.campos.map(c => `<label class="op"><input type="checkbox" data-campo="${esc(c.c)}" ${borr.campos.includes(c.c) ? "checked" : ""}><span>${esc(c.n)}<span class="txt">${esc(c.t)}</span></span></label>`).join("")}</div>
     <div class="caja"><h4>Fotos</h4>${cuentaCaja()}${reg.fotos.length ? `<span class="sub">De ${reg.tbl === "visitas" ? "esta visita" : "esta nota"}</span><div class="vf">${reg.fotos.map(f => f.fid ? tarjeta(f, "data-foto", borr.fotos.includes(f.fid), f.titulo) : '<span class="sub">Foto todavía sin subir a Drive</span>').join("")}</div>` : ""}${waCaja()}</div></div>
     <div class="cierre"><span class="sub">${sucio ? "Cambios sin guardar" : reg.publicado ? "Publicado" : reg.vinculo ? "En borrador" : "Sin guardar"}</span>${reg.publicado ? '<button class="btn sua" data-a="despublicar">Dejar de publicar</button>' : ""}<button class="btn" data-a="guardar">Guardar borrador</button><button class="btn pri" data-a="publicar">${reg.publicado ? "Volver a publicar" : "Publicar avance"}</button></div>`;
  }
  function armarBorrador() {
    const av = D.vista.avances || [], otros = av.filter(a => !reg || a.id !== reg.pubId);
    if (!reg) return av;
    return otros.concat([{borrador: sucio || !reg.publicado || !!reg.cambio, fecha: reg.fecha, titulo: reg.titulo, texto: reg.campos.filter(c => borr.campos.includes(c.c)).map(c => c.t).join("\n\n"), vinculos: borr.vinculos, fotos: reg.fotos.filter(f => f.fid && borr.fotos.includes(f.fid)).concat(borr.wa.map(f => ({fid: f.fid, titulo: f.dia !== reg.fecha ? "Foto del " + fecha(f.dia) : ""})))}]);
  }
  function refrescar() {
    if (!V) return pintarPanel();
    const o = V.OBRAS[0]; if (o.modelo !== D.paquete.modelo) { D.paquete.modelo = o.modelo; o.paq = D.paquete; o.avance = porSemanas(D.paquete) && D.paquete.avance || null; }
    o.partes = partes(D.paquete, armarBorrador());
    const s = semanaReg(); let k = s ? o.partes.findIndex(p => p.n === s) : -1;
    if (k < 0) o.partes.forEach((p, i) => { if (p.tipo !== "terminada") k = i; });
    k = Math.max(0, k); pintarPanel();
    history.replaceState(null, "", location.pathname + location.search + "#" + V.hash(o, k));
    V.abrirParte("obra", k);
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
  function marcarIds() { preparadas = new Set(D.preparadas || []); tapadas = new Set([...preparadas].filter(x => x.startsWith("t_")).map(x => x.slice(2))); const av = D.vista.avances || []; D.registros.forEach(r => { const a = r.publicado && av.find(x => x.publicado === r.publicado); r.pubId = a ? a.id : ""; }); }

  panel.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "segReg") { if (sucio && !confirm("Hay cambios sin guardar en el borrador. ¿Cambiar igual?")) { t.value = kreg(reg); return; } if ($("#bInst").getAttribute("aria-pressed") === "true") $("#bInst").click(); $("#bReset").click(); return elegir(t.value); }
    if (t.id === "segSec" && t.value) return alternar("sector", t.value);
    if (t.id === "segArch" && t.files[0]) return cargar(t.files[0]);
    if (t.id === "segWaDia") return waAbrir(t.value);
    if (t.id === "segFotos" && t.files.length) return subir(t.files);
    if (t.id === "segPie" && t.value) { D.paquete.modelo.elementos.forEach(e => { if (e.pieza === t.value && !e.final && !e.sis && e._d == null && !borr.vinculos.some(v => v.t === "elemento" && v.id === e.id)) borr.vinculos.push({t: "elemento", id: e.id, estado: "curso"}); }); sucio = true; return refrescar(); }
    if (t.dataset.est) grupos(borr.vinculos, D.paquete).find(g => g.k === t.dataset.est).l.forEach(v => { v.estado = t.value; });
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
    else if (a === "quitar") { const q = grupos(borr.vinculos, D.paquete).find(g => g.k === b.dataset.i).l; borr.vinculos = borr.vinculos.filter(v => !q.includes(v)); sucio = true; refrescar(); }
    else if (a === "cruce") V.fichaCruce(b.dataset.id);
    else if (a === "subir") $("#segFotos").click();
    else if (a === "sugerir") { b.disabled = true; sugerir(); }
    else if (a === "tapar") tapar(b.dataset.fid2);
    else if (a === "pubmod") { if (confirm("El propietario va a ver este modelo. ¿Publicarlo?") && await hacer("modelo_publicar", {})) location.reload(); }
    else if (a === "ocultar") { if (confirm("El propietario deja de ver el modelo y los avances. ¿Seguir?") && await hacer("modelo_ocultar", {})) location.reload(); }
    else if (a === "guardar") hacer("vinculo", {...r, vinculo: borr}, "Borrador guardado");
    else if (a === "publicar") {
      const n = cuentaFotos(); if (n > MAX) return alert(`Son ${n} fotos. El máximo por semana es ${MAX}: sacá ${n - MAX}.`);
      if (n < MIN && !confirm(`Hay ${n} ${n === 1 ? "foto" : "fotos"} esta semana y el mínimo es ${MIN}. ¿Publicar igual?`)) return;
      if (await hacer("vinculo", {...r, vinculo: borr})) hacer("publicar", r, "Avance publicado");
    }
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
