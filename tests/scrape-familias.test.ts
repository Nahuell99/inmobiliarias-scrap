import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { argencasas, categoriasDelMapa, claveArgencasas, leerFichaArgencasas, leerListadoArgencasas } from "../src/scrape/adaptadores/argencasas.js";
import { claveBrick, leerFichaBrick, leerListadoBrick } from "../src/scrape/adaptadores/brick.js";
import { claveHouzez, houzez, leerFichaHouzez, leerListadoHouzez } from "../src/scrape/adaptadores/houzez.js";
import { claveDeUrl } from "../src/scrape/adaptadores/index.js";
import { claveMapaprop, leerFichaMapaprop, leerListadoMapaprop } from "../src/scrape/adaptadores/mapaprop.js";
import { claveRamallo, leerFichaRamallo, leerListadoRamallo } from "../src/scrape/adaptadores/ramallo.js";
import { leerFichaTokko, leerListadoTokko, tokko } from "../src/scrape/adaptadores/tokko.js";
import { Cliente, RespuestaInvalida } from "../src/scrape/cliente.js";
import type { Raw } from "../src/scrape/raw.js";
import { avisoSchema, CambioDeFormato, type Adaptador, type Aviso } from "../src/scrape/tipos.js";

const FUENTE = { id: "x", nombre: "X", web: "https://www.x.com.ar/inicio" };
const sinRaw = { leer: () => null, guardar: () => "ref" } as unknown as Raw;

/** Un sitio de mentira: lo que no está responde 404. */
function sitio(paginas: Record<string, string | Response>) {
  const pedidas: string[] = [];
  const cliente = new Cliente({
    raw: sinRaw, pausaMs: 0, dormir: async () => {},
    fetch: (async (url: string) => {
      const ruta = url.replace("https://www.x.com.ar", "");
      if (ruta !== "/robots.txt") pedidas.push(ruta);
      const pagina = paginas[ruta];
      return pagina === undefined ? new Response("no está", { status: 404 }) : typeof pagina === "string" ? new Response(pagina) : pagina;
    }) as unknown as typeof fetch,
  });
  return { cliente, pedidas };
}

async function leerTodo(adaptador: Adaptador, cliente: Cliente) {
  const avisos: Aviso[] = [];
  const listado = adaptador.listar(FUENTE, cliente);
  for (;;) {
    const paso = await listado.next();
    if (paso.done) return { avisos, cobertura: paso.value };
    avisos.push(...paso.value.avisos.map((aviso) => avisoSchema.parse(aviso)));
  }
}

describe("Tokko", () => {
  const tarjeta = (id: number, titulo = "Casa en Venta en Lanús Oeste, Lanús", precio = "USD98.000") =>
    `<li prop-id="${id}"><a href="/p/${id}-Casa-en-Venta"><div class="prop-data2"><div>3</div><img src="/tfw/img/prop-icons/dormitorios.1.png"></div>
     <div class="prop-desc-tipo-ub">${titulo}</div><div class="prop-desc-dir">MORENO al 3500</div></a>
     <div class="prop-valor-nro"> ${precio} <div class='codref'>RHO${id}</div></div></li>`;

  // El código de la primera página nombra la marca del final, aunque haya más páginas.
  const guion = `<script>if(result.indexOf("--NoMoreProperties--") != -1){ must_get_next_page = false; }</script>`;

  it("recorre casas y PH hasta que el sitio avisa que no hay más", async () => {
    const { cliente, pedidas } = sitio({
      "/Casas": `<h1 class="resultadosB">Casas</h1>${tarjeta(1)}${tarjeta(2, "Casa en Alquiler en Gerli, Avellaneda", "$900.000")}${guion}`,
      "/Casas?o=2,2&p=2": `${tarjeta(3)}--NoMoreProperties--`,
      "/PHs": `<h1 class="resultadosB">PHs</h1>${tarjeta(4, "PH en Venta en Lanús Este, Lanús")}${guion}`,
      "/PHs?o=2,2&p=2": "--NoMoreProperties--",
    });
    const { avisos, cobertura } = await leerTodo(tokko, cliente);
    expect(cobertura).toEqual({ completa: true });
    expect(pedidas).toHaveLength(4);
    expect(avisos.map((aviso) => aviso.clave)).toEqual(["x.com.ar:1", "x.com.ar:2", "x.com.ar:3", "x.com.ar:4"]);
    expect(avisos[0]).toMatchObject({ operacion: "venta", tipo: "Casa", precio: 98000, zona: "Lanús Oeste", partido: "Lanús", dormitorios: 3, ambientes: null });
    // Gerli está repartida entre dos partidos: manda el que nombra el aviso.
    expect(avisos[1]).toMatchObject({ operacion: "alquiler", precio: null, zona: "Gerli", partido: "Avellaneda" });
  });

  const ficha = (superficies: string) => `<meta property="og:title" content="Casa en Venta en Gerli - MORENO al 3500">
    <div class="ficha_detalle_item"><b>Dirección</b><br>MORENO al 3500</div><div class="ficha_detalle_item"><b>Ubicación</b><br>Gerli</div>
    <div class="ficha_detalle_item"><b>Tipo de Propiedad</b><br>Casa</div><div class='operation-val op-venta'><span>USD90.000</span></div>
    <ul id="lista_informacion_basica"><li>Ambientes : 2</li><li>Baños : 1</li><li>Antigüedad : 56 Años</li><li>Condición: Bueno</li><li>Crédito: Apto crédito</li></ul>
    <ul id="lista_superficies">${superficies}</ul>
    <div id="prop-desc">&lt;div&gt;Casa con patio&lt;/div&gt;&lt;div&gt;Lote propio&amp;nbsp;&lt;/div&gt;</div><script>new google.maps.LatLng(-34.67, -58.42)</script>`;

  it("lee la ficha y no confunde lo construido con lo cubierto", () => {
    const leer = (superficies: string) => avisoSchema.parse(leerFichaTokko(ficha(superficies), "https://x.com.ar/p/1-Casa", "X"));
    expect(leer("<li>Terreno: 206.4 m²</li><li>Descubierta: 94.8 m²</li><li>Total Construido: 111.4 m²</li>")).toMatchObject({
      precio: 90000, tipo: "Casa", ambientes: 2, antiguedad: 56, estado: "Bueno", aptoCredito: "Sí", descripcion: "Casa con patio\nLote propio",
      m2Cubiertos: 111.4, m2Terreno: 206.4, m2Libres: 95, lat: -34.67, partido: null, ficha: true,
    });
    // Acá el total incluye el patio: no se puede saber cuánto es cubierto.
    expect(leer("<li>Terreno: 200 m²</li><li>Descubierta: 90 m²</li><li>Total Construido: 200 m²</li>").m2Cubiertos).toBeNull();
    expect(() => leerFichaTokko("<html></html>", "https://x.com.ar/p/1-Casa", "X")).toThrow(CambioDeFormato);
  });

  it("solo reconoce sitios de la plataforma, no los que enlazan fotos", () => {
    const foto = '<img src="https://static.tokkobroker.com/pictures/1.jpg">';
    expect(tokko.detectar({ url: "https://x.com", html: foto })).toBe(0);
    expect(tokko.detectar({ url: "https://x.com", html: `${foto}<a href="/p/12-Casa">` })).toBe(1);
    expect(leerListadoTokko("<html></html>", "https://x.com", "X")).toEqual([]);
  });
});

describe("Argencasas", () => {
  const tarjeta = (n: number) => `<section id="256-${n}" class="card"><a href="/propiedad-casa-venta-lanus-este-256-${n}">Ver</a>
    <figcaption>Casa venta Lanus Este</figcaption><direccion>EVA PERON al 1400</direccion>
    <div class="name-icon"><span>dormitorios</span><div><span>6</span></div></div><section class="price"><span>u$s 300.000</span></section></section>`;
  const mapa = (...rutas: string[]) => rutas.map((ruta) => `<loc>https://www.x.com.ar/${ruta}</loc>`).join("");

  it("lee las categorías del mapa comprimido y avisa si alguna quedó cortada", async () => {
    const corta = sitio({
      "/sitemap.xml.gz": new Response(gzipSync(mapa("", "casas-venta-lanus", "locales-venta-lanus", "casas-alquiler-lanus", "ph-venta-lanus"))),
      "/casas-venta-lanus": `argencasas${tarjeta(1)}${tarjeta(2)}`,
    });
    const { avisos, cobertura } = await leerTodo(argencasas, corta.cliente);
    expect(corta.pedidas).toEqual(["/sitemap.xml.gz", "/casas-venta-lanus-partido", "/ph-venta-lanus-partido", "/casas-venta-lanus", "/ph-venta-lanus"]);
    expect(cobertura.completa).toBe(true);
    expect(avisos[0]).toMatchObject({ clave: "x.com.ar:256-1", tipo: "Casa", precio: 300000, zona: "Lanús Este", partido: "Lanús", dormitorios: 6 });

    const larga = sitio({ "/casas-venta-lanus-partido": `argencasas${Array.from({ length: 12 }, (_, i) => tarjeta(i + 1)).join("")}` });
    expect((await leerTodo(argencasas, larga.cliente)).cobertura).toMatchObject({ completa: false, motivo: expect.stringMatching(/robots/) });
  });

  it("lee la plantilla de filas y sabe cuándo entró todo", async () => {
    const fila = (n: number) => `<div id="211-${n}" class="row"><div class="kol-s-4 imagen"><a href="/propiedad-casa-venta-lanus-oeste-211-${n}"></a><div class="precio">u$s 250.000</div></div>
      <div class="kol-s-8"><div class="titulo_ficha"><a href="/propiedad-casa-venta-lanus-oeste-211-${n}"><p>Casa venta Lanus Oeste</p></a></div><div class="direccion">Hector Noya al 2800 - Lanus Oeste</div>
      <div class="variables">4 ambientes, 3 dormitorios, 2 baños, 1 piso, lote de 8.66 X 26.00, total 225 m&sup2;, cubierta 100 m&sup2;, libre 125 m&sup2;</div></div></div>`;
    const pagina = (total: number) => `argencasas<h1 class="title-result">\n ${total} Casas en venta en Lanus, GBA Sur</h1>${Array.from({ length: 12 }, (_, i) => fila(i + 1)).join("")}`;
    const { avisos, cobertura } = await leerTodo(argencasas, sitio({ "/casas-venta-lanus-partido": pagina(12) }).cliente);
    expect(cobertura).toEqual({ completa: true });
    expect(avisos).toHaveLength(12);
    expect(avisos[0]).toMatchObject({
      clave: "x.com.ar:211-1", operacion: "venta", tipo: "Casa", precio: 250000, direccion: "Hector Noya al 2800", zona: "Lanús Oeste", partido: "Lanús",
      ambientes: 4, dormitorios: 3, banos: 2, m2Cubiertos: 100, m2Terreno: 225, m2Libres: 125,
    });
    expect((await leerTodo(argencasas, sitio({ "/casas-venta-lanus-partido": pagina(19) }).cliente)).cobertura.completa).toBe(false);
    // Una tercera plantilla no puede pasar por "no hay avisos".
    expect(() => leerListadoArgencasas('argencasas<a href="/propiedad-casa-venta-gerli-1-2">Casa</a>', "https://x.com", "X")).toThrow(CambioDeFormato);
  });

  it("elige solo viviendas en venta", () => {
    expect(categoriasDelMapa(mapa("casas-venta-lanus", "departamentos-venta-lanus", "galpones-venta-lanus", "ph-alquiler-lanus", "ph-venta-gerli", "casas-venta-quilmes"))).toEqual([
      "https://www.x.com.ar/casas-venta-lanus", "https://www.x.com.ar/ph-venta-gerli",
    ]);
    expect(() => leerListadoArgencasas("<html></html>", "https://x.com", "X")).toThrow(CambioDeFormato);
  });

  it("lee la ficha", () => {
    const par = (valor: string, nombre: string) => `<ul><li class="cantidad">${valor}</li><li class="nombre">${nombre}</li></ul>`;
    const html = `<h1>Casa venta Gerli</h1>${par("3", "Ambientes")}${par("68 m&sup2;", "Sup Cubierta")}${par("300 m&sup2;", "Sup Total")}${par("60", "Años")}${par("No", "Cochera")}${par("Bueno", "Estado")}${par("&nbsp;", "Apto crédito")}
      <article class="observaciones"><h2>Casa</h2><p>Lote propio</p></article><a href="/casas-venta-avellaneda-partido"></a>
      <script>latitud=-34.73, longitud=-58.36</script><script type="application/ld+json">{"@type": "RealEstateListing", "offers": {"price": "85000", "priceCurrency": "USD"}, "address": {"streetAddress": "BERON al 4100"}}</script>`;
    expect(avisoSchema.parse(leerFichaArgencasas(html, "https://x.com.ar/propiedad-casa-venta-gerli-256-3210", "X"))).toMatchObject({
      operacion: "venta", precio: 85000, direccion: "BERON al 4100", zona: "Gerli", partido: "avellaneda", m2Cubiertos: 68, m2Terreno: 300, m2Libres: 232,
      antiguedad: 60, cochera: null, estado: "Bueno", aptoCredito: "Sí", descripcion: "Lote propio", lat: -34.73, ficha: true,
    });
  });
});

describe("webs propias", () => {
  it("Houzez: sigue las páginas que el sitio enlaza", async () => {
    const tarjeta = (id: number) => `<div class="item-listing-wrap"><a class="label-status">En venta</a><h2 class="item-title"><a href="https://www.x.com.ar/propiedad/${id}_casa/">Casa</a></h2>
      <li class="item-price">USD 79.000</li><address class="item-address">Basavilbaso 279, Gerli, Lanús</address><li class="h-beds"><span class="hz-figure">4</span></li><li class="h-type"><span>Casas</span></li></div>`;
    const { cliente, pedidas } = sitio({
      "/tipo-propiedad/casa/": `${tarjeta(1)}<a href="/tipo-propiedad/casa/page/2/">2</a>`,
      "/tipo-propiedad/casa/page/2/": tarjeta(2),
    });
    const { avisos, cobertura } = await leerTodo(houzez, cliente);
    expect([avisos.length, cobertura.completa, pedidas.length]).toEqual([2, true, 3]);
    expect(avisos[0]).toMatchObject({ clave: "x.com.ar:1", direccion: "Basavilbaso 279", zona: "Gerli", partido: "Lanús", precio: 79000, dormitorios: 4 });
    expect(leerListadoHouzez("<html></html>", "https://x.com", "X")).toEqual([]);
  });

  it("Houzez: lee la ficha", () => {
    const fila = (nombre: string, valor: string) => `<li><strong>${nombre}</strong> <span>${valor}</span></li>`;
    const html = `<h1>Casa</h1><div class="detail-wrap"><ul>${fila("Precio:", "USD 105.000")}${fila("Sup. cubierta:", "90.00 m²")}${fila("Sup. total:", "285.00 m²")}${fila("Baño:", "1")}${fila("Tipo:", "Casas")}${fila("Estado:", "En venta")}</ul></div>
      <div class="property-address-wrap"><a href="https://maps.google.com/?q=-34.70,-58.37"></a><ul>${fila("Dirección", "Pringles 1870")}${fila("Ciudad", "Lanús")}${fila("Localidad o barrio", "Lanús Este")}</ul></div>`;
    expect(avisoSchema.parse(leerFichaHouzez(html, "https://x.com.ar/propiedad/21_a/", "X"))).toMatchObject({
      precio: 105000, m2Cubiertos: 90, m2Terreno: 285, m2Libres: 195, banos: 1, zona: "Lanús Este", partido: "Lanús", lat: -34.7,
    });
  });

  it("Mapaprop: toma la zona del primer marcador y ve lo vendido", () => {
    const ruta = "/propiedad/venta-de-casa-en-gerli-lanus-buenos-aires-3205-26";
    const marcador = (titulo: string) => `markers.push({ lat: -34.70, lng: -58.39, title: "${titulo}", image: "a", link: "${ruta}" })`;
    const html = `<div class="searchpage-results"><script>${marcador("Venta de Casa en Gerli, Lanús, Buenos Aires, Argentina, ")}</script>
      <div class="searchpage-item"><div class="searchpage-item-status search-item-sold"></div><div class="title"><a href="${ruta}">Casa</a></div>
      <div class="description"><strong>IBERLUCEA 2900</strong> | <strong>Dormitorios: 2</strong></div><div class="price">USD 147000</div></div></div><script>${marcador("Destacada")}</script>`;
    expect(leerListadoMapaprop(html, "https://x.com.ar", "X").map((aviso) => avisoSchema.parse(aviso))).toEqual([
      expect.objectContaining({ clave: "x.com.ar:3205-26", tipo: "Casa", zona: "Gerli", partido: "Lanús", direccion: "IBERLUCEA 2900", dormitorios: 2, precio: 147000, reservada: "Vendida", lat: -34.7 }),
    ]);
    const ficha = `<div class="page-property"><h1>Casa</h1><h2><span>USD 68000</span> | VIRGILIO 2018 (CP 1822)</h2></div><div id="details"><table>
      <tr><td class="bold">Antig&uuml;edad:</td><td>30 años</td></tr><tr><td class="bold">Superficie cubierta:</td><td>98 m²</td></tr><tr><td class="bold">Superficie total:</td><td>128 m²</td></tr></table></div>`;
    expect(avisoSchema.parse(leerFichaMapaprop(ficha, `https://x.com.ar${ruta}`, "X"))).toMatchObject({ precio: 68000, direccion: "VIRGILIO 2018", antiguedad: 30, m2Libres: 30 });
  });

  it("Ramallo y Brick", () => {
    const sitioRamallo = "https://ramallopropiedades.com.ar/propiedades/";
    const lista = `<a class="card" href="/propiedades/ph-cabrera-318-lanus-705423/" data-tipo="PH" data-op="Venta"><span class="tag alt">Apto crédito</span><span class="precio">USD 125.000</span>
      <span class="dir">Cabrera 318, Lanús Oeste</span><div class="meta">3 dorm · 2 baños</div></a>`;
    expect(leerListadoRamallo(lista, sitioRamallo, "X").map((aviso) => avisoSchema.parse(aviso))[0]).toMatchObject({
      clave: "ramallopropiedades.com.ar:705423", tipo: "PH", precio: 125000, direccion: "Cabrera 318", partido: "Lanús", dormitorios: 3, aptoCredito: "Sí",
    });
    expect(() => leerListadoRamallo("<html></html>", sitioRamallo, "X")).toThrow(CambioDeFormato);
    const ld = (datos: object) => `<script type="application/ld+json">${JSON.stringify(datos)}</script>`;
    const ficha = `<div class="cifras"><div><strong>60 m²</strong><span>cubiertos</span></div><div><strong>99 m²</strong><span>totales</span></div></div><dl class="dl"><div><dt>Tipo</dt><dd>PH</dd></div></dl>
      ${ld({ "@type": "RealEstateListing", offers: { price: "40000", priceCurrency: "USD" }, address: { streetAddress: "Hernandarias 3629", addressLocality: "Lanús Oeste" } })}`;
    expect(avisoSchema.parse(leerFichaRamallo(ficha, `${sitioRamallo}ph-hernandarias-679708/`, "X"))).toMatchObject({ tipo: "PH", precio: 40000, m2Libres: 39 });

    const tarjeta = `<h1>1 Propiedades en venta en LANUS</h1><div><a href="/propiedades/1039-ph-en-venta-en-lanus-este"></a><p>Venta PH en Venta en LANUS ESTE / LANUS TUCUMAN al 2700 3 amb 2 dorm 1 baños 130 m² U$S 147.000.-</p></div>`;
    const { avisos, total } = leerListadoBrick(tarjeta, "https://brick.com.ar", "X");
    expect(total).toBe(1);
    expect(avisoSchema.parse(avisos[0])).toMatchObject({ clave: "brick.com.ar:1039", tipo: "PH", precio: 147000, zona: "Lanús Este", partido: "Lanús", ambientes: 3 });
    const producto = `<div>CASA EN LOTE PROPIO con jardín y mucho más</div>${ld({ "@type": "Product", description: "CASA EN LOTE PROPIO con jardín...", offers: { price: 169000, priceCurrency: "USD" }, additionalProperty: [{ name: "SuperficieTotal", value: 515 }] })}`;
    expect(avisoSchema.parse(leerFichaBrick(producto, "https://brick.com.ar/propiedades/1030-casa-en-venta-en-lanus-este", "X"))).toMatchObject({
      tipo: "Casa", precio: 169000, m2Terreno: 515, descripcion: "CASA EN LOTE PROPIO con jardín y mucho más",
    });
  });
});

it("cada URL tiene una sola identidad posible", () => {
  expect(claveDeUrl("https://www.x.com.ar/p/12-Casa-en-Venta")).toBe("x.com.ar:12");
  expect(claveDeUrl("https://www.x.com.ar/propiedad-casa-para-2-familias-venta-lanus-269-581")).toBe("x.com.ar:269-581");
  expect(claveArgencasas("https://x.com.ar/casas-venta-lanus")).toBeNull();
  expect(claveHouzez("https://x.com.ar/propiedad/123")).toBeNull();
  expect(claveMapaprop("https://x.com.ar/propiedad/123")).toBeNull();
  expect(claveRamallo("https://otra.com.ar/propiedades/ph-1-705423/")).toBeNull();
  expect(claveBrick("https://otra.com.ar/propiedades/1039-ph")).toBeNull();
});

it("una ficha que manda a la portada es un aviso que ya no está", async () => {
  const mudada = new Response("portada");
  Object.defineProperty(mudada, "url", { value: "https://www.x.com.ar/" });
  const { cliente } = sitio({ "/p/9-Casa": mudada });
  await expect(cliente.get("https://www.x.com.ar/p/9-Casa")).rejects.toMatchObject({ status: 404 } satisfies Partial<RespuestaInvalida>);
});
