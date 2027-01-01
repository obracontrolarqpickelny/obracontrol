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
r("ruta();\n}\n</script>", "ruta();\nreturn {OBRAS, abrirParte, pestana, aviso, fichaCruce, hash: hashParte, r3: () => R3, parte: () => P, k: () => iParte, pasando: () => !!reproduciendo};\n};\n</script>\n<script>\n"
  + (A / "extra.js").read_text(encoding="utf-8") + "</script>")
# la plantilla trae lugares para lo que va solo en la página del estudio: acá no va nada de eso
for k in ("/*ESTUDIO_CSS*/", "/*ESTUDIO_JS*/"):
    r(k, "")
# obras sin semanas cargadas: el color sale del vínculo, no de la etapa
r('return fin ? "fin" : st[e.etapa];', 'return fin ? "fin" : window.SEG.estado(P, e, O, iParte);')
r("  R3.fut.visible = fin;\n}", "  R3.fut.visible = fin;\n  window.SEG.sectores(R3, P, O, iParte);\n}")
r("iniciar3D(); aplicarEstados(); ponerMarcas();\n}", "iniciar3D(); aplicarEstados(); ponerMarcas();\n  window.SEG.alAbrir();\n}")
r('"Semana " + p.n : "Parte " + p.n;', '"Semana " + p.n : "Avance " + p.n;')
r('(p.tipo === "semana" ? "Sem. " : "Parte ") + p.n', '(p.tipo === "semana" ? "Sem. " : "Avance ") + p.n')
r('${i === u ? "actual" : corto(p.fecha)}', '${p.borrador ? "borrador" : i === u ? "actual" : corto(p.fecha)}')
r('<span><i class="sw n"></i>Esta semana</span>', '<span><i class="sw n"></i>${O.semanas ? "Esta semana" : "En este avance"}</span>')
r('${fin ? "" : `<h3>Lo que sigue</h3>', '${fin || !(P.sigue || []).length ? "" : `<h3>Lo que sigue</h3>')
r('${O.avance ? rubrosHtml() : `<h3>Etapas</h3>', '${O.avance ? rubrosHtml() : P.seg || fin ? "" : `<h3>Etapas</h3>')
r('<details class="estim" open><summary>Lo que todavía es estimado', '<details class="estim"><summary>Lo que todavía es estimado')
r("<p>${conTerm(P.resumen, O.glosario)}</p>", '<p style="white-space:pre-line">${conTerm(P.resumen, O.glosario)}</p>')
r('<div class="foto"><img src=', '<div class="foto"><img data-fid="${esc(f.fid || "")}" src=')
r(" Salen del plano del 18 de diciembre.", "")
r('$("#volver").addEventListener("click", () => ir(CLIENTE ? "inicio" : "obras"));', '$("#volver").addEventListener("click", () => window.SEG.volver());')
r('if (CLIENTE) $("#volver").textContent = "Inicio";', '$("#volver").textContent = window.SEG.textoVolver;')
r("performance.now() - ini[2] > 600 || fotoAbierta) return;", "performance.now() - ini[2] > 600 || fotoAbierta) return;\n    if (window.SEG.tocar(ev, R3, instOn)) return;   // en el estudio, con un avance elegido, tocar vincula")
(A.parent / "seguimiento.html").write_text(t, encoding="utf-8", newline="\r\n")
print("seguimiento.html", len(t) // 1024, "KB")
