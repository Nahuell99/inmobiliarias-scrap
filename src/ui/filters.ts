import { RESULTADOS } from "../domain/criteria";
import { principalDe } from "../domain/duplicados";
import { UBICACIONES } from "../domain/location";
import { PRINCIPAL } from "../domain/mercados";
import { fold, hasGarage } from "./format";
import type { CatalogPayload, CatalogProperty, Filters, SortKey } from "./types";

export const EMPTY_FILTERS: Filters = {
  q: "",
  partido: PRINCIPAL.partido,
  zona: "",
  resultado: "",
  precioMin: "",
  precioMax: "",
  costoMax: "",
  independiente: "",
  habitable: "",
  patio: "",
  ampliable: "",
  aptoCredito: "",
  m2CubiertosMin: "",
  m2TerrenoMin: "",
  m2LibresMin: "",
  ambientesMin: "",
  dormitoriosMin: "",
  banosMin: "",
  cochera: "",
  inmobiliaria: "",
  fuente: "",
  novedad: "",
  nivelRevision: "",
  ubicacion: "",
  rasgos: "",
  soloShortlist: false,
  soloFavoritas: false,
  ocultarDescartadas: true,
  soloVariosAvisos: false,
  ocultarDuplicados: true,
  soloDisponibles: false,
  sort: "resultado",
  dir: "asc",
};

const DIAS_RECIENTE = 7;

/** Lo que cambió desde la planilla, según los scrapes. */
export const NOVEDADES: Record<string, { label: string; cumple: (casa: CatalogProperty) => boolean }> = {
  agregadas: { label: "Encontradas por el scrape", cumple: (casa) => casa.agregadaEl !== null },
  semana: {
    label: `Encontradas en los últimos ${DIAS_RECIENTE} días`,
    cumple: (casa) =>
      casa.agregadaEl !== null && Date.now() - Date.parse(casa.agregadaEl) < DIAS_RECIENTE * 86_400_000,
  },
  bajaron: {
    label: "Bajaron de precio",
    cumple: ({ precio, precioAnterior }) => precio !== null && precioAnterior !== null && precio < precioAnterior,
  },
  publicadas: { label: "Vistas publicadas", cumple: (casa) => casa.publicada === true },
  retiradas: { label: "Ya no publicadas", cumple: (casa) => casa.publicada === false },
};

export const RESULTADO_ORDER: string[] = [...RESULTADOS];

const SORT_KEYS: SortKey[] = [
  "shortlist",
  "precio",
  "m2Cubiertos",
  "m2Terreno",
  "m2Libres",
  "direccion",
  "ubicacion",
  "resultado",
];

/** Nombre de cada filtro de texto en la URL. */
const TEXT_PARAMS = {
  q: "q",
  zona: "zona",
  resultado: "resultado",
  precioMin: "precioMin",
  precioMax: "precioMax",
  costoMax: "costoMax",
  independiente: "independiente",
  habitable: "habitable",
  patio: "patio",
  ampliable: "ampliable",
  aptoCredito: "apto",
  m2CubiertosMin: "m2c",
  m2TerrenoMin: "m2t",
  m2LibresMin: "m2l",
  ambientesMin: "amb",
  dormitoriosMin: "dorm",
  banosMin: "banos",
  cochera: "cochera",
  inmobiliaria: "inmobiliaria",
  fuente: "fuente",
  novedad: "novedad",
  nivelRevision: "nivel",
  ubicacion: "precision",
  rasgos: "con",
} as const satisfies Partial<Record<keyof Filters, string>>;

type TextKey = keyof typeof TEXT_PARAMS;
const TEXT_KEYS = Object.keys(TEXT_PARAMS) as TextKey[];

/** El catálogo abre en el partido principal. Lo que ya elegiste se ve entero. */
function defaultPartido(vistaShortlist: boolean): string {
  return vistaShortlist ? "" : EMPTY_FILTERS.partido;
}
const TODOS = "todos";

export function emptyFilters(vistaShortlist: boolean): Filters {
  return { ...EMPTY_FILTERS, partido: defaultPartido(vistaShortlist) };
}

function defaultSort(vistaShortlist: boolean): SortKey {
  return vistaShortlist ? "shortlist" : "resultado";
}

export function parseFilters(params: URLSearchParams, vistaShortlist: boolean): Filters {
  const requested = params.get("sort") as SortKey | null;
  const valid =
    requested !== null &&
    SORT_KEYS.includes(requested) &&
    (vistaShortlist || requested !== "shortlist");
  const texts = Object.fromEntries(
    TEXT_KEYS.map((key) => [key, params.get(TEXT_PARAMS[key]) ?? ""]),
  ) as Pick<Filters, TextKey>;
  const partido = params.get("partido") ?? defaultPartido(vistaShortlist);
  return {
    ...texts,
    partido: partido === TODOS ? "" : partido,
    soloShortlist: params.get("shortlist") === "1",
    soloFavoritas: params.get("favorita") === "1",
    ocultarDescartadas: params.get("descartadas") !== "0",
    soloVariosAvisos: params.get("varios") === "1",
    ocultarDuplicados: params.get("duplicadas") !== "1",
    soloDisponibles: params.get("disponibles") === "1",
    sort: valid ? requested : defaultSort(vistaShortlist),
    dir: params.get("dir") === "desc" ? "desc" : "asc",
  };
}

export function serializeFilters(
  filters: Filters,
  selectedId: number | null,
  vistaShortlist: boolean,
): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of TEXT_KEYS) if (filters[key]) params.set(TEXT_PARAMS[key], filters[key]);
  if (filters.partido !== defaultPartido(vistaShortlist)) params.set("partido", filters.partido || TODOS);
  if (filters.soloShortlist) params.set("shortlist", "1");
  if (filters.soloFavoritas) params.set("favorita", "1");
  if (!filters.ocultarDescartadas) params.set("descartadas", "0");
  if (filters.soloVariosAvisos) params.set("varios", "1");
  if (!filters.ocultarDuplicados) params.set("duplicadas", "1");
  if (filters.soloDisponibles) params.set("disponibles", "1");
  if (filters.sort !== defaultSort(vistaShortlist)) params.set("sort", filters.sort);
  if (filters.dir === "desc") params.set("dir", "desc");
  if (selectedId !== null) params.set("id", String(selectedId));
  return params;
}

/** Cuántos filtros están achicando la lista. El orden no cuenta. */
export function countActive(filters: Filters, vistaShortlist = false): number {
  const flags = ["soloShortlist", "soloFavoritas", "ocultarDescartadas", "soloVariosAvisos", "ocultarDuplicados", "soloDisponibles"] as const;
  return (
    TEXT_KEYS.filter((key) => filters[key] !== "").length +
    Number(filters.partido !== defaultPartido(vistaShortlist)) +
    flags.filter((key) => filters[key] !== EMPTY_FILTERS[key]).length
  );
}

export function applyFilters(
  properties: CatalogProperty[],
  filters: Filters,
  vistaShortlist: boolean,
  /** Las descripciones, si ya se pidieron. Solo hacen falta para buscar. */
  descripciones: Descripciones | null = null,
): CatalogProperty[] {
  const rasgos = clavesElegidas(filters);
  const words = fold(filters.q).split(" ").filter(Boolean);
  const filtered = properties.filter((property) => {
    if (vistaShortlist && !property.shortlist) return false;
    if (filters.ocultarDescartadas && property.descartada) return false;
    if (filters.soloDisponibles && noDisponible(property).length > 0) return false;
    if (filters.soloShortlist && !property.shortlist) return false;
    if (filters.soloFavoritas && !property.favorita) return false;
    if (filters.soloVariosAvisos && property.avisos < 2 && !property.duplicateGroupId) return false;
    if (filters.partido && property.partido !== filters.partido) return false;
    if (filters.zona && property.zona !== filters.zona) return false;
    if (filters.resultado && property.resultado !== filters.resultado) return false;
    if (filters.independiente && property.independiente !== filters.independiente) return false;
    if (filters.habitable && property.habitable !== filters.habitable) return false;
    if (filters.patio && property.patio !== filters.patio) return false;
    if (filters.ampliable && property.ampliable !== filters.ampliable) return false;
    if (filters.aptoCredito && property.aptoCredito !== filters.aptoCredito) return false;
    if (filters.inmobiliaria && property.inmobiliaria !== filters.inmobiliaria) return false;
    if (filters.nivelRevision && property.nivelRevision !== filters.nivelRevision) return false;
    if (filters.ubicacion && property.ubicacion !== filters.ubicacion) return false;
    if (!rasgos.every((clave) => property.rasgos[clave] === "Sí")) return false;
    if (filters.novedad && !NOVEDADES[filters.novedad]?.cumple(property)) return false;
    if (filters.fuente && !property.fuentes.includes(filters.fuente)) return false;
    if (!matchesMin(property.precio, filters.precioMin)) return false;
    if (!matchesMax(property.precio, filters.precioMax)) return false;
    if (!matchesMax(property.costoConGastos, filters.costoMax)) return false;
    if (!matchesMin(property.m2Cubiertos, filters.m2CubiertosMin)) return false;
    if (!matchesMin(property.m2Terreno, filters.m2TerrenoMin)) return false;
    if (!matchesMin(property.m2Libres, filters.m2LibresMin)) return false;
    if (!matchesMin(property.ambientes, filters.ambientesMin)) return false;
    if (!matchesMin(property.dormitorios, filters.dormitoriosMin)) return false;
    if (!matchesMin(property.banos, filters.banosMin)) return false;
    if (filters.cochera && hasGarage(property.cochera) !== (filters.cochera === "si")) return false;
    if (words.length > 0) {
      const haystack = searchText(property);
      const texto = descripciones?.get(property.id) ?? "";
      if (!words.every((word) => haystack.includes(word) || texto.includes(word))) return false;
    }
    return true;
  });

  // La shortlist la armaste vos: ahí no se esconde ninguna.
  return sortProperties(filters.ocultarDuplicados && !vistaShortlist ? unaPorGrupo(filtered) : filtered, filters);
}

export const clavesElegidas = ({ rasgos }: Pick<Filters, "rasgos">): string[] => rasgos.split(",").filter(Boolean);

/** No cambia el resultado de los criterios, pero evita consultar por una casa que ya no está. */
export function noDisponible(property: CatalogProperty): string[] {
  return [
    property.publicada === false ? "Ya no publicada" : null,
    property.otrosMotivos.includes("Vendido") ? "Vendida según el aviso" : null,
    property.alquiladaReservada,
  ].filter((motivo): motivo is string => Boolean(motivo));
}

/** Decidir si dos casas que ya no sirven son la misma no cambia nada: esos pares van aparte. */
export function paresUtiles({ properties, dudosas }: Pick<CatalogPayload, "properties" | "dudosas">): CatalogPayload["dudosas"] {
  if (dudosas.length === 0) return dudosas;
  const sirven = new Set(
    properties.filter(({ descartada, resultado }) => !descartada && EN_CARRERA.includes(resultado ?? "")).map(({ id }) => id),
  );
  return dudosas.filter(({ a, b }) => sirven.has(a) || sirven.has(b));
}
const EN_CARRERA = ["Cumple según el aviso", "Falta verificar"];

/** Se elige después de filtrar: si la principal no entra en el filtro, queda otra del grupo. */
function unaPorGrupo(properties: CatalogProperty[]): CatalogProperty[] {
  const grupos = new Map<string, CatalogProperty[]>();
  for (const property of properties) {
    if (!property.duplicateGroupId) continue;
    const grupo = grupos.get(property.duplicateGroupId);
    if (grupo) grupo.push(property);
    else grupos.set(property.duplicateGroupId, [property]);
  }
  const elegidas = new Set([...grupos.values()].map(principalDe));
  return properties.filter((property) => !property.duplicateGroupId || elegidas.has(property));
}

/** Descripción de cada casa, ya normalizada para buscar. */
export type Descripciones = ReadonlyMap<number, string>;

// Normalizar 2.000 textos en cada tecla es lo más caro del filtro.
const searchCache = new WeakMap<CatalogProperty, string>();
function searchText(property: CatalogProperty): string {
  let text = searchCache.get(property);
  if (text === undefined) {
    text = fold(
      [
        property.direccion,
        property.inmobiliaria,
        property.detalles,
        property.zona,
        property.notas,
      ]
        .filter(Boolean)
        .join(" "),
    );
    searchCache.set(property, text);
  }
  return text;
}

function sortProperties(properties: CatalogProperty[], { sort, dir }: Filters): CatalogProperty[] {
  const direction = dir === "desc" ? -1 : 1;
  return properties.sort(
    (a, b) =>
      missingLast(a, b, sort) || compareBy(a, b, sort) * direction || a.id - b.id,
  );
}

/** Un dato que falta va al final en los dos sentidos: no es ni el más barato ni el más caro. */
function missingLast(a: CatalogProperty, b: CatalogProperty, sort: SortKey): number {
  if (sort === "resultado" || sort === "shortlist" || sort === "ubicacion") return 0;
  return Number(a[sort] === null) - Number(b[sort] === null);
}

const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

function compareBy(a: CatalogProperty, b: CatalogProperty, sort: SortKey): number {
  switch (sort) {
    case "shortlist":
      return (a.shortlistOrden ?? 9999) - (b.shortlistOrden ?? 9999);
    case "direccion":
      return collator.compare(a.direccion ?? "", b.direccion ?? "");
    case "ubicacion":
      return UBICACIONES.indexOf(a.ubicacion) - UBICACIONES.indexOf(b.ubicacion);
    case "resultado":
      return (
        RESULTADO_ORDER.indexOf(a.resultado ?? "") - RESULTADO_ORDER.indexOf(b.resultado ?? "") ||
        (a.precio ?? Infinity) - (b.precio ?? Infinity) ||
        0
      );
    default:
      return (a[sort] ?? 0) - (b[sort] ?? 0);
  }
}

/** Acepta "90000" y también "90.000", que es como se escribe acá. */
export function parseAmount(raw: string): number | null {
  const compact = raw.replace(/\s/g, "");
  if (!compact) return null;
  const value = Number(compact.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

function matchesMin(value: number | null, raw: string): boolean {
  const min = parseAmount(raw);
  return min === null || (value !== null && value >= min);
}

function matchesMax(value: number | null, raw: string): boolean {
  const max = parseAmount(raw);
  return max === null || (value !== null && value <= max);
}

export function uniqueSorted(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort(
    collator.compare,
  );
}
