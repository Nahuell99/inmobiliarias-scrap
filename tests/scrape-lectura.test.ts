import { describe, expect, it } from "vitest";
import { leerAviso, medidasDelLote } from "../src/domain/lectura.js";
import { claveBuscadorProp, leerFichaBuscadorProp, leerListadoBuscadorProp, tarjetasDeJson } from "../src/scrape/adaptadores/buscadorprop.js";
import { claveDeUrl } from "../src/scrape/adaptadores/index.js";
import { claveXintel, leerCatalogoXintel, leerFichaXintel, leerListadoXintel, xintel } from "../src/scrape/adaptadores/xintel.js";
import { leerListadoZonaprop, puntoMedio, rangoDePrecio } from "../src/scrape/adaptadores/zonaprop.js";
import { motivoDeBloqueo, RespuestaInvalida, type Cliente } from "../src/scrape/cliente.js";
import { leerRobots } from "../src/scrape/robots.js";
import { avisoSchema, CambioDeFormato } from "../src/scrape/tipos.js";

const aviso = (cambios: Partial<Parameters<typeof leerAviso>[0]>) =>
  leerAviso({ tipo: "Casa", descripcion: null, estado: null, ...cambios });

describe("lectura del texto de un aviso", () => {
  it("no confirma independencia si el texto se contradice o no dice nada", () => {
    expect(aviso({ descripcion: "Casa sobre lote propio de 8,66 x 41" }).independiente).toBe("Sí");
    expect(aviso({ descripcion: "Casa sobre lote propio, régimen de PH" }).independiente).toBe("A verificar");
    expect(aviso({ descripcion: "Linda casa" }).independiente).toBe("A verificar");
    expect(aviso({ tipo: "PH", descripcion: "Entrada y lote propio" }).independiente).toBe("No");
  });

  it('no da por habitable un "Bueno" a secas', () => {
    expect(aviso({ estado: "Bueno" }).habitable).toBe("A verificar");
    expect(aviso({ estado: "Muy bueno" }).habitable).toBe("Sí");
    expect(aviso({ estado: "Muy bueno", descripcion: "Casa a refaccionar" }).habitable).toBe("A verificar");
  });

  it("no lee al revés lo que la web dice que falta", () => {
    expect(aviso({ detalles: "Sin patio, Sin apto crédito, 1 baño" })).toMatchObject({ patio: null, aptoCredito: "No" });
    expect(aviso({ detalles: "Con patio, Con apto crédito" })).toMatchObject({ patio: "Sí", aptoCredito: "Sí" });
  });

  it("lee las medidas del lote", () => {
    expect(medidasDelLote("Lote propio de 8,66 x 41 metros")).toEqual({ texto: "8,66 x 41", m2: 355.1 });
    expect(medidasDelLote("Living de 4 x 5")).toBeNull();
  });
});

describe("identidad del aviso", () => {
  it("sale de la URL y no cambia con www ni parámetros", () => {
    expect(claveBuscadorProp("https://www.ejemplo.com.ar/propiedad/123")).toBe("ejemplo.com.ar:123");
    expect(claveBuscadorProp("https://ejemplo.com.ar/propiedad/123/")).toBe("ejemplo.com.ar:123");
    expect(claveXintel("https://www.ejemplo.com.ar/casa-en-venta-ficha-abc99")).toBe("ejemplo.com.ar:abc99");
    expect(claveDeUrl("https://www.zonaprop.com.ar/propiedades/clasificado/casa-51234567.html?n=1")).toBe("zonaprop:51234567");
  });
});

const listado = (tarjetas: string, total = "Se encontraron 1 resultados") =>
  `<p>${total}</p>${tarjetas}<script>var pageTotal = parseInt("3")</script>`;
const PLANTILLAS: Record<string, string> = {
  3: `<a class="card" href="/propiedad/7"><span class="tags__item">Venta</span><span class="tags__item">Casas</span>
      <h2 class="card__title">Casa linda</h2><p class="card__location">Falsa 123, Lanús Oeste</p>
      <span class="card__highlights__tooltip">3 Ambientes</span><p class="prices">USD 90.000</p></a>`,
  4: `<a class="prop-card" href="/propiedad/7"><ul class="categorias"><li><span>Venta</span></li><li><span>Casas</span></li></ul>
      <p class="direccion">Falsa 123, Lanús Oeste</p><p class="titulo">Casa linda</p>
      <ul class="caracteristicas"><li>3 Ambientes</li></ul><div class="precio"><span class="actual">USD 90.000</span></div></a>`,
  5: `<a class="card-prop" href="/propiedad/7"><span class="card-prop__details-item">Venta</span><span class="card-prop__details-item">Casas</span>
      <h2 class="card-prop__title">Casa linda</h2><p class="card-prop__location-text">Falsa 123, Lanús Oeste</p>
      <div class="card-prop__features"><span>3 Ambientes</span></div><p class="card-prop__price">USD 90.000</p></a>`,
};

describe("BuscadorProp", () => {
  it.each(Object.keys(PLANTILLAS))("lee la tarjeta de la plantilla %s", (plantilla) => {
    const { avisos, total, paginas } = leerListadoBuscadorProp(listado(PLANTILLAS[plantilla]), "https://www.x.com.ar/propiedades/venta", "X");
    expect([total, paginas, avisos.length]).toEqual([1, 3, 1]);
    expect(avisoSchema.parse(avisos[0])).toMatchObject({
      clave: "x.com.ar:7", operacion: "venta", tipo: "Casa", precio: 90000,
      direccion: "Falsa 123", zona: "Lanús Oeste", partido: "Lanús", ambientes: 3,
    });
  });

  it("no toma por vacía una página que no entiende", () => {
    const base = "https://x.com.ar/propiedades/venta";
    expect(leerListadoBuscadorProp(listado("", "Se encontraron <strong>0 resultados</strong>"), base, "X").total).toBe(0);
    expect(() => leerListadoBuscadorProp(listado("", "<strong>23 resultados</strong>"), base, "X")).toThrow(CambioDeFormato);
    expect(() => leerListadoBuscadorProp(listado("", "Se encontraron 5 resultados"), base, "X")).toThrow(CambioDeFormato);
    expect(() => tarjetasDeJson("<html>")).toThrow(CambioDeFormato);
  });

  it("lee la ficha aunque su JSON venga roto", () => {
    const html = `<section id="precio"><h2>Venta</h2><span class="actual">USD 90.000</span></section>
      <section id="caracteristicas"><ul><li>Casas</li><li>+4 Ambientes</li><li>2 Dormitorios en suite</li><li>3 Dormitorios</li>
      <li>Sup. cubierta 100m<sup>2</sup></li><li>Sup. total 250m<sup>2</sup></li><li>Antigüedad 38 años</li><li>Estado Bueno</li></ul></section>
      <section id="comodidades"><ul><li>Sin patio</li><li>Con apto crédito</li></ul></section>
      <div id="acercade"><h2>Acerca de la propiedad</h2><p>Casa sobre lote propio</p></div>
      <script type="application/ld+json">{"@type":"BreadcrumbList"},{"name":"Casa","description":"con
      salto","address":{"streetAddress":"Falsa 123, Lanús Este"},"geo":{"latitude":"-34.70","longitude":"-58.39"}}</script>`;
    expect(avisoSchema.parse(leerFichaBuscadorProp(html, "https://x.com.ar/propiedad/7", "X"))).toMatchObject({
      operacion: "venta", tipo: "Casa", precio: 90000, zona: "Lanús Este", ambientes: 4, dormitorios: 3,
      m2Cubiertos: 100, m2Terreno: 250, m2Libres: 150, antiguedad: 38, estado: "Bueno", aptoCredito: "Sí",
      descripcion: "Casa sobre lote propio", lat: -34.7, ficha: true,
    });
    expect(() => leerFichaBuscadorProp("<html></html>", "https://x.com.ar/propiedad/7", "X")).toThrow(CambioDeFormato);
  });
});

describe("Xintel", () => {
  const base = "https://www.y.com.ar/casas-en-venta";
  it("lee el listado", () => {
    const html = `Mostrando 1 a 1 de 30<div id="grilla"><article class="tarjeta"><a class="t-link" href="/casa-ficha-abc12"></a>
      <span class="tipo">Casa en venta</span><span class="chip ubic">Lanús Oeste</span><span class="precio">USD 80.000</span>
      <span class="dir">Falsa 123</span><div class="datos"><span>3 amb</span><span>90 m² cub</span><span>200 m² tot</span></div></article></div>`;
    const { avisos, total } = leerListadoXintel(html, base, "Y");
    expect(total).toBe(30);
    expect(avisoSchema.parse(avisos[0])).toMatchObject({
      clave: "y.com.ar:abc12", idEnFuente: "ABC12", tipo: "Casa", precio: 80000, ambientes: 3, m2Libres: 110,
    });
    expect(() => leerListadoXintel("<html></html>", base, "Y")).toThrow(CambioDeFormato);
  });

  it("prefiere el catálogo del sitio, que separa las unidades de un edificio", () => {
    const unidad = (id: string) => ({ id, tipo: "PH", dir: "Falsa 123", zona: "Lanús Este", venta: { precio: 50000, mon: "USD" }, sup: 79, cub: 59, amb: 2, coch: 0, url: `ph-ficha-${id}` });
    const json = JSON.stringify({ propiedades: [unidad("abc1"), unidad("abc2"), { ...unidad("abc3"), venta: null }, { ...unidad("abc4"), tipo: "Local" }, { ...unidad("abc5"), zona: "Otras zonas" }] });
    const avisos = leerCatalogoXintel(json, "https://www.y.com.ar", "Y").map((aviso) => avisoSchema.parse(aviso));
    expect(avisos.map((aviso) => aviso.clave)).toEqual(["y.com.ar:abc1", "y.com.ar:abc2", "y.com.ar:abc5"]);
    expect(avisos[0]).toMatchObject({ tipo: "PH", partido: "Lanús", m2Libres: 20, cochera: null });
    expect(avisos[2].partido).not.toBe("Lanús");
    expect(() => leerCatalogoXintel("<html>", "https://y.com.ar", "Y")).toThrow(CambioDeFormato);
  });

  it("sin catálogo, un edificio sin abrir deja el listado incompleto", async () => {
    const html = `Mostrando 1 a 2 de 2<div id="grilla"><article class="tarjeta"><a class="t-link" href="/ph-ficha-abc12"></a></article>
      <article class="tarjeta edificio"><button class="t-link">2 unidades</button></article></div>`;
    const cliente = {
      get: async (url: string) => {
        if (url.endsWith(".json")) throw new RespuestaInvalida(404, url);
        return { url, cuerpo: html, ref: "x", deRaw: false };
      },
    } as unknown as Cliente;
    const listado = xintel.listar({ id: "y", nombre: "Y", web: "https://y.com.ar" }, cliente);
    let paso = await listado.next();
    while (!paso.done) paso = await listado.next();
    expect(paso.value).toMatchObject({ completa: false });
  });

  it("lee la ficha", () => {
    const datos = { "@type": "RealEstateListing", about: { address: { streetAddress: "Falsa 123", addressLocality: "Gerli" }, numberOfRooms: 4 }, offers: { price: 70000, priceCurrency: "USD" } };
    const html = `<h1>PH en venta</h1><div id="desc">Muy lindo</div><script type="application/ld+json">roto{</script>
      <script type="application/ld+json">${JSON.stringify(datos)}</script>`;
    expect(avisoSchema.parse(leerFichaXintel(html, "https://y.com.ar/ph-ficha-abc12", "Y"))).toMatchObject({
      tipo: "PH", operacion: "venta", precio: 70000, zona: "Gerli", ambientes: 4, descripcion: "Muy lindo", ficha: true,
    });
  });
});

describe("Zonaprop", () => {
  const pagina = (listStore: object) => `<script>window.__PRELOADED_STATE__ = ${JSON.stringify({ listStore })};</script>`;
  it("lee los avisos y su total", () => {
    const { avisos, total } = leerListadoZonaprop(pagina({
      paging: { total: 1, totalPages: 1 },
      listPostings: [{
        url: "/propiedades/clasificado/casa-51234567.html?n=2", title: "Casa; con \"comillas\" }",
        priceOperationTypes: [{ operationType: { name: "Venta" }, prices: [{ amount: 95000, currency: "USD", formattedAmount: "95.000" }] }],
        mainFeatures: { CFT100: { value: "200" }, CFT101: { value: "90" }, CFT1: { value: "3" } },
        realEstateType: { name: "Casas" }, descriptionNormalized: "Casa con jardín",
        postingLocation: { address: { name: "Falsa 100", visibility: "BLOCK" }, location: { name: "Lanús Este", label: "ZONA", parent: { name: "Lanús", label: "CIUDAD" } } },
      }],
    }));
    expect(total).toBe(1);
    expect(avisoSchema.parse(avisos[0])).toMatchObject({
      clave: "zonaprop:51234567", url: "https://www.zonaprop.com.ar/propiedades/clasificado/casa-51234567.html",
      precio: 95000, partido: "Lanús", zona: "Lanús Este", m2Libres: 110, puntoExacto: false,
    });
    expect(() => leerListadoZonaprop("<html></html>")).toThrow(CambioDeFormato);
    expect(() => leerListadoZonaprop(pagina({ paging: { total: 9 }, listPostings: [] }))).toThrow(CambioDeFormato);
  });

  it("parte los precios sin dejar huecos y termina", () => {
    const tope = 5_000_000;
    expect(rangoDePrecio(0, tope)).toBe("");
    expect(rangoDePrecio(60_000, 80_000)).toBe("-60000-80000-dolar");
    const medio = puntoMedio(0, tope)!;
    expect([rangoDePrecio(0, medio), rangoDePrecio(medio, tope)]).toEqual(["-menos-100000-dolar", "-mas-100000-dolar"]);
    let [min, max] = [0, 100_000];
    for (let corte = puntoMedio(min, max); corte !== null; corte = puntoMedio(min, max)) max = corte;
    expect(max - min).toBeLessThan(2000);
  });
});

describe("reglas de la web", () => {
  it("respeta robots.txt: grupo propio, comodines y la regla más larga", () => {
    const robots = leerRobots("User-agent: otro\nDisallow: /\n\nUser-agent: *\nDisallow: /*-orden-\nDisallow: /privado\nAllow: /privado/libre$\nCrawl-delay: 5", "catalogo");
    expect(robots.permite("https://x.com/casas")).toBe(true);
    expect(robots.permite("https://x.com/casas-orden-precio")).toBe(false);
    expect(robots.permite("https://x.com/privado/a")).toBe(false);
    expect(robots.permite("https://x.com/privado/libre")).toBe(true);
    expect(robots.esperaMs).toBe(5000);
  });

  it("reconoce un bloqueo aunque responda 200", () => {
    const sin = new Headers();
    expect(motivoDeBloqueo(200, sin, "<title>Casas</title>")).toBeNull();
    expect(motivoDeBloqueo(200, sin, "<title>Just a moment...</title>")).toMatch(/verificación/);
    expect(motivoDeBloqueo(200, new Headers({ "cf-mitigated": "challenge" }), "")).toMatch(/verificación/);
    expect(motivoDeBloqueo(429, sin, "")).toMatch(/429/);
    expect(motivoDeBloqueo(404, sin, "")).toBeNull();
  });
});
