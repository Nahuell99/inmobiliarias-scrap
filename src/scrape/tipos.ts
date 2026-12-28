import { z } from "zod";
import type { Cliente } from "./cliente.js";

const texto = z.string().min(1).nullable();
const entero = z.number().int().min(0).max(99).nullable();
const metros = z.number().positive().max(1_000_000).nullable();

/** Un aviso ya normalizado. El resto del sistema no conoce el HTML de ninguna web. */
export const avisoSchema = z.object({
  clave: z.string().min(3),
  idEnFuente: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
  operacion: z.enum(["venta", "alquiler", "otra"]),
  /** Tipo de la planilla. Null si no es una vivienda que nos interese (lote, local, depto). */
  tipo: texto,
  titulo: texto,
  /** En dólares. Null si no publica precio o si está en otra moneda. */
  precio: z.number().positive().nullable(),
  moneda: texto,
  precioTexto: texto,
  direccion: texto,
  zona: texto,
  partido: texto,
  m2Cubiertos: metros,
  m2Terreno: metros,
  m2Libres: metros.or(z.literal(0)),
  ambientes: entero,
  dormitorios: entero,
  banos: entero,
  cochera: texto,
  antiguedad: z.number().min(0).max(300).nullable(),
  aptoCredito: z.enum(["Sí", "No"]).nullable(),
  estado: texto,
  reservada: texto,
  descripcion: texto,
  detalles: texto,
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  /** false si la web avisa que el punto es aproximado. */
  puntoExacto: z.boolean(),
  inmobiliaria: texto,
  /** true si salió de la ficha y no de la tarjeta del listado. */
  ficha: z.boolean(),
});
export type Aviso = z.infer<typeof avisoSchema>;

export const AVISO_VACIO: Omit<Aviso, "clave" | "idEnFuente" | "url"> = {
  operacion: "venta",
  tipo: null,
  titulo: null,
  precio: null,
  moneda: null,
  precioTexto: null,
  direccion: null,
  zona: null,
  partido: null,
  m2Cubiertos: null,
  m2Terreno: null,
  m2Libres: null,
  ambientes: null,
  dormitorios: null,
  banos: null,
  cochera: null,
  antiguedad: null,
  aptoCredito: null,
  estado: null,
  reservada: null,
  descripcion: null,
  detalles: null,
  lat: null,
  lng: null,
  puntoExacto: true,
  inmobiliaria: null,
  ficha: false,
};

export type Fuente = { id: string; nombre: string; web: string; market_id?: string };

export type Tanda = { avisos: Aviso[]; ref: string };

/** Si el listado se leyó entero. Solo así se puede decir que un aviso ya no está. */
export type Cobertura = { completa: boolean; motivo?: string };

export type Adaptador = {
  id: string;
  nombre: string;
  pausaMs: number;
  /**
   * `faltantes`: el listado trae poco y hace falta la ficha de cada aviso nuevo.
   * `ninguna`: el listado ya trae todo; las fichas se piden solo si el usuario quiere.
   */
  fichas: "faltantes" | "ninguna";
  /**
   * Tipos que recorre entero en el sitio. Un aviso de la planilla de estos tipos que no
   * aparece se da por retirado. Null si los recorre todos; vacío si no alcanza para saberlo.
   */
  tiposRecorridos: string[] | null;
  /**
   * El listado no llega a mostrar todo: los avisos conocidos que no aparecieron se abren uno
   * por uno, para actualizar el precio o saber que ya no están.
   */
  revisaConocidos?: boolean;
  /** Familia que se guarda en la fuente. Por defecto, el id. */
  familia?: string;
  /** Confianza, de 0 a 1, de que una web sea de esta familia. */
  detectar: (pagina: { url: string; html: string }) => number;
  /** Identidad del aviso a partir de su URL. Null si la URL no es una ficha de esta familia. */
  clave: (url: string) => string | null;
  listar: (fuente: Fuente, cliente: Cliente) => AsyncGenerator<Tanda, Cobertura>;
  /** Lee una página de resultados guardada desde el navegador, si la familia lo permite. */
  leerGuardada?: (html: string) => Aviso[];
  ficha: (url: string, fuente: Fuente, cliente: Cliente) => Promise<{ aviso: Aviso; ref: string }>;
};

/** El HTML ya no tiene la forma esperada: hay que revisar el adaptador, no los avisos. */
export class CambioDeFormato extends Error {}
