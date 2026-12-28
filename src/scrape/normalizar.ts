import { partidoCanonico, zonaConocida } from "../domain/mercados.js";
import { asNumber, asText, normalizeZone } from "../domain/normalize.js";
import { foldText } from "../domain/text.js";

const TIPOS: [RegExp, string][] = [
  [/\b(dpto|depto|departamento)s?\.? tipo casa\b/, "Departamento tipo casa"],
  [/\bph\b|propiedad horizontal/, "PH"],
  [/\b(duplex|triplex)\b/, "Dúplex / Tríplex"],
  [/\blocal(es)? con vivienda\b/, "Local con vivienda"],
  [/\bviviendas? en block/, "Vivienda en blocks"],
  [/\bcasas? para (2|dos) familias\b/, "Casa para dos familias"],
  [/\bcasas? ?quintas?\b|\bquintas?\b/, ""],
  [/\bchalets?\b/, "Chalet"],
  [/\bcasas?\b/, "Casa"],
];

/** Lleva el tipo de cada web al de la planilla. Null si no es una vivienda del catálogo. */
export function tipoCanonico(valor: string | null): string | null {
  const texto = foldText(valor ?? "");
  return TIPOS.find(([patron]) => patron.test(texto))?.[1] || null;
}

/** Separa "ARISTOBULO DEL VALLE 458, Lanús Oeste" en calle y zona. */
export function separarZona(texto: string | null): { direccion: string | null; zona: string | null } {
  const partes = (texto ?? "").split(",").map((parte) => parte.trim()).filter(Boolean);
  if (partes.length === 0) return { direccion: null, zona: null };
  const zona = normalizeZone(partes.at(-1));
  return { direccion: partes.slice(0, -1).join(", ") || null, zona };
}

export function partidoDe(zona: string | null): string | null {
  return zona ? (zonaConocida(zona)?.mercado.partido ?? null) : null;
}

/** Hay zonas partidas entre dos partidos, como Gerli: si la web nombra el partido, manda. */
export function ubicacion(zona: string | null, partido: string | null) {
  return { zona, partido: partidoCanonico(partido) ?? partidoDe(zona) };
}

export type Precio = { precio: number | null; moneda: string | null; precioTexto: string | null };

/** El motor compara en dólares: un precio en pesos se guarda como texto y queda "Sin precio". */
export function leerPrecio(valor: string | null): Precio {
  const precioTexto = asText(valor?.replace(/\s+/g, " "));
  if (!precioTexto) return { precio: null, moneda: null, precioTexto: null };
  const dolares = /\b(?:usd|u\$s|us\$|u\$d)/i.test(precioTexto);
  const moneda = dolares ? "USD" : precioTexto.includes("$") ? "ARS" : null;
  const numero = asNumber(/[\d.,]+/.exec(precioTexto)?.[0]);
  return { precio: dolares ? precioRazonable(numero) : null, moneda, precioTexto };
}

/** "USD 1" o "USD 9.999.999" son rellenos para no publicar el precio. */
export function precioRazonable(valor: number | null): number | null {
  return valor !== null && valor >= 5_000 && valor < 9_000_000 ? valor : null;
}

/** 0 y 1 m² son rellenos de quien cargó el aviso. */
export function metrosRazonables(valor: unknown): number | null {
  const numero = asNumber(typeof valor === "string" ? /[\d.,]+/.exec(valor)?.[0] : valor);
  return numero !== null && numero >= 10 && numero < 100_000 ? numero : null;
}

export function cantidad(valor: unknown): number | null {
  const numero = asNumber(typeof valor === "string" ? /\d+/.exec(valor)?.[0] : valor);
  return numero !== null && numero > 0 && numero < 100 ? Math.round(numero) : null;
}

/** Terreno menos cubiertos, como en la planilla. Con dos plantas puede no dar: queda sin dato. */
export function metrosLibres(terreno: number | null, cubiertos: number | null): number | null {
  if (terreno === null || cubiertos === null || terreno < cubiertos) return null;
  return Math.round((terreno - cubiertos) * 10) / 10;
}

const ENTIDADES: Record<string, string> = {
  amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ",
  sup2: "²", deg: "°", ordm: "º", ordf: "ª", iexcl: "¡", iquest: "¿", ndash: "–", mdash: "—",
  bull: "•", middot: "·", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

/** Las letras con tilde se arman solas: "&Ograve;" es una O más su acento. */
const TILDES: Record<string, string> = {
  acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", cedil: "\u0327",
};

/** HTML a texto con saltos de línea. Aguanta entidades escapadas dos veces ("&amp;Aacute;"). */
export function textoPlano(html: string | null | undefined): string | null {
  const decodificar = (valor: string) =>
    valor.replace(/&(#x?[\da-f]+|\w+);/gi, (todo, nombre: string) => {
      if (nombre.startsWith("#")) {
        const codigo = /^#x/i.test(nombre) ? parseInt(nombre.slice(2), 16) : Number(nombre.slice(1));
        return codigo > 0 && codigo <= 0x10ffff ? String.fromCodePoint(codigo) : "";
      }
      const [, letra, tilde] = /^([a-z])(acute|grave|circ|uml|tilde|cedil)$/i.exec(nombre) ?? [];
      return ENTIDADES[nombre] ?? (letra ? (letra + TILDES[tilde.toLowerCase()]).normalize("NFC") : todo);
    });
  const texto = decodificar(
    decodificar((html ?? "").replace(/<br\s*\/?>|<\/(?:p|li|div|h\d)>/gi, "\n").replace(/<[^>]*>/g, " ")),
  )
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return texto || null;
}

export function coordenadas(lat: unknown, lng: unknown): { lat: number | null; lng: number | null } {
  const [a, b] = [Number(lat), Number(lng)];
  const valido = lat != null && lng != null && Number.isFinite(a) && Number.isFinite(b) && a !== 0 && b !== 0;
  return valido ? { lat: a, lng: b } : { lat: null, lng: null };
}
