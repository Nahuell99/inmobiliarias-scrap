import { asNumber } from "./normalize.js";
import { foldText } from "./text.js";

/** Lo que se puede leer en el texto de un aviso, con las reglas escritas en la planilla. */
export type Lectura = {
  independiente: "Sí" | "No" | "A verificar";
  habitable: "Sí" | "No" | "A verificar";
  /** Null si el aviso no lo dice: lo decide el motor con los metros libres. */
  patio: "Sí" | null;
  ampliable: "Sí" | null;
  aptoCredito: "Sí" | "No" | "No informa";
  dosOMasViviendas: "Sí" | null;
  medidasLote: string | null;
  m2Lote: number | null;
  reservada: string | null;
};

export type TextoAviso = {
  tipo: string | null;
  titulo?: string | null;
  descripcion: string | null;
  estado: string | null;
  /** Comodidades y etiquetas que la web publica aparte del texto. */
  detalles?: string | null;
};

const LOTE_PROPIO = /\b(?:lote|terreno|entrada y lote) (?:totalmente )?propio\b|\bsobre lote propio\b/;
const ES_PH =
  /\b(?:regimen de ph|propiedad horizontal|tipo ph|en ph|ph (?:al|en|de|a|con|interno|reciclado|tipo)|es (?:un )?ph|unidad funcional|departamento tipo casa|depto\.? tipo casa)\b/;
const MAL_ESTADO =
  /\b(?:a (?:refaccionar|reciclar|reacondicionar|demoler|terminar|restaurar|remodelar)|para (?:refaccionar|reciclar|demoler|terminar)|a refaccion|necesita (?:refaccion|arreglos|reparaciones|mantenimiento)|requiere (?:refaccion|arreglos|reparaciones|reciclaje|mejoras)|en reforma|obra sin terminar|en construccion)/;
const BUEN_ESTADO =
  /\b(?:(?:excelente|muy buen|impecable|buen|optimo|perfecto|gran) estado(?! de (?:avance))|a estrenar|totalmente (?:reciclada|refaccionada|renovada|remodelada)|recien reciclada|completamente (?:reciclada|refaccionada|renovada)|lista para (?:habitar|mudarse|entrar)|impecable|reciclada a nuevo|refaccionada a nuevo)/;
const PATIO = /\b(?:patio|jardin|fondo libre|parque|terreno libre|fondo con|amplio fondo|gran fondo|fondo verde|espacio verde)/;
const AMPLIABLE =
  /\b(?:posibilidad(?:es)? de (?:ampliar|ampliacion|construir|edificar|expansion|crecer|continuar|agregar|hacer)|(?:se puede|permite|permitiendo|para|apta para) (?:ampliar|ampliarse|seguir construyendo|seguir edificando|futura ampliacion)|apta para construir|futuras? ampliacion|losa (?:apta|lista|preparada|para)|terraza con posibilidad|ampliable)/;
const DOS_VIVIENDAS =
  /\b(?:(?:dos|2|tres|3) (?:casas|viviendas|propiedades|familias|departamentos|unidades)|casa para dos familias|casa y departamento)\b/;
const NO_APTO = /\bno (?:es )?(?:apt[ao]|acepta)(?: para)?(?: el)? credito|sin credito|no apto (?:banco|bancario)/;
const APTO = /\bapt[ao](?: para)?(?: el)?(?: a)? credito|acepta credito|apto (?:banco|bancario|hipotecario)/;

const ESTADO_NO = /\b(?:regular|malo|a refaccionar|a reciclar|en reforma|a demoler|a terminar|en construccion)\b/;
// "Bueno" a secas es el valor que cargan por defecto: no alcanza para darlo por confirmado.
const ESTADO_SI = /\b(?:m(?:uy|\.) ?bueno|excelente|impecable|reciclad[ao]|nuevo|a estrenar|estreno)\b/;

const TIPOS_COMPARTIDOS = new Set(["PH", "Departamento tipo casa"]);

export function leerAviso(aviso: TextoAviso): Lectura {
  const texto = foldText(`${aviso.titulo ?? ""}. ${aviso.descripcion ?? ""}`);
  // La web también publica lo que falta: "Sin patio" no es un patio.
  const detalles = foldText(aviso.detalles ?? "").split(/\s*[,|·]\s*/);
  const todo = `${texto}. ${detalles.filter((detalle) => !/^(sin|no)\b/.test(detalle)).join(". ")}`;
  const sinCredito = NO_APTO.test(texto) || detalles.some((detalle) => /^(sin|no) (es )?apto credito/.test(detalle));
  const lote = medidasDelLote(aviso.descripcion);
  return {
    independiente: independiente(aviso.tipo, texto),
    habitable: habitable(foldText(aviso.estado ?? ""), texto),
    patio: PATIO.test(todo) ? "Sí" : null,
    ampliable: AMPLIABLE.test(texto) ? "Sí" : null,
    aptoCredito: sinCredito ? "No" : APTO.test(todo) ? "Sí" : "No informa",
    dosOMasViviendas: DOS_VIVIENDAS.test(texto) ? "Sí" : null,
    medidasLote: lote?.texto ?? null,
    m2Lote: lote?.m2 ?? null,
    reservada: /\breservad[ao]\b/.test(foldText(aviso.titulo ?? "")) ? "Reservada" : null,
  };
}

function independiente(tipo: string | null, texto: string): Lectura["independiente"] {
  if (tipo && TIPOS_COMPARTIDOS.has(tipo)) return "No";
  const ph = ES_PH.test(texto);
  const propio = LOTE_PROPIO.test(texto);
  // Si el aviso se contradice, no se elige: queda para preguntar.
  if (ph && propio) return "A verificar";
  if (ph) return "No";
  return propio ? "Sí" : "A verificar";
}

function habitable(estado: string, texto: string): Lectura["habitable"] {
  const mal = ESTADO_NO.test(estado) || MAL_ESTADO.test(texto);
  const bien = ESTADO_SI.test(estado) || BUEN_ESTADO.test(texto);
  if (mal && bien) return "A verificar";
  if (mal) return "No";
  return bien ? "Sí" : "A verificar";
}

const NUMERO = String.raw`(\d{1,3}(?:[.,]\d{1,2})?)`;
const MEDIDAS = new RegExp(
  String.raw`\b(?:lote|terreno)\b[^.;\d]{0,40}${NUMERO}\s*(?:m|mts?|metros)?\.?\s*(?:de frente\s*)?(?:x|por)\s*${NUMERO}`,
);

/** "Lote propio de 8,66 x 41 metros" → 355 m². */
export function medidasDelLote(texto: string | null): { texto: string; m2: number } | null {
  const match = MEDIDAS.exec(foldText(texto ?? ""));
  if (!match) return null;
  const [frente, fondo] = [asNumber(match[1]), asNumber(match[2])];
  if (frente === null || fondo === null || frente < 3 || fondo < 5 || frente > 60) return null;
  return {
    texto: `${match[1].replace(".", ",")} x ${match[2].replace(".", ",")}`,
    m2: Math.round(frente * fondo * 10) / 10,
  };
}
