import { zonaConocida } from "./mercados.js";
import { foldText } from "./text.js";

export type ParsedAddress = {
  calle: string;
  altura: number | null;
  cruce: string | null;
  /** true si no identifica una puerta: "al 1800", altura redonda, esquina o sin número. */
  aproximada: boolean;
};

// Lo que sigue a estas palabras es una unidad interna, no la altura de la calle.
const UNIDAD = /\b(?:monoblock|monoblok|casa|dto|depto|departamento|piso|lote|manzana|uf|local)\b\.?/i;
const TERMINA_EN_UNIDAD = new RegExp(`${UNIDAD.source}$`, "i");
const SIN_DIRECCION = /^(sin direcci[oó]n|no informad[ao])/i;
// "9 de Julio" o "25 de Mayo": el número es parte del nombre.
const CON_ALTURA =
  /^(.+?)[\s,]+(al\s+|n[°ºro.]*\s*)?(\d{1,5})(?!\s+de\s+[a-záéíóú])(?![\w/])/i;

export function parseAddress(value: string | null | undefined): ParsedAddress | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text || SIN_DIRECCION.test(text)) return null;

  const match = CON_ALTURA.exec(text);
  if (match && !TERMINA_EN_UNIDAD.test(match[1])) {
    const altura = Number(match[3]);
    return {
      calle: cleanStreet(match[1]),
      altura,
      cruce: null,
      aproximada: /^al\b/i.test(match[2] ?? "") || altura % 100 === 0,
    };
  }

  const sinUnidad = text.split(UNIDAD)[0].split(",")[0].trim();
  const esquina = /^(.+?)\s+(?:y|e|esq(?:uina|\.)?)\s+(.+)$/i.exec(sinUnidad);
  if (esquina) {
    return {
      calle: cleanStreet(esquina[1]),
      altura: null,
      cruce: cleanStreet(esquina[2]),
      aproximada: true,
    };
  }
  const calle = cleanStreet(sinUnidad);
  return calle ? { calle, altura: null, cruce: null, aproximada: true } : null;
}

const ABREVIATURAS: [RegExp, string][] = [
  [/\b(av|avda)\b\.?/gi, "Avenida"],
  [/\b(cnel|cnl)\b\.?/gi, "Coronel"],
  [/\b(gral)\b\.?/gi, "General"],
  [/\b(gdor|gob)\b\.?/gi, "Gobernador"],
  [/\b(pte)\b\.?/gi, "Presidente"],
  [/\b(dr)\b\.?/gi, "Doctor"],
  [/\b(pje|psje)\b\.?/gi, "Pasaje"],
  [/\b(hnos)\b\.?/gi, "Hermanos"],
];

function cleanStreet(value: string): string {
  let street = value.replace(/[\s,.-]+$/g, "").trim();
  for (const [pattern, full] of ABREVIATURAS) street = street.replace(pattern, full);
  return street.replace(/\s+/g, " ");
}

const OTRAS_LOCALIDADES =
  /\b(temperley|banfield|lomas de zamora|lanus(?: este| oeste)?|avellaneda|wilde|sarandi|quilmes|bernal|adrogue|burzaco|llavallol)$/;

/** "Juncal 638 Temperley" está fuera del partido aunque la planilla diga Lanús. */
export function mentionsOtherTown(value: string | null | undefined, partido: string | null): boolean {
  const folded = foldText(value ?? "");
  // Una calle también puede llamarse así: solo cuenta si viene después de la altura.
  const nombrada = /\d/.test(folded) ? OTRAS_LOCALIDADES.exec(folded)?.[1] : undefined;
  return nombrada !== undefined && zonaConocida(nombrada)?.mercado.partido !== partido;
}
