import type { PendienteIA } from "./directorio.js";
import { MERCADOS } from "./mercados.js";

export const ESTADOS_COLA = {
  pendiente: "Pendiente",
  en_curso: "En curso",
  propuesta: "Para revisar",
  aceptada: "Resuelta",
  descartada: "Sin solución",
} as const;
export type EstadoCola = keyof typeof ESTADOS_COLA;

/** Desde qué estados se puede pedir cada cosa. */
export const ACCIONES_COLA = {
  tomar: ["pendiente"],
  soltar: ["en_curso"],
  cargar: ["pendiente", "en_curso", "propuesta"],
  aceptar: ["propuesta"],
  rechazar: ["propuesta"],
  descartar: ["pendiente", "en_curso", "propuesta"],
  reabrir: ["aceptada", "descartada"],
} as const satisfies Record<string, readonly EstadoCola[]>;
export type AccionCola = keyof typeof ACCIONES_COLA;

/** Un aviso leído por una persona o una IA. Lo que no dice el aviso va en null. */
export type AvisoPropuesto = {
  url: string;
  direccion?: string | null;
  zona?: string | null;
  partido?: string | null;
  tipo: string;
  precioUsd?: number | null;
  ambientes?: number | null;
  dormitorios?: number | null;
  banos?: number | null;
  cochera?: string | null;
  m2Cubiertos?: number | null;
  m2Terreno?: number | null;
  aptoCredito?: "Sí" | "No" | null;
  descripcion?: string | null;
};

export type ResultadoFuente = {
  /** Lo que se averiguó. Queda como nota de la fuente. */
  nota?: string | null;
  /** Dónde publica, si no se sabía. */
  web?: string | null;
  avisos?: AvisoPropuesto[];
  /** true si son todos los que publica: los que se habían cargado antes y no están se dan de baja. */
  completo?: boolean;
};
export type ResultadoCasa = { direccion: string; zona?: string | null; nota?: string | null };
export type ResultadoCola = ResultadoFuente | ResultadoCasa;

const EJEMPLO_FUENTE: ResultadoFuente = {
  nota: "Qué se encontró y dónde",
  web: null,
  completo: false,
  avisos: [
    {
      url: "https://… (la dirección de cada aviso)", direccion: "Calle 1234", zona: "Lanús Oeste", partido: "Lanús", tipo: "Casa",
      precioUsd: 85000, ambientes: 3, dormitorios: 2, banos: 1, cochera: null, m2Cubiertos: 80, m2Terreno: 200,
      aptoCredito: null, descripcion: "Texto del aviso",
    },
  ],
};
const EJEMPLO_CASA: ResultadoCasa = { direccion: "Calle 1234", zona: null, nota: "De dónde salió el dato" };

/** El pedido para copiar en un chat con IA. Pide el resultado en el formato que entiende la cola. */
export function pedidoDeAyuda(pendiente: Pick<PendienteIA, "casaId" | "fuente" | "url" | "motivo">): string {
  const casa = pendiente.casaId !== null;
  const partidos = MERCADOS.map(({ partido }) => partido).join(" y ");
  return [
    casa
      ? `Necesito la dirección de una casa en venta. El aviso no la publica en el campo de dirección.`
      : `Necesito las casas y PH en venta en ${partidos} que publica la inmobiliaria "${pendiente.fuente}".`,
    `Qué pasó: ${pendiente.motivo}`,
    ...(pendiente.url ? [`Dónde mirar: ${pendiente.url}`] : []),
    "",
    "Reglas:",
    "- Copiá solo lo que dice el aviso. Lo que no dice va en null: no estimes metros, precio, dirección ni apto crédito.",
    "- Si el sitio pide iniciar sesión, un captcha o rechaza el acceso, no lo saltees: contá qué pasó en la nota.",
    ...(casa ? [] : ["- Si un aviso no tiene link propio, usá el de la página y agregale # y la dirección.", "- El precio va en dólares y sin puntos. Si está en pesos, precioUsd va en null y se aclara en la descripción."]),
    "",
    "Respondé solo con este JSON:",
    JSON.stringify(casa ? EJEMPLO_CASA : EJEMPLO_FUENTE, null, 2),
  ].join("\n");
}

/** Lee lo que devolvió el chat, aunque venga entre ``` o con texto alrededor. */
export function leerRespuesta(texto: string): unknown {
  const [desde, hasta] = [texto.indexOf("{"), texto.lastIndexOf("}")];
  if (desde < 0 || hasta < desde) throw new Error("No hay ningún JSON en la respuesta");
  try {
    return JSON.parse(texto.slice(desde, hasta + 1));
  } catch {
    throw new Error("El JSON está incompleto o mal escrito");
  }
}
