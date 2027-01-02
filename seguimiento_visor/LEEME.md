# Seguimiento de obra conectado con Obra Control

Dos aplicaciones separadas que se abren una a la otra en la misma ventana, por el **id de la obra** (`?proj=`), como ya hacía ObraGestión.

| Pieza | Qué hace |
|---|---|
| `../seguimiento.html` | El visor. **Se genera, no se edita.** No lleva datos de ninguna obra. |
| `armar_visor.py` | Lo arma con `app/plantilla.html` del proyecto `seguimiento_obra` (sin modificarla) + `extra.js` + `extra.css`. |
| `exportar_paquete.py` | Convierte `obras/<id>/obra.json` + `modelo.json` en el archivo que se carga desde el visor. |
| `../apps_script.gs`, bloque «SEGUIMIENTO DE OBRA» | Permisos, borradores, publicación, modelo y fotos. |
| `pruebas/` | El `apps_script.gs` real contra un Drive simulado, con obras inventadas. |

    python -X utf8 armar_visor.py <carpeta seguimiento_obra> <logo.png>
    python -X utf8 exportar_paquete.py <carpeta seguimiento_obra> <id> <salida.json>
    node --test pruebas/servidor.test.js
    node --test pruebas/semanas.test.js
    NODE_PATH=<npm global> node --test pruebas/navegador.test.js
    NODE_PATH=<npm global> node --test pruebas/semanas.navegador.test.js

## Permisos
- Cada propietario tiene una clave propia (`colaboradores[].segClave`), que viaja en su link después de `#`. No es la clave de los informes, que está en todos los links.
- El servidor saca la obra **de la clave**. El id de obra que manda el teléfono solo se compara.
- Se exige rol Propietario o Cliente, que no esté dado de baja y que la obra exista. La baja vale desde que se guardan los datos en Drive.
- Modelo y fotos salen por el servidor, que controla cada pedido. No se entregan ids ni enlaces de Drive.
- El estudio entra con el equipo vinculado (`oc_equipo`).

## Informes y bandejas
- `SECRETO` viaja en todos los links: solo no abre nada.
- Listar, leer, sacar y recuperar informes (`sync_inf_*`), publicar bandejas (`sync_bandeja`) y los avisos del estudio exigen un **equipo vinculado**. Las acciones viejas con `SECRETO` se rechazan.
- Cada persona lee su bandeja y sus archivos con su clave (`segClave`; en el link, `#sg=` propietario, `#cl=` el resto).
- Los links viejos, sin clave, siguen andando solo para la bandeja de esa persona. «🔒 Anular links anteriores» (menú ⋯ del colaborador) cambia la clave y pone `soloClave`: desde ahí solo sirve el link nuevo. Los colaboradores nuevos nacen así.
- Dado de baja: no lee ni manda.

## Datos
- `ObraControl_datos.json` no se toca. En `ObraControl_Datos/_SEGUIMIENTO` hay un `estado_<obra>.json` y los `modelo_<obra>_*.json`.
- `vinculos`: qué visita o nota corresponde a qué elementos o sectores, y qué texto y fotos se eligieron. Son referencias.
- `publicados`: lo que ve el propietario, congelado al publicar. La clave es `tabla:id`: volver a publicar reemplaza.
- No se publican notas personales ni textos con montos. Del certificado solo sale el porcentaje (ver «Obra por semanas»); nunca importes, incidencias ni pagos.
- Si un elemento cambia de geometría y no trae `id` propio, cambia su id: hay que volver a vincularlo (el servidor avisa).

## Obra por semanas (31-12-2026)
- El paquete trae `semanas`, `partes`, `piezas`, `rubros`, `recorrido` (fotos 360, opcional), `cruces` y `certificados` (id de la obra en ObraCertif). Sin `semanas` ni certificados, el visor sigue en el modo viejo («Avance n»).
- **% en vivo:** el servidor lee `ObraCertif_Datos/… [id]/datos.json` cada vez que alguien abre la página y devuelve solo `{semanas, rubros}` en %. Un último certificado sin fecha de medición se ignora (se está cargando). Si no se puede leer, usa el % del paquete.
- **Semanas nuevas:** se crean solas con un certificado nuevo o con una visita publicada. Cada visita cae en la semana de su fecha. Lo vinculado, y los rubros que llegan al 100 %, quedan hechos en el 3D.
- **Semanas juntas:** una parte con `de: 1, n: 2` abarca las dos y recibe los avances de ambas.
- **Fotos por semana:** entre 10 y 30. Con más de 30 no se publica (lo controla también el servidor); con menos de 10 avisa y deja seguir. «Elegir por mí» propone unas 15.
- **Tapar:** la copia tapada se guarda como `_SEGUIMIENTO/fotos_<obra>/t_<fid>` y al propietario le llega solo esa. No detecta caras: las marca el estudio.
- **Fotos de las semanas cargadas:** van en la misma carpeta (`s10-1`…), ya difuminadas; se suben desde el panel con «Subir fotos».
- `cruces` (entre instalaciones) es interno: el servidor se los saca al propietario.
- Chromium sin placa de video (swiftshader) puede cerrarse con un modelo grande (unos 670 elementos); con Chrome (`channel: 'chrome'`) no pasa.

## Fotos WhatsApp
- No están en los datos de la app: se leen de la carpeta «📷 Fotos WhatsApp» de la obra (`sync_seg_wa`: días; con `dia`, las fotos y sus miniaturas). No se copian: el vínculo guarda `wa: [{fid, id, dia}]`.
- El servidor comprueba que cada foto elegida esté en la carpeta de **esa** obra, al guardar y al publicar. Al propietario le llega solo `fid`.
- Los videos, los HEIC y las fotos de más de 12 MB no se ofrecen; se avisa cuántos quedaron afuera.
- Repetidas: se compara la imagen reducida con las fotos del registro abierto (`TOPE_IGUAL`). Avisa, no bloquea.

## Para publicar
1. Pegar `apps_script.gs` en Google, con la clave real, y «Nueva versión». Va **antes** que la web.
2. Unir la rama `seguimiento-3d` a `main` y subir.
3. Vincular cada equipo del estudio que no lo esté: sin eso no recibe informes ni publica bandejas (la app muestra el cartel).
4. Anular los links anteriores de cada persona y mandarle el nuevo, cuando convenga.
5. Por obra: cargar el paquete, publicar el modelo y reenviar el link al propietario (los links viejos no traen la clave).
