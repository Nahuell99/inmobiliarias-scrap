# Comprar Casa

Junta en un solo lugar las casas en venta de Lanús y Lomas de Zamora que publican las inmobiliarias de la zona. Lee sus webs, une los avisos repetidos, marca qué casas cumplen tus criterios y las muestra en lista y en mapa.

Corre en tu computadora: no hay cuentas ni servidor en la nube. Es una herramienta de uso personal y este repositorio no incluye el catálogo, solo el código y el directorio de inmobiliarias. Cada uno arma el suyo leyendo las webs.

- **Qué inmobiliarias lee:** [INMOBILIARIAS.md](INMOBILIARIAS.md) las lista todas, con su sistema, cuáles se leen completas, cuáles a medias y por qué.
- **Cómo sumar otra:** [Sumar una inmobiliaria](#sumar-una-inmobiliaria).

## Empezar

Requiere Node 22 o superior.

```bash
npm install
npm run import:seed
npm run update -- --todas
npm start
```

`import:seed` crea la base con el directorio y los [criterios](#criterios) en blanco: después los elegís en la app. `update -- --todas` lee todas las inmobiliarias por primera vez: va despacio a propósito y puede tardar más de una hora. Para probar con una sola, `npm run scrape -- --source archubi-propiedades`.

La app queda en `http://localhost:8787`. `npm start` la compila y la sirve: es la forma más rápida para usarla todos los días.

Para cambiar el código conviene `npm run dev`, que recarga el visor solo en `http://localhost:5173`. Los dos usan el mismo puerto para la API: no pueden estar abiertos a la vez.

## Dónde se guardan los datos

En un solo archivo, `data/casa.sqlite`. Es SQLite: no hay que instalar ni levantar un motor de base de datos. El navegador no puede abrir ese archivo, así que un servidor chico de Node (`src/server`) lo lee y se lo pasa a la app. `npm start` y `npm run dev` ya lo levantan.

Lo que no se puede volver a leer de una web se copia además en archivos JSON:

| Archivo | Qué guarda |
|---|---|
| `data/user/` | Tus notas, marcas, criterios y decisiones |
| `data/fuentes.json` | El directorio de inmobiliarias. Es el único que se publica |
| `data/avisos-casas.json` | El número de ficha de cada casa encontrada |
| `data/geocode-cache.json` | Las direcciones ya ubicadas en el mapa |

## Comandos

| Comando | Qué hace |
|---|---|
| `npm start` | Compila la app y la sirve en `http://localhost:8787` |
| `npm run dev` | Levanta la API y el visor en modo desarrollo |
| `npm run update:lanus` | Actualiza todas las fuentes de Lanús ya leídas y resume qué cambió |
| `npm run update:lomas` | Lo mismo para Lomas de Zamora |
| `npm run update` | Las dos zonas juntas. Con `--todas`, también las fuentes que nunca se leyeron; con `--nuevas`, solo esas |
| `npm run import:seed` | Prepara la base. Si hay planilla, además la importa sin pisar lo que editaste |
| `npm run geocode` | Ubica las casas sin punto propio. Usa el caché: no repite consultas |
| `npm run geocode -- --reintentar` | Vuelve a consultar las direcciones que no se encontraron |
| `npm run criteria:recalc` | Aplica `data/user/criterios.json` y recalcula el resultado de todas las casas |
| `npm run criteria:recalc -- precio_maximo_usd=80000` | Cambia un criterio, lo guarda y recalcula |
| `npm run criteria:report` | Compara el motor con la planilla y escribe `docs/fase-3-diferencias.md` |
| `npm run scrape -- --source <id>` | Lee los avisos de una fuente y actualiza el catálogo |
| `npm run scrape -- --familia buscadorprop` | Lee, de a una, todas las fuentes de esa plataforma |
| `npm run diagnose -- --source <id>` | Reconoce la plataforma de una fuente. Con `--pendientes`, de las que no tienen adaptador; con `--todas`, de todas; con `--url`, de una web suelta sin registrarla |
| `npm run diagnose -- --source <id> --nota "…"` | Guarda lo que averiguaste de una web. Se ve en "Inmobiliarias" |
| `npm run cola` | Resume el estado del directorio y lista lo que el código no puede leer solo |
| `npm run cola -- --tomar <número>` | Toma una entrada y muestra el pedido para la IA. También `--cargar`, `--aceptar`, `--rechazar`, `--soltar`, `--descartar` y `--reabrir` |
| `npm run source:add -- --nombre "X" --web https://…` | Registra una inmobiliaria nueva. Con `--market lomas`, en Lomas de Zamora |
| `npm run directorio` | Reescribe `INMOBILIARIAS.md` con la situación actual |
| `npm run publicar` | Sube a GitHub el último commit, sin los datos personales |
| `npm run export` | Escribe `properties.json` y `properties.geojson` en `data/export/` |
| `npm run db:verify` | Muestra conteos y una muestra de la base |
| `npm test` | Corre las pruebas |
| `npm run build` | Controla tipos y compila el visor |

## Planilla inicial (opcional)

Si ya tenías casas anotadas en una planilla con el formato que espera `src/import/seed.ts`, guardala con fórmulas e hipervínculos en `data/seed/catalogo-lanus-diciembre-2026.xlsx`. No se publica.

`npm run import:seed` recupera las URLs reales de los hipervínculos, valida cada fila y escribe CSV derivados en `data/seed/`. Si una fila tiene un dato imposible, la importación se corta sin cambiar nada y dice cuál es. Sin planilla, la base arranca con los criterios en blanco.

## Tus notas y marcas

Notas, favoritas, descartes, shortlist, "Por qué" y "Qué preguntar" se guardan solos en SQLite. Lo que edites en la app manda sobre la planilla, también al reimportar.

Cada cambio se copia además en `data/user/marcas.json`. Si borrás `data/casa.sqlite`, la próxima importación las recupera de ahí.

## Criterios

Cada uno define los suyos. Se guardan en `data/user/criterios.json`, que no se publica. Si el archivo no existe, se crea en blanco: sin tope de precio ni requisitos, así que ninguna casa queda descartada hasta que elijas.

El botón "Criterios" abre el panel, y antes de guardar muestra cuántas casas cambian de resultado:

- **Presupuesto.** Precio máximo, que se compara con el del aviso sin sumar gastos, y porcentaje de gastos.
- **Qué tiene que cumplir.** Independiente (no PH), habitable, patio y ampliable. Solo deciden los que marques. También se ajustan los metros libres que confirman patio y ampliación.
- **Mínimos.** Ambientes, dormitorios, baños, m² cubiertos y m² de terreno.
- **Características que buscás.** Pileta, cochera, parrilla o lo que quieras. Cada una tiene un nombre, las palabras que cuentan ("pileta, piscina") y las frases que no ("pileta de lavar"). Si es obligatoria decide el resultado; si no, aparece en la ficha y como filtro.

Una característica entiende plurales, tildes y negaciones: "sin pileta" es No, "espacio para pileta" queda A verificar, y si el aviso no la nombra, No informa.

También se puede editar el archivo a mano. Se aplica al abrir la app o con `npm run criteria:recalc`:

```json
{
  "precioMaximo": 120000,
  "libresPatioConfirmado": 40,
  "libresSinPatio": 15,
  "libresAmpliacion": 80,
  "gastosCompraPct": 0.085,
  "obligatorios": ["independiente", "patio"],
  "minimos": { "dormitorios": 3 },
  "rasgos": [
    { "nombre": "Pileta", "palabras": ["pileta", "piscina"], "excepto": ["pileta de lavar"], "obligatorio": true }
  ]
}
```

Lo que no nombres queda como estaba. Si hay un error, la app avisa en la consola y sigue con los criterios anteriores.

El resultado se decide en este orden:

1. Algo obligatorio en "No", o por debajo de un mínimo: No cumple.
2. Sin precio publicado: Sin precio.
3. Precio por encima del máximo: Fuera de presupuesto.
4. Todo lo obligatorio en "Sí": Cumple según el aviso.
5. Cualquier otro caso: Falta verificar.

"Valores originales" vuelve a los de la planilla, o a los criterios en blanco si no hay planilla.

## Actualización cotidiana

```bash
npm run update:lanus
```

Lee las fuentes que ya se leyeron alguna vez, en este orden: Zonaprop, las inmobiliarias agrupadas por plataforma, las webs propias y, al final, otra vuelta a los sitios que no contestaron. Va a varios sitios a la vez, pero a cada uno le pide de a una página, con su pausa. Si una fuente falla, las demás siguen.

Después ubica en el mapa las casas nuevas y muestra un resumen:

- Casas nuevas y cuántas pueden servir
- Cambios de precio, primero las que más bajaron
- Casas que ya no se publican
- Fuentes con problemas y el motivo
- Repetidas nuevas para revisar y entradas nuevas en la cola

El mismo resumen queda en la pantalla "Novedades", con las actualizaciones anteriores. Si la app está abierta, el catálogo se pone al día solo cuando volvés a la pestaña.

Antes de empezar se guarda una copia de la base en `data/backups/antes-de-actualizar.sqlite`. Se puede cortar con Ctrl+C: lo leído queda y la próxima sigue desde ahí.

## Pedir una lectura asistida

Lo que el código no puede leer queda en la cola: webs sin adaptador, inmobiliarias que solo publican en redes y casas sin dirección. Se resuelve desde "Novedades" o por comando:

1. **Tomar.** En la app, "Resolver". Por comando, `npm run cola -- --tomar <número>`.
2. **Pedir.** Copiá el pedido en un chat con IA que pueda navegar. Ya dice qué buscar, dónde y en qué formato responder. También se puede completar a mano.
3. **Cargar.** Pegá la respuesta en la app, o guardala en un archivo y corré `npm run cola -- --cargar <número> --archivo respuesta.json`. Todavía no cambia nada.
4. **Revisar.** Compará lo cargado con el aviso y aceptalo o rechazalo.

Reglas del pedido: se copia solo lo que dice el aviso, lo que falta va en `null`, y no se saltean logins, captchas ni bloqueos.

Al aceptar, los avisos pasan por el mismo proceso que los del scrape: se vinculan a su casa, se evalúan y se buscan repetidas. Quedan con el nivel de revisión "Cargado con ayuda". Para refrescar una fuente, reabrila y cargá el resultado nuevo: los avisos se actualizan, no se duplican. Con `"completo": true` se dan de baja los cargados antes que ya no estén.

Si no hay nada que hacer, "No tiene solución" la saca de la cola. Vuelve sola si más adelante falla por otro motivo. Lo resuelto se copia en `data/user/cola.json`.

## Zonas

La app abre en Lanús. El filtro "Partido" cambia a Lomas de Zamora o muestra todo; "Para ver primero" muestra siempre los dos. Los criterios son los mismos para las dos zonas.

Una inmobiliaria pertenece a un partido, pero sus avisos se guardan en el partido de cada casa. Por eso las de Lanús también traen casas de Lomas. Cada zona tiene su propia lectura de Zonaprop y sus propias bajas: actualizar una no toca la otra.

Para sumar una zona se agrega un bloque en `src/domain/mercados.ts` con el partido, sus zonas, el rectángulo del mapa y su búsqueda en Zonaprop. De ahí lo toman los scrapes, el mapa, el geocoder y los filtros.

## Leer una fuente suelta

```bash
npm run scrape -- --source archubi-propiedades
npm run scrape -- --source carames-bienes-raices
npm run scrape -- --source zonaprop --market lomas
```

Hay adaptador para seis plataformas: Zonaprop, BuscadorProp, Xintel, Tokko, Argencasas y Tecnogestión. También para siete webs propias: Brick, Campisi, Gamba, Novo, Ramallo, Retamales y Villalba. `npm run diagnose -- --todas` lista los `id` de cada fuente y su plataforma.

Argencasas muestra 12 avisos por categoría y su `robots.txt` no permite pedir más. Si una inmobiliaria tiene más, la corrida queda parcial y los avisos ya conocidos se revisan uno por uno. Tecnogestión tiene un límite parecido: muestra 10 avisos por búsqueda.

Cada corrida termina con un resumen y queda en la tabla `scrape_runs`:

- **Completa:** se leyó todo. Los avisos que ya no aparecen quedan como "Ya no publicada"; nunca se borran.
- **Parcial:** se cortó o faltó una parte. Se guarda lo leído y el motivo, y no se da de baja ningún aviso.

Si una corrida se corta (Ctrl+C, bloqueo o `--max-pedidos`), repetir el mismo comando dentro de las 48 horas sigue desde donde quedó. `--desde-cero` lo evita. `--reprocesar` vuelve a leer lo ya bajado sin tocar la web.

En las casas de la planilla, el scrape actualiza el precio y completa datos vacíos. No toca tus notas, tus marcas ni lo que la planilla ya decía. En las casas nuevas, "independiente" y "habitable" salen de reglas sobre el texto: ante la duda quedan "A verificar".

En el catálogo, el filtro "Novedades" separa las casas encontradas, las que bajaron de precio y las que ya no se publican. "Ocultar vendidas, alquiladas y retiradas" deja solo las que se pueden comprar.

### Sumar una inmobiliaria

1. **Reconocerla.** `npm run diagnose -- --url https://…` dice qué sistema usa y prueba un aviso, sin guardar nada.
2. **Registrarla.** `npm run source:add -- --nombre "X" --web https://…`. Si es de Lomas de Zamora, con `--market lomas`.
3. **Leerla.** Si el sistema es conocido, `npm run scrape -- --source <id>`. No hace falta programar nada.
4. **Publicar el cambio.** `npm run directorio` actualiza `INMOBILIARIAS.md`, y `data/fuentes.json` ya la incluye.

Si el sistema no se reconoce, queda en la cola con el motivo. Hay dos caminos: cargar sus avisos con ayuda (ver [Pedir una lectura asistida](#pedir-una-lectura-asistida)) o escribir un adaptador.

### Escribir un adaptador

Un adaptador enseña a leer un sistema, no una inmobiliaria: con el de BuscadorProp se leen más de 50 webs. Es un archivo en `src/scrape/adaptadores/` que cumple el tipo `Adaptador` de `src/scrape/tipos.ts`: reconoce la web, recorre el listado y lee cada ficha. Se agrega a la lista de `index.ts`.

El resto ya está resuelto: ritmo, `robots.txt`, reanudar, vincular con casas conocidas, criterios y repetidas. `gamba.ts` es un ejemplo corto y `tests/scrape-propias.test.ts` muestra cómo probarlo sin usar la red.

Reglas: leer solo páginas públicas, no esquivar bloqueos, y avisar con `CambioDeFormato` si la web cambió en vez de devolver cero avisos.

### Directorio

La pantalla "Inmobiliarias" muestra cada una con su situación, el motivo, la última corrida y las observaciones:

| Situación | Qué significa |
|---|---|
| Al día | La última corrida leyó todo el listado |
| Parcial | Se leyó una parte; el motivo dice cuál falta |
| Por Zonaprop | No tiene catálogo propio: sus avisos salen del portal |
| Cargada con ayuda | Sus avisos se cargaron desde la cola |
| Lista para leer | Hay adaptador, pero todavía no se corrió |
| Necesita revisión | El código no la puede leer; queda para resolver con IA o a mano |
| Sin acceso | La web rechazó el pedido |
| Sin catálogo | No se le conoce una web con avisos |

### Bloqueos

Se hace un pedido por vez, con pausa, respetando `robots.txt` y sin hacerse pasar por un navegador. Si una web pide una verificación o rechaza el acceso, la corrida se corta y hay que esperar una hora para volver a intentar. No se esquiva el bloqueo.

Para Zonaprop hay una alternativa: abrir la búsqueda en tu navegador, guardar las páginas como HTML en una carpeta y cargarlas con:

```bash
npm run scrape -- --source zonaprop --archivos <carpeta>
```

## Casas repetidas

La misma casa puede estar publicada por varias inmobiliarias. Se unen solas únicamente cuando la dirección y los demás datos coinciden sin dudas, o cuando el aviso tiene el mismo texto, precio y superficie. Si hay dudas, el par queda en la pantalla "Repetidas" para que decidas "Es la misma casa" o "Son distintas". Primero se ven los pares con alguna casa que todavía puede servirte; los demás se muestran con una casilla.

Unir no borra nada: cada casa conserva su ficha, sus notas y sus avisos, y se puede deshacer. En el catálogo se ve una sola por grupo; si desmarcás "Ocultar duplicados", se ven todas. La ficha junta los avisos y el historial de precio del grupo.

Tus decisiones mandan sobre las uniones automáticas y se copian en `data/user/duplicados.json`.

## Mapa y precisión

"Ampliar mapa" lo lleva a toda la ventana. Los filtros y la ficha se apoyan encima, y "Volver a la lista" o Esc lo achican.

El mapa base es OpenStreetMap, servido por OpenFreeMap. Necesita internet; la lista y las fichas no.

| Ubicación | Qué significa | En el mapa |
|---|---|---|
| Punto del aviso | Coordenadas publicadas y dirección con altura | Punto lleno |
| Punto del aviso, altura aproximada | Coordenadas publicadas, pero la dirección dice "al 1800", "Pico 3400" o una esquina | Aro |
| Por dirección | Calle y altura geocodificadas | Punto lleno |
| Cuadra aproximada | Geocodificada con altura redonda o esquina | Aro |
| Solo zona | Sin calle ubicable: se usa el centro de la zona | Círculo tenue |
| Sin ubicar | No se encontró un punto creíble | Solo en la lista |

Al elegir una casa aproximada, el mapa dibuja el área donde puede estar.

`npm run geocode` consulta primero Nominatim, con una pausa mayor a un segundo entre pedidos. Si no encuentra la puerta, prueba con Georef, el servicio oficial de datos.gob.ar. Se descarta todo resultado fuera del partido o a más de 3,5 km del centro de la zona publicada. Solo se envía la dirección del aviso.

## Privacidad y GitHub

El repositorio público tiene el código, las pruebas, el directorio de inmobiliarias y esta guía. La base, la planilla, las notas, las casas y las páginas bajadas quedan en la máquina de cada uno.

`npm run publicar` arma la versión pública a partir del último commit, sin esos archivos ni su historial, y la sube. Si encuentra datos personales en un archivo publicable, se corta. Con `--sin-subir` solo la prepara.

Si trabajás con datos propios versionados en `main`, no subas esa rama con `git push` ni con GitHub Desktop: usá siempre `npm run publicar`.
