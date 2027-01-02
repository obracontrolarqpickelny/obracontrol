# -*- coding: utf-8 -*-
"""Arma el paquete que se carga en Obra Control (Seguimiento 3D > Cargar modelo) con los mismos
archivos que ya usa el visor: obras/<id>/obra.json y modelo.json. No los modifica.

  python exportar_paquete.py <carpeta seguimiento_obra> <id> <salida.json>

- Cada elemento sale con un id que no cambia mientras no cambie el elemento: el suyo ("id"), el de su
  abertura ("ref") o uno calculado con su etapa, tipo y geometría. De eso depende el vínculo con los avances.
- Si la obra está armada por semanas, viajan las semanas con sus textos. Sus fotos van aparte: se suben desde el visor
  («Subir fotos»), una por una y ya difuminadas, y acá solo queda el nombre de cada una.
- El % no viaja como dato fijo: viaja el id de la obra en ObraCertif y el servidor lo lee cada vez. El de avance.json queda de respaldo.
- Si no hay semanas, del parte «terminada» sale la vista de la casa terminada.
- Lo interno (fuente, nota, dwg) no sale. El servidor lo vuelve a sacar por las dudas."""
import hashlib, json, re, sys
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
    usados, cuenta, piezas = {}, {}, o.get("piezas", {})
    for e in m["elementos"]:
        firma = json.dumps([e["etapa"], e["tipo"], e.get("e") or e.get("b"), e.get("h", []), e.get("z0"), e.get("z1")], separators=(",", ":"))
        base = str(e.get("id") or (e["tipo"] + "-" + str(e["ref"]) if e.get("ref") else e["tipo"] + "-" + hashlib.sha256(firma.encode()).hexdigest()[:10]))
        usados[base] = usados.get(base, 0) + 1
        e["id"] = base if usados[base] == 1 else base + "-" + str(usados[base])
        if not e.get("nombre"):
            if e.get("pieza") in piezas:
                e["nombre"] = piezas[e["pieza"]]["n"]
            elif e.get("ref") in abert:
                e["nombre"] = abert[e["ref"]]
            else:
                n = NOMBRES.get(e["tipo"], e["tipo"].capitalize())
                cuenta[n] = cuenta.get(n, 0) + 1
                cx, cy = centro(e["e"])
                cerca = min(m.get("ambientes", []), key=lambda a: (a["c"][0] - cx) ** 2 + (a["c"][1] - cy) ** 2, default=None)
                e["nombre"] = n + " " + str(cuenta[n]) + (" (junto a " + cerca["nombre"].lower() + ")" if cerca and e["tipo"] in ("muro", "cano", "piso", "contrapiso", "revoque") else "")
    p = {"formato": "seguimiento-obra/1"}
    for k in ("nombre", "rol", "inicio", "estado", "etapas", "glosario"):
        if k in o:
            p[k] = o[k]
    f = d / "obracontrol.json"
    cfg = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    if o.get("semanas"):
        for k in ("semanas", "piezas", "rubros"):
            if k in o:
                p[k] = o[k]
        p["partes"] = [x for x in o["partes"] if x.get("tipo") in ("semana", "terminada")]
        for x in p["partes"]:
            for y in x.get("fotos", []):
                y["fid"] = Path(y.pop("src")).stem
    f = d / "avance.json"
    if f.exists():
        a = json.loads(f.read_text(encoding="utf-8"))
        p["avance"] = {k: a[k] for k in ("semanas", "rubros")}
    f = d / "recorrido360.json"
    if f.exists():                                                 # recorrido en fotos 360: las caras se suben con las demás fotos
        r = json.loads(f.read_text(encoding="utf-8"))
        for q in r["puntos"]:
            q["caras"] = {k: "rec_" + Path(v).stem for k, v in q["caras"].items()}
            assert all(re.fullmatch(r"rec_[a-z0-9-]{1,24}_[nseoab]", v) for v in q["caras"].values()), "nombre de punto no válido: " + q["id"]
        p["recorrido"] = r
    if cfg.get("certificados"):
        p["certificados"] = cfg["certificados"]
    f = d / "cruces.json"
    if f.exists():
        p["cruces"] = json.loads(f.read_text(encoding="utf-8"))     # solo para el estudio: el servidor se las saca al propietario
    if o.get("obraId") or cfg.get("proyecto"):
        p["obraId"] = o.get("obraId") or cfg["proyecto"]     # id de la obra en Obra Control: si está, el servidor no deja cargarlo en otra
    fin = next((x for x in o.get("partes", []) if x.get("tipo") == "terminada"), None)
    if fin and not o.get("semanas"):
        p["terminada"] = {k: fin[k] for k in ("resumen", "hizo") if k in fin}
    p["modelo"] = m
    return limpiar(p)


if __name__ == "__main__":
    raiz, i, salida = sys.argv[1:4]
    p = paquete(raiz, i)
    Path(salida).write_text(json.dumps(p, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(p["nombre"], "·", len(p["modelo"]["elementos"]), "elementos ·", Path(salida).stat().st_size // 1024, "KB en", salida)
