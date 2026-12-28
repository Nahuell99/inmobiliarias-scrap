import { describe, expect, it } from "vitest";
import { fuentesConProblemas, type FuenteLeida, type ResumenActualizacion } from "../src/domain/actualizacion.js";
import { sourceSchema } from "../src/domain/schema.js";
import { leerListadoCampisi } from "../src/scrape/adaptadores/campisi.js";
import { leerFichaGamba, leerListadoGamba } from "../src/scrape/adaptadores/gamba.js";
import { ADAPTADORES, claveDeUrl } from "../src/scrape/adaptadores/index.js";
import { claveTecnogestion, leerFichaTecnogestion, tecnogestion, viviendasEnVenta } from "../src/scrape/adaptadores/tecnogestion.js";
import { leerFichaTokko, leerListadoTokko } from "../src/scrape/adaptadores/tokko.js";
import { Cliente } from "../src/scrape/cliente.js";
import { textoPlano } from "../src/scrape/normalizar.js";
import type { Raw } from "../src/scrape/raw.js";
import { avisoSchema, CambioDeFormato, type Aviso } from "../src/scrape/tipos.js";

describe("Tokko, las otras dos plantillas", () => {
  const foto = (texto: string) => `<img alt="Foto ${texto}" src="a.jpg">`;

  it("lee las tarjetas en div", () => {
    const html = `<div prop-id="7"><a class="item" href="/p/7-PH-en-Venta">${foto("PH en Venta en Lanús Este, Lanús Bouchard al 1900")}<span class="fp_price"><p>USD67.000</p></span>
      <p class="card-address"> Bouchard al 1900</p><ul class="prop_details"><li>Ambientes: 4</li></ul></a></div>`;
    expect(leerListadoTokko(html, "https://x.com/PHs", "X").map((aviso) => avisoSchema.parse(aviso))).toMatchObject([
      { clave: "x.com:7", operacion: "venta", tipo: "PH", precio: 67000, direccion: "Bouchard al 1900", zona: "Lanús Este", partido: "Lanús", ambientes: 4 },
    ]);
  });

  it("lee las tarjetas que son el link", () => {
    const html = `<a href="/p/8-Casa-en-Venta" prop-id="8">${foto("Casa en Venta en Lanús Oeste, Lanús Udaondo 1986")}<div class="prop_op">VENTA USD50.000</div>
      <div class="prop_dir">Lanús Oeste, Lanús | Udaondo 1986</div><div class="prop_dato">Dormitorios: 2</div><div class="prop_dato">Baños: 1</div></a>`;
    expect(leerListadoTokko(html, "https://x.com/Casas", "X")).toMatchObject([
      { clave: "x.com:8", tipo: "Casa", precio: 50000, direccion: "Udaondo 1986", zona: "Lanús Oeste", dormitorios: 2, banos: 1 },
    ]);
  });

  it("lee la ficha con los datos en dos listas", () => {
    const par = (nombre: string, valor: string) => `<div><ul><li><p>${nombre}:</p></li></ul><ul><li><p>${valor}</p></li></ul></div>`;
    const html = `<div class="single_property_title"><span class="prop-ref-code">LHO7 | Casa</span><h2>Casa</h2><p>JUNCAL 1183 | Lanús Este | Lanús</p></div>
      <div class="prop-detail-prices"><p><span class="prop-detail-op-tag">Venta</span><span class="price-number">USD 130.000</span></p></div>
      <div class="prop-list-title-value"><div class="row">${par("Terreno", "166 m²")}${par("Cubierta", "141 m²")}${par("Baños", "1")}${par("Crédito", "No especificado")}</div></div><div class="full-description">Lote propio</div>`;
    expect(avisoSchema.parse(leerFichaTokko(html, "https://x.com/p/7-Casa", "X"))).toMatchObject({
      tipo: "Casa", precio: 130000, direccion: "JUNCAL 1183", zona: "Lanús Este", m2Cubiertos: 141, m2Terreno: 166, m2Libres: 25, banos: 1,
      aptoCredito: null, descripcion: "Lote propio", ficha: true,
    });
  });
});

describe("Tecnogestión", () => {
  const ruta = (id: number, zona = "lanus-oeste-lanus", tipo = "casa-chalet") => `/inmueble/${tipo}-venta-3-ambientes-${zona}-gba-zona-sur-lp${id}`;
  const ficha = (parecidas = "") => `<input id="hdnLatitud" value="-34.73"><input id="hdnLongitud" value="-58.41"><ul class="overviewList"><li>Producto <span>Casa Chalet</span></li><li>Operación <span>Venta</span></li>
    <li>Barrio <span>Lan&#250;s Oeste</span></li><li>Baños <span>1</span></li><li>Sup. Cubierta <span>80,00 m2</span></li><li>Sup. Propia <span>150,00 m2</span></li></ul>
    <div class="contenido-inmueble"><p class="price">U$S 125.000</p><h1 class="direccion"> WARNES 1700 </h1><p class="contenido-observaciones">Lote propio</p><h5>Terraza</h5><h5>Expensas: 0</h5></div>${parecidas}`;

  it("lee la ficha", () => {
    expect(avisoSchema.parse(leerFichaTecnogestion(ficha(), `https://www.x.com.ar${ruta(854438)}`, "X"))).toMatchObject({
      clave: "x.com.ar:854438", operacion: "venta", tipo: "Chalet", precio: 125000, direccion: "WARNES 1700", zona: "Lanús Oeste", partido: "Lanús",
      m2Cubiertos: 80, m2Terreno: 150, m2Libres: 70, banos: 1, detalles: "Terraza", lat: -34.73,
    });
    expect(() => leerFichaTecnogestion("<html></html>", `https://www.x.com.ar${ruta(854438)}`, "X")).toThrow(CambioDeFormato);
    expect(claveTecnogestion("https://x.com.ar/busqueda/todo/venta/")).toBeNull();
  });

  it("solo abre viviendas en venta de los partidos que se siguen", () => {
    const html = [ruta(1001), ruta(1002, "banfield-lomas-de-zamora"), ruta(1003, "quilmes-quilmes"), ruta(1004, "lanus-oeste-lanus", "terreno-lote"), ruta(1005).replace("venta", "alquiler")]
      .map((href) => `<a href="${href}"></a>`).join("");
    expect(viviendasEnVenta(html, "https://x").map((url) => url.slice(-4))).toEqual(["1001", "1002"]);
  });

  it("llega por las fichas parecidas a lo que el listado no muestra", async () => {
    const cliente = new Cliente({
      raw: { leer: () => null, guardar: () => "ref" } as unknown as Raw, pausaMs: 0, dormir: async () => {},
      fetch: (async (url: string) => {
        if (url.endsWith("robots.txt")) return new Response("", { status: 404 });
        if (url.includes("/busqueda/")) return new Response(`<div id="CargarMasListado"></div><a href="${ruta(1001)}"></a>`);
        return new Response(ficha(url.endsWith("1001") ? `<a href="${ruta(1002)}"></a>` : `<a href="${ruta(1001)}"></a>`));
      }) as unknown as typeof fetch,
    });
    const avisos: Aviso[] = [];
    const listado = tecnogestion.listar({ id: "x", nombre: "X", web: "https://www.x.com.ar/" }, cliente);
    let paso = await listado.next();
    for (; !paso.done; paso = await listado.next()) avisos.push(...paso.value.avisos);
    expect(avisos.map(({ idEnFuente }) => idEnFuente)).toEqual(["1001", "1002"]);
    expect(paso.value.completa).toBe(false);
    // Es así siempre: no se anuncia como un problema en cada actualización.
    const leida = { estado: "parcial", motivo: paso.value.motivo } as FuenteLeida;
    expect(fuentesConProblemas({ fuentes: [leida] } as ResumenActualizacion)).toEqual([]);
  });
});

describe("Gamba", () => {
  it("lee el catálogo y la ficha", () => {
    const url = "https://gambapropiedades.com.ar/propiedades/casa-en-venta-banfield-526.html";
    const listado = `<article class="pcard" data-op="Venta" data-tipo="Casa" data-loc="Lomas de Zamora" data-amb="4"><div class="pcard__badges">Venta Reservada</div><p class="pcard__price">USD 140.000</p>
      <p class="pcard__loc">Sucre 1639, Banfield</p><a class="pcard__link" href="propiedades/casa-en-venta-banfield-526.html"></a></article>`;
    expect(leerListadoGamba(listado, "https://gambapropiedades.com.ar/propiedades.html", "G").map((aviso) => avisoSchema.parse(aviso))).toMatchObject([
      { clave: "gambapropiedades.com.ar:526", url, tipo: "Casa", precio: 140000, direccion: "Sucre 1639", zona: "Banfield", partido: "Lomas de Zamora", reservada: "Reservada" },
    ]);
    const spec = (valor: string, nombre: string) => `<div class="spec"><span class="spec__v">${valor}</span><span class="spec__k">${nombre}</span></div>`;
    const ficha = `<div class="detail__title"><div class="chips">Venta Casa</div><p class="pcard__loc">Uriarte 800</p><p class="detail__price">USD 60.000</p></div>
      ${spec("410 m²", "Total")}${spec("100 m²", "Construida")}${spec("Casa", "Tipo")}${spec("Remedios de Escalada", "Localidad")}<div class="prose">Hermosa</div><span class="amenity">Cochera</span>`;
    expect(avisoSchema.parse(leerFichaGamba(ficha, url, "G"))).toMatchObject({
      direccion: "Uriarte 800", zona: "Remedios de Escalada", partido: "Lanús", m2Cubiertos: 100, m2Terreno: 410, m2Libres: 310, cochera: "Sí", ficha: true,
    });
    expect(() => leerListadoGamba("<html></html>", "https://gambapropiedades.com.ar/", "G")).toThrow(CambioDeFormato);
  });
});

describe("Campisi", () => {
  it("arma el link de cada aviso y no toma un departamento cargado como casa", () => {
    const item = (id: number, title: string, cambios = {}) => ({ id, title, barrio: "Lanús Oeste, Lanús", price: "USD 163.000", operacion: "Venta", type: "casa", credito: true, desc: "Lote propio", m2_totales: 300, m2_cubiertos: "200", ...cambios });
    const html = `<script>var CP_PROPS = ${JSON.stringify([item(9, "Purita 1520, Lanús Este", { barrio: "" }), item(5, "Purita 1520, Lanús Este", { barrio: "" }), item(3, "Melo 3600"), item(4, "Córdoba 1645", { desc: "Dpto. 4 ambientes, piso 9" })])};</script>`;
    const avisos = leerListadoCampisi(html, "C").map((aviso) => avisoSchema.parse(aviso));
    expect(avisos.map(({ clave, tipo, zona }) => [clave, tipo, zona])).toEqual([
      ["campisi.com.ar:melo-3600", "Casa", "Lanús Oeste"], ["campisi.com.ar:cordoba-1645", null, "Lanús Oeste"],
      ["campisi.com.ar:purita-1520-lanus-este", "Casa", "Lanús Este"], ["campisi.com.ar:purita-1520-lanus-este-2", "Casa", "Lanús Este"],
    ]);
    expect(avisos[0]).toMatchObject({ direccion: "Melo 3600", partido: "Lanús", precio: 163000, m2Libres: 100, aptoCredito: "Sí" });
    expect(claveDeUrl("https://campisi.com.ar/propiedad/melo-3600/")).toBe("campisi.com.ar:melo-3600");
    expect(() => leerListadoCampisi("<html></html>", "C")).toThrow(CambioDeFormato);
  });
});

it("traduce cualquier letra con tilde, aunque venga escapada dos veces", () => {
  expect(textoPlano("PORT&amp;Ograve;N &Aacute;rea ni&ntilde;o ping&uuml;ino &amp; 20 m&sup2; &raro;")).toBe("PORTÒN Área niño pingüino & 20 m² &raro;");
});

it("toda plataforma con adaptador se puede registrar", () => {
  for (const { id, familia = id } of ADAPTADORES) expect(sourceSchema.shape.familia.safeParse(familia).success, id).toBe(true);
});
