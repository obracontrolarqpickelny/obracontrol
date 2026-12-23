# -*- coding: utf-8 -*-
"""Arma el paquete que se carga en Obra Control (Seguimiento 3D > Cargar modelo) con los mismos
archivos que ya usa el visor: obras/<id>/obra.json y modelo.json. No los modifica.

  python exportar_paquete.py <carpeta seguimiento_obra> <id> <salida.json>

- Cada elemento sale con un id que no cambia mientras no cambie el elemento: el suyo ("id"), el de su
  abertura ("ref") o uno calculado con su etapa, tipo y geometría. De eso depende el vínculo con los avances.
- Los partes ya cargados NO viajan (no se migran históricos); del parte 0 sale la vista de la casa terminada.
- Lo interno (fuente, nota, dwg) no sale. El servidor lo vuelve a sacar por las dudas."""
import hashlib, json, sys
from pathlib import Path

INTERNO = {"fuente", "nota", "dwg", "interno"}
NOMBRES = {"terreno": "Terreno", "pozo": "Excavación", "platea": "Platea", "film": "Capa aisladora", "muro": "Muro", "encadenado": "Encadenado",
           "losa": "Losa", "parapeto": "Parapeto", "vidrio": "Ventana", "puerta": "Puerta", "revoque": "Revoque", "contrapiso": "Contrapiso",
           "piso": "Piso", "patio": "Patio", "vereda": "Vereda", "cerco": "Cerco", "cano": "Caño"}


def limpiar(x):
    if isinstance(x, list):
        return [limpiar(i) for i in x]
    if isinstance(x, dict):
        return {k: limpiar(v) for k, v in x.items() if k not in INTERNO}
    return x


def centro(pol):
    return sum(p[0] for p in pol) / len(pol), sum(p[1] for p in pol) / len(pol)


def paquete(raiz, i):
    d = Path(raiz) / "obras" / i
    o = json.loads((d / "obra.json").read_text(encoding="utf-8"))
    m = json.loads((d / "modelo.json").read_text(encoding="utf-8"))
    abert = {a["id"]: a["nombre"] for a in m.get("aberturas", []) if a.get("id")}
    usados, cuenta = {}, {}
    for e in m["elementos"]:
        firma = json.dumps([e["etapa"], e["tipo"], e["e"], e.get("h", []), e["z0"], e["z1"]], separators=(",", ":"))
        base = str(e.get("id") or (e["tipo"] + "-" + str(e["ref"]) if e.get("ref") else e["tipo"] + "-" + hashlib.sha256(firma.encode()).hexdigest()[:10]))
        usados[base] = usados.get(base, 0) + 1
        e["id"] = base if usados[base] == 1 else base + "-" + str(usados[base])
        if not e.get("nombre"):
            if e.get("ref") in abert:
                e["nombre"] = abert[e["ref"]]
            else:
                n = NOMBRES.get(e["tipo"], e["tipo"].capitalize())
                cuenta[n] = cuenta.get(n, 0) + 1
                cx, cy = centro(e["e"])
                cerca = min(m.get("ambientes", []), key=lambda a: (a["c"][0] - cx) ** 2 + (a["c"][1] - cy) ** 2, default=None)
                e["nombre"] = n + " " + str(cuenta[n]) + (" (junto a " + cerca["nombre"].lower() + ")" if cerca and e["tipo"] in ("muro", "cano", "piso", "contrapiso", "revoque") else "")
    guia = o.get("guia", {})
    for t in guia.get("tapado", []):
        t.pop("foto", None)
    p = {"formato": "seguimiento-obra/1"}
    for k in ("nombre", "rol", "inicio", "estado", "etapas", "glosario", "estimado"):
        if k in o:
            p[k] = o[k]
    p["guia"] = guia
    if o.get("obraId"):
        p["obraId"] = o["obraId"]     # id de la obra en Obra Control: si está, el servidor no deja cargarlo en otra
    fin = next((x for x in o.get("partes", []) if x.get("tipo") == "terminada"), None)
    if fin:
        p["terminada"] = {k: fin[k] for k in ("resumen", "hizo") if k in fin}
    p["modelo"] = m
    return limpiar(p)


if __name__ == "__main__":
    raiz, i, salida = sys.argv[1:4]
    p = paquete(raiz, i)
    Path(salida).write_text(json.dumps(p, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(p["nombre"], "·", len(p["modelo"]["elementos"]), "elementos ·", Path(salida).stat().st_size // 1024, "KB en", salida)
