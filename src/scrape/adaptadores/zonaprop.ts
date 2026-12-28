import { esPartidoEntero, mercadoDe, mercadoPorId, partidoCanonico, PRINCIPAL, zonaConocida } from "../../domain/mercados.js";
import { normalizeZone } from "../../domain/normalize.js";
import { foldText } from "../../domain/text.js";
import type { Cliente } from "../cliente.js";
import {
  cantidad,
  coordenadas,
  metrosLibres,
  metrosRazonables,
  precioRazonable,
  textoPlano,
  tipoCanonico,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso, type Cobertura, type Fuente, type Tanda } from "../tipos.js";

const ORIGEN = "https://www.zonaprop.com.ar";
/** robots.txt solo permite las páginas 1 a 5 de cada búsqueda. */
const MAX_PAGINAS = 5;
const POR_PAGINA = 30;
const PRECIO_TOPE = 5_000_000;

type Lugar = { name?: string; label?: string; parent?: Lugar | null };
type Rasgo = { label?: string; value?: string | null };
type Posting = {
  postingId?: string;
  title?: string;
  url?: string;
  reserved?: boolean;
  descriptionNormalized?: string;
  priceOperationTypes?: {
    operationType?: { name?: string };
    prices?: { amount?: number; currency?: string; formattedAmount?: string }[];
  }[];
  mainFeatures?: Record<string, Rasgo>;
  flagsFeatures?: Rasgo[];
  publisher?: { name?: string };
  realEstateType?: { name?: string };
  postingLocation?: {
    address?: { name?: string; visibility?: string } | null;
    location?: Lugar | null;
    postingGeolocation?: { geolocation?: { latitude?: number; longitude?: number } | null } | null;
  };
};

export const zonaprop: Adaptador = {
  id: "zonaprop",
  nombre: "Zonaprop",
  pausaMs: 6000,
  fichas: "ninguna",
  // La planilla y Zonaprop clasifican distinto las casas y los PH: su ausencia no prueba nada.
  tiposRecorridos: [],
  detectar: ({ url }) => (/(^|\.)zonaprop\.com\.ar$/.test(new URL(url).hostname) ? 1 : 0),
  clave: claveZonaprop,
  listar,
  leerGuardada: (html) => leerListadoZonaprop(html).avisos,
  async ficha(url, _fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaZonaprop(pagina.cuerpo, url), ref: pagina.ref };
  },
};

export function claveZonaprop(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /(^|\.)zonaprop\.com\.ar$/.test(hostname) && /-(\d{6,})\.html$/.exec(pathname)?.[1];
  return id ? `zonaprop:${id}` : null;
}

/**
 * Cada búsqueda deja ver 150 avisos. Si hay más, se parte: primero por zona y
 * después por precio, con las mismas direcciones que ofrece el sitio.
 */
async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const { busqueda, zonas } = (mercadoPorId(fuente.market_id) ?? PRINCIPAL).zonaprop;
  const todas = `casas-venta-${busqueda}`;
  const vistos = new Set<string>();
  const avisar = function* (pagina: { avisos: Aviso[] }, ref: string): Generator<Tanda> {
    const nuevos = pagina.avisos.filter((aviso) => !vistos.has(aviso.clave));
    for (const aviso of nuevos) vistos.add(aviso.clave);
    yield { avisos: nuevos, ref };
  };
  const pedir = async (ruta: string) => {
    const { cuerpo, ref } = await cliente.get(`${ORIGEN}/${ruta}.html`);
    return { ref, ...leerListadoZonaprop(cuerpo) };
  };

  const general = await pedir(todas);
  yield* avisar(general, general.ref);
  if (general.total <= MAX_PAGINAS * POR_PAGINA) {
    for (let n = 2; n <= general.paginas; n += 1) {
      const pagina = await pedir(`${todas}-pagina-${n}`);
      yield* avisar(pagina, pagina.ref);
    }
    return { completa: true };
  }

  const recortadas: string[] = [];
  type Busqueda = { zona: string; min: number; max: number };
  const pendientes: Busqueda[] = zonas.length > 0
    ? zonas.map((zona) => ({ zona, min: 0, max: PRECIO_TOPE }))
    : [{ zona: busqueda, min: 0, max: puntoMedio(0, PRECIO_TOPE)! }, { zona: busqueda, min: puntoMedio(0, PRECIO_TOPE)!, max: PRECIO_TOPE }];
  while (pendientes.length > 0) {
    const { zona, min, max } = pendientes.shift()!;
    const ruta = `casas-venta-${zona}${rangoDePrecio(min, max)}`;
    const primera = await pedir(ruta);
    yield* avisar(primera, primera.ref);
    if (primera.total > MAX_PAGINAS * POR_PAGINA) {
      const medio = puntoMedio(min, max);
      if (medio !== null) {
        pendientes.unshift({ zona, min, max: medio }, { zona, min: medio, max });
        continue;
      }
      recortadas.push(`${ruta} (${primera.total})`);
    }
    for (let n = 2; n <= Math.min(primera.paginas, MAX_PAGINAS); n += 1) {
      const pagina = await pedir(`${ruta}-pagina-${n}`);
      yield* avisar(pagina, pagina.ref);
    }
  }
  // Partir por precio deja afuera los avisos sin precio, y mientras se lee entran y salen avisos.
  const falta = general.total - vistos.size;
  if (recortadas.length > 0) {
    return { completa: false, motivo: `Búsquedas con más de 150 avisos: ${recortadas.join(", ")}` };
  }
  if (falta > general.total * 0.02) {
    return {
      completa: false,
      motivo: `Zonaprop anuncia ${general.total} casas y se vieron ${vistos.size}`,
    };
  }
  return { completa: true };
}

export function rangoDePrecio(min: number, max: number): string {
  if (min === 0 && max === PRECIO_TOPE) return "";
  if (min === 0) return `-menos-${max}-dolar`;
  if (max === PRECIO_TOPE) return `-mas-${min}-dolar`;
  return `-${min}-${max}-dolar`;
}

/** Corta donde suele haber más casas. Null si el rango ya es demasiado fino. */
export function puntoMedio(min: number, max: number): number | null {
  if (min === 0 && max === PRECIO_TOPE) return 100_000;
  if (max === PRECIO_TOPE) return min * 2;
  const medio = Math.round((min + max) / 2 / 1000) * 1000;
  return medio > min && medio < max && max - min >= 2000 ? medio : null;
}

export function leerListadoZonaprop(html: string): {
  avisos: Aviso[];
  total: number;
  paginas: number;
} {
  const estado = objetoJson(html, "window.__PRELOADED_STATE__ =") as {
    listStore?: { listPostings?: Posting[]; paging?: { total?: number; totalPages?: number } };
  } | null;
  const { listPostings, paging } = estado?.listStore ?? {};
  if (!listPostings || typeof paging?.total !== "number") {
    throw new CambioDeFormato("El listado de Zonaprop no trae los datos esperados");
  }
  if (paging.total > 0 && listPostings.length === 0) {
    throw new CambioDeFormato("Zonaprop anuncia resultados pero la página vino vacía");
  }
  return {
    avisos: listPostings.flatMap((posting) => aAviso(posting) ?? []),
    total: paging.total,
    paginas: paging.totalPages ?? 1,
  };
}

function aAviso(posting: Posting): Aviso | null {
  const url = posting.url ? new URL(posting.url, ORIGEN) : null;
  if (!url) return null;
  url.search = "";
  const clave = claveZonaprop(url.href);
  if (!clave) return null;

  const rasgo = (id: string) => posting.mainFeatures?.[id]?.value ?? null;
  const operacion = posting.priceOperationTypes?.find((item) => item.operationType?.name === "Venta");
  const precio = operacion?.prices?.[0];
  const cubiertos = metrosRazonables(rasgo("CFT101"));
  const terreno = metrosRazonables(rasgo("CFT100"));
  const lugar = posting.postingLocation;
  const punto = lugar?.postingGeolocation?.geolocation;
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url: url.href,
    operacion: operacion ? "venta" : "otra",
    tipo: tipoCanonico(posting.realEstateType?.name ?? null),
    titulo: textoPlano(posting.title),
    precio: precio?.currency === "USD" ? precioRazonable(precio.amount ?? null) : null,
    moneda: precio?.currency === "USD" ? "USD" : precio?.currency ? "ARS" : null,
    precioTexto: precio?.formattedAmount ? `${precio.currency} ${precio.formattedAmount}` : null,
    direccion: textoPlano(lugar?.address?.name),
    ...ubicar(lugar?.location, lugar?.address?.name),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    ambientes: cantidad(rasgo("CFT1")),
    dormitorios: cantidad(rasgo("CFT2")),
    banos: cantidad(rasgo("CFT3")),
    cochera: cantidad(rasgo("CFT7"))?.toString() ?? null,
    antiguedad: antiguedad(rasgo("CFT5")),
    reservada: posting.reserved ? "Reservada" : null,
    aptoCredito: aptoCredito(posting.flagsFeatures),
    descripcion: textoPlano(posting.descriptionNormalized),
    ...coordenadas(punto?.latitude, punto?.longitude),
    puntoExacto: lugar?.address?.visibility === "EXACT",
    inmobiliaria: textoPlano(posting.publisher?.name),
    // La tarjeta de Zonaprop trae la descripción entera: ya vale como ficha.
    ficha: Boolean(posting.descriptionNormalized),
  };
}

function ubicar(lugar: Lugar | null | undefined, direccion: string | undefined) {
  const cadena: Lugar[] = [];
  for (let actual = lugar; actual; actual = actual.parent) cadena.push(actual);
  const partido = partidoCanonico(cadena.find((item) => item.label === "CIUDAD")?.name ?? null);
  let zona = normalizeZone(cadena[0]?.name);
  const mercado = mercadoDe(partido) ?? (zona && zonaConocida(zona)?.mercado);
  // Muchos avisos quedan en "Lanús" y aclaran la zona en la dirección.
  if (mercado && esPartidoEntero(zona, mercado.partido)) {
    const texto = foldText(direccion ?? "");
    zona = Object.keys(mercado.zonas).find((nombre) => nombre !== zona && texto.includes(foldText(nombre))) ?? zona;
  }
  return { zona, partido };
}

function aptoCredito(rasgos: Rasgo[] | undefined): "Sí" | null {
  return rasgos?.some((rasgo) => foldText(rasgo.label ?? "").startsWith("apto credito")) ? "Sí" : null;
}

function antiguedad(valor: string | null): number | null {
  const anios = valor === null ? NaN : Number(valor);
  return Number.isInteger(anios) && anios >= 0 && anios <= 200 ? anios : null;
}

export function leerFichaZonaprop(html: string, url: string): Aviso {
  const campo = (nombre: string) => objetoJson(html, `'${nombre}':`) ?? objetoJson(html, `"${nombre}":`);
  const precios = campo("pricesData") as { operationType?: { name?: string }; prices?: { amount: number; currency: string; formattedAmount?: string }[] }[] | null;
  const direccion = campo("address") as { name?: string; visibility?: string } | null;
  const descripcion = campo("description");
  if (!precios || typeof descripcion !== "string") {
    throw new CambioDeFormato("La ficha de Zonaprop no trae los datos esperados");
  }
  const secreto = (nombre: string) => {
    const valor = new RegExp(`${nombre}\\s*=\\s*"([^"]+)"`).exec(html)?.[1];
    return valor ? Buffer.from(valor, "base64").toString("utf8") : undefined;
  };
  const aviso = aAviso({
    url,
    priceOperationTypes: precios.map((item) => ({
      operationType: { name: foldText(item.operationType?.name ?? "") === "venta" ? "Venta" : "Otra" },
      prices: item.prices,
    })),
    mainFeatures: (campo("mainFeatures") ?? undefined) as Posting["mainFeatures"],
    flagsFeatures: (campo("flagsFeatures") ?? undefined) as Posting["flagsFeatures"],
    descriptionNormalized: descripcion,
    realEstateType: { name: "Casas" },
    postingLocation: {
      address: direccion,
      location: campo("location") as Lugar | null,
      postingGeolocation: {
        geolocation: { latitude: Number(secreto("mapLatOf")), longitude: Number(secreto("mapLngOf")) },
      },
    },
  });
  if (!aviso) throw new CambioDeFormato(`La URL no es una ficha de Zonaprop: ${url}`);
  return { ...aviso, ficha: true };
}

/** Recorta y lee el valor JSON que sigue a una marca dentro del HTML. */
export function objetoJson(html: string, marca: string): unknown {
  const desde = html.indexOf(marca);
  if (desde < 0) return null;
  let inicio = desde + marca.length;
  while (/\s/.test(html[inicio] ?? "")) inicio += 1;
  let nivel = 0;
  let enTexto = false;
  for (let i = inicio; i < html.length; i += 1) {
    const letra = html[i];
    if (enTexto) {
      if (letra === "\\") i += 1;
      else if (letra === '"') enTexto = false;
    } else if (letra === '"') enTexto = true;
    else if (letra === "{" || letra === "[") nivel += 1;
    else if (letra === "}" || letra === "]") nivel -= 1;
    if (nivel === 0 && !enTexto && i >= inicio) {
      if (!/[}\]"]/.test(letra)) return null;
      try {
        return JSON.parse(html.slice(inicio, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}
