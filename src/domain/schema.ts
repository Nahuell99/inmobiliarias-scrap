import { z } from "zod";
import { RESULTADOS } from "./criteria.js";

const texto = z.string().min(1).nullable();
const entero = z.number().int().min(0).nullable();
const metros = z.number().min(0).nullable();
const requisito = z.enum(["Sí", "No", "A verificar", "No informa"]).nullable();
const url = z.url({ protocol: /^https?$/ }).nullable();
const lat = z.number().min(-90).max(90).nullable();
const lng = z.number().min(-180).max(180).nullable();
const precision = z.enum(["aviso", "direccion_exacta", "cuadra", "zona", "desconocida"]);

/** Campos que comparten el aviso y la casa. */
const datosCasa = {
  zona: texto,
  tipo: texto,
  direccion_publicada: texto,
  ambientes: entero,
  dormitorios: entero,
  banos: entero,
  cochera: texto,
  m2_cubiertos: metros,
  m2_terreno: metros,
  m2_libres: metros,
  medidas_lote: texto,
  apto_credito: requisito,
  estado_aviso: texto,
  alquilada_reservada: texto,
  detalles: texto,
  inmobiliaria: texto,
  nivel_revision: texto,
  lat,
  lng,
};

export const propertySchema = z.looseObject({
  ...datosCasa,
  id: z.number().int().positive(),
  precio_referencia: z.number().positive().nullable(),
  precision_mapa: precision,
  antiguedad_anios: metros,
  resultado_criterios: z.enum(RESULTADOS).nullable(),
  requisitos_confirmados: z.number().int().min(0).max(4).nullable(),
  independiente: requisito,
  habitable: requisito,
  patio: requisito,
  ampliable: requisito,
  patio_aviso: requisito,
  ampliable_aviso: requisito,
});

export const listingSchema = z.looseObject({
  ...datosCasa,
  id: z.string().min(1),
  property_id: z.number().int().positive(),
  source_id: texto,
  url_aviso: url,
  url_mapa: url,
  precio: z.number().positive().nullable(),
  precision_mapa: precision.nullable(),
  rol: z.enum(["principal", "adicional"]),
});

export const sourceSchema = z.looseObject({
  id: z.string().min(1),
  nombre: z.string().min(1),
  web: url,
  familia: z.enum([
    "zonaprop",
    "argenprop",
    "buscadorprop",
    "xintel",
    "tokko",
    "propia",
    "argencasas",
    "tecnogestion",
    "red_social",
    "desconocida",
  ]),
  modo: z.enum(["codigo", "ia", "hibrido", "manual"]),
  estado: z.enum(["completa", "parcial", "sin_acceso", "sin_catalogo", "pendiente"]),
});

export const criterionSchema = z.looseObject({
  key: z.string().min(1),
  label: z.string().min(1),
  valueNumber: z.number().nullable(),
});

const frases = z.array(z.string().trim().max(80)).max(40).transform((lista) => lista.filter(Boolean));

export const criteriosSchema = z.strictObject({
  precioMaximo: z.number().nullable(),
  libresPatioConfirmado: z.number(),
  libresSinPatio: z.number(),
  libresAmpliacion: z.number(),
  gastosCompraPct: z.number(),
  obligatorios: z.array(z.enum(["independiente", "habitable", "patio", "ampliable"])).transform((lista) => [...new Set(lista)]),
  minimos: z.strictObject({
    ambientes: z.number(), dormitorios: z.number(), banos: z.number(), m2Cubiertos: z.number(), m2Terreno: z.number(),
  }).partial(),
  rasgos: z.array(
    z.strictObject({ nombre: z.string().trim().max(60), palabras: frases, excepto: frases.default([]), obligatorio: z.boolean().default(false) }),
  ),
});

const marcaTexto = z.string().max(10_000).nullable();

export const propertyPatchSchema = z
  .strictObject({
    notas: marcaTexto,
    favorita: z.boolean(),
    descartada: z.boolean(),
    shortlist: z.boolean(),
    porQue: marcaTexto,
    quePreguntar: marcaTexto,
  })
  .partial();

export const decisionSchema = z.strictObject({
  a: z.number().int().positive(),
  b: z.number().int().positive(),
  decision: z.enum(["misma", "distinta"]).nullable(),
});

const respuesta = z.string().trim().max(20_000).nullish().transform((valor) => valor || null);
const numero = (tope: number) => z.number().positive().max(tope).nullish().transform((valor) => valor ?? null);
const cuantos = z.number().int().min(0).max(99).nullish().transform((valor) => valor || null);

/** Lo que devuelve una persona o una IA. Un campo que no existe es un error: seguro es un dato mal ubicado. */
export const resultadoFuenteSchema = z
  .strictObject({
    nota: respuesta,
    web: z.url({ protocol: /^https?$/ }).nullish().transform((valor) => valor ?? null),
    completo: z.boolean().default(false),
    avisos: z
      .array(
        z.strictObject({
          url: z.url({ protocol: /^https?$/ }),
          direccion: respuesta,
          zona: respuesta,
          partido: respuesta,
          tipo: z.string().min(1),
          precioUsd: numero(9_000_000),
          ambientes: cuantos,
          dormitorios: cuantos,
          banos: cuantos,
          cochera: respuesta,
          m2Cubiertos: numero(100_000),
          m2Terreno: numero(1_000_000),
          aptoCredito: z.enum(["Sí", "No"]).nullish().transform((valor) => valor ?? null),
          descripcion: respuesta,
        }),
      )
      .max(500)
      .default([]),
  })
  .refine(({ nota, web, avisos }) => nota || web || avisos.length > 0, "El resultado está vacío");

export const resultadoCasaSchema = z.strictObject({
  direccion: z.string().trim().min(3).max(200),
  zona: respuesta,
  nota: respuesta,
});

export const colaSchema = z.strictObject({
  accion: z.enum(["tomar", "soltar", "cargar", "aceptar", "rechazar", "descartar", "reabrir"]),
  resultado: z.unknown().optional(),
});

/** Valida una fila y, si falla, dice cuál fue y por qué. */
export function check<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new Error(`Dato inválido en ${label}:\n${z.prettifyError(parsed.error)}`);
}
