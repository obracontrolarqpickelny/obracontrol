# -*- coding: utf-8 -*-
"""Arma ../seguimiento.html con la plantilla del visor de Seguimiento de obra (sin modificarla) + extra.js y extra.css.
La página NO lleva datos de ninguna obra: los pide al servidor con la clave de quien entra.

  python armar_visor.py <carpeta seguimiento_obra> <logo.png>

Si la plantilla cambia y un reemplazo ya no encaja, corta con error en vez de armar algo a medias."""
import base64, sys
from pathlib import Path

A = Path(__file__).resolve().parent
t = (Path(sys.argv[1]) / "app" / "plantilla.html").read_text(encoding="utf-8")
logo = "data:image/png;base64," + base64.b64encode(Path(sys.argv[2]).read_bytes()).decode()


def r(a, b):
    global t
    assert t.count(a) == 1, (t.count(a), a[:80])
    t = t.replace(a, b)


r("</style>", (A / "extra.css").read_text(encoding="utf-8") + "</style>")
r('<meta name="claude:search"', '<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">\n<meta name="claude:search"')
r("<!--DATOS-->", '<script type="text/plain" id="logo64">' + logo + "</script>")
# el visor arranca cuando llegaron los datos
r('<script>\n{\nconst $ =', "<script>\nwindow.SEG_VISOR = function (DATOS) {\nconst $ =")
r('const DATOS = JSON.parse(document.getElementById("datos").textContent);\n', "")
r("ruta();\n}\n</script>", "ruta();\nreturn {OBRAS, abrirParte, pestana, aviso, colorear: aplicarEstados, r3: () => R3, parte: () => P};\n};\n</script>\n<script>\n"
  + (A / "extra.js").read_text(encoding="utf-8") + "</script>")
# avances vinculados a elementos: el color sale del vínculo, no de la etapa
r('s = fin ? "fin" : st[e.etapa];', 's = fin ? "fin" : P.seg ? window.SEG.estado(P, e, O, iParte) : st[e.etapa];')
r("  R3.fut.visible = futOn;\n}", "  R3.fut.visible = futOn;\n  window.SEG.sectores(R3, P, O, iParte);\n}")
r("  const p = o.partes[k];\n  if (p.tipo", "  const p = o.partes[k];\n  if (window.SEG) return window.SEG.linea(o, k);\n  if (p.tipo")
r("<h3>Etapas</h3>", '${P.seg || fin ? "<!--" : ""}<h3>Etapas</h3>')
r('.join("")}</ul>\n   <details class="estim" open>', '.join("")}</ul>${P.seg || fin ? "-->" : ""}\n   <details class="estim">')
r('${fin ? "Recorrido de la casa" : "Qué se hizo"}</h3>${lista(', '${fin ? "Recorrido de la casa" : "En el modelo"}</h3>${lista(')
r("<h3>Inconvenientes</h3>${lista(\"inconvenientes\", fin ? \"Ninguno: este parte es la vista de la casa terminada.\" : \"Ninguno.\")}\n", "")
r('<h3>Lo que sigue</h3>${lista("sigue", "Sin novedades.")}\n', "")
r("<p>${conTerm(P.resumen, O.glosario)}</p>", '<p style="white-space:pre-line">${conTerm(P.resumen, O.glosario)}</p>')
r("<span><i class=\"sw n\"></i>Este parte</span><span><i class=\"sw g\"></i>Ya hecho</span><span><i class=\"sw r\"></i>Lo que viene</span>",
  "<span><i class=\"sw n\"></i>En este avance</span><span><i class=\"sw g\"></i>En avances anteriores</span><span><i class=\"sw r\"></i>Sin avance publicado</span>")
r(">Parte ${p.n} · ${fechaLarga(p.fecha)}</option>", ">${p.tipo === \"terminada\" ? \"Casa terminada\" : \"Avance \" + p.n + \" · \" + fechaLarga(p.fecha)}</option>")
r('<div class="sub">${esc(O.nombre)} · ${esc(O.rol)} · ${fechaLarga(P.fecha)}</div>', '<div class="sub">${esc(O.nombre)}${P.fecha ? " · " + fechaLarga(P.fecha) : ""}</div>')
r("(${fechaLarga(P.fecha)})`, \"\", plano(P.resumen)", "${P.fecha ? \" (\" + fechaLarga(P.fecha) + \")\" : \"\"}`, \"\", plano(P.resumen)")
r('<div class="foto"><img src=', '<div class="foto"><img data-fid="${esc(f.fid || "")}" src=')
r('`<p class="aviso">Sin ubicar en el 3D: ${esc(f.aviso || "no tiene puntos conocidos suficientes.")}</p>`', '""')
r(' Cada foto se va a ubicar en el modelo: dónde estaba la cámara y hacia dónde miraba. Si una foto no tiene puntos conocidos, se muestra igual, con un aviso.', "") if t.count(' Cada foto se va a ubicar en el modelo') else None
r(" Salen del plano del 18 de diciembre.", "")
r('aviso("Parte " + O.partes[k].n);', 'aviso(O.partes[k].tipo === "terminada" ? "Casa terminada" : "Avance " + O.partes[k].n);')
r('$("#volver").addEventListener("click", () => ir(CLIENTE ? "inicio" : "obras"));', '$("#volver").addEventListener("click", () => window.SEG.volver());')
r('$("#volver").textContent = "Portada"; }', '$("#volver").textContent = window.SEG.textoVolver; }')
r("  // tocar un ambiente en modo «por dentro»\n  ren.domElement.addEventListener(\"click\", ev => {\n", "  // tocar un elemento para vincularlo (estudio) o un ambiente en modo «por dentro»\n  ren.domElement.addEventListener(\"click\", ev => {\n    if (window.SEG.tocar(ev, R3)) return;\n")
(A.parent / "seguimiento.html").write_text(t, encoding="utf-8", newline="\r\n")
print("seguimiento.html", len(t) // 1024, "KB")
