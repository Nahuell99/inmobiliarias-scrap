import { parseAddress } from "./address.js";
import { distanciaKm, puntoPlanilla } from "./location.js";
import { esPartidoEntero } from "./mercados.js";
import { foldText } from "./text.js";

/** Lo que alcanza para comparar un aviso con una casa, o dos casas entre sí. */
export type Comparable = {
  direccion: string | null;
  zona: string | null;
  partido: string | null;
  tipo: string | null;
  precio: number | null;
  ambientes: number | null;
  m2Cubiertos: number | null;
  m2Terreno: number | null;
  lat: number | null;
  lng: number | null;
};

export type Ficha = Comparable & { calle: string[]; altura: number; aproximada: boolean; unidad: string | null };

/** `misma`: se puede unir sola. `dudosa`: se parece, pero la tiene que mirar una persona. */
export type Comparacion = { veredicto: "misma" | "dudosa"; puntaje: number; aFavor: string[]; enContra: string[] };

const TITULOS = new Set(
  "avenida calle coronel general gobernador presidente doctor pasaje sargento capitan teniente almirante ingeniero intendente senador diputado fray padre jose juan de del la las los el y al".split(" "),
);
const MAX_KM = 0.35;
const UNIDAD = /\b(?:dto|depto|departamento|uf|casa|piso|ph)\.?\s*(?:n[°º]\s*)?["']?(\d{1,2}|[a-h])\b/i;
/** En un PH hay varias unidades con la misma puerta: la dirección sola dice poco. */
const COMPARTIDAS = new Set(["PH", "Departamento tipo casa", "Vivienda en blocks"]);

export function fichaDe(casa: Comparable): Ficha | null {
  const parsed = parseAddress(casa.direccion);
  if (!parsed || parsed.altura === null) return null;
  const palabras = foldText(parsed.calle).split(/[^a-z0-9]+/).filter(Boolean);
  const calle = palabras.filter((palabra) => !TITULOS.has(palabra));
  if (calle.length === 0) return null;
  const unidad = UNIDAD.exec(casa.direccion ?? "")?.[1].toLowerCase() ?? null;
  return { ...casa, calle, altura: parsed.altura, aproximada: parsed.aproximada, unidad };
}

/** Las fichas que pueden ser la misma casa comparten este valor. */
export function cuadra(ficha: Ficha): string {
  return `${ficha.partido}:${ficha.calle.at(-1)}:${Math.floor(ficha.altura / 100)}`;
}

/** Null si no hay motivos para pensar que sean la misma casa. */
export function comparar(a: Ficha, b: Ficha): Comparacion | null {
  if (!mismaCalle(a, b) || !mismoLugar(a, b)) return null;
  const exacta = !a.aproximada && !b.aproximada;
  if (exacta && a.altura !== b.altura) return null;
  if (Math.floor(a.altura / 100) !== Math.floor(b.altura / 100)) return null;

  const compartida = [a.tipo, b.tipo].some((tipo) => tipo !== null && COMPARTIDAS.has(tipo));
  const { precio, cubiertos, terreno, ambientes, aFavor, enContra } = medir(a, b);
  const cerca = (valor: number | null, tolerancia: number) => valor !== null && valor <= tolerancia;
  aFavor.unshift(exacta ? "Misma dirección" : "Misma cuadra");
  if (a.unidad !== null && b.unidad !== null && a.unidad !== b.unidad) enContra.push("Otra unidad del mismo edificio");

  const medidas = [cubiertos, terreno].filter((valor) => cerca(valor, 0.05)).length;
  const segura =
    enContra.length === 0 &&
    (exacta
      ? compartida
        ? cerca(precio, 0.05) && (cerca(cubiertos, 0.05) || (ambientes === 0 && cubiertos === null))
        : medidas === 2 || (cerca(precio, 0.15) && medidas > 0) || (cerca(precio, 0.05) && ambientes === 0)
      : // Sin la altura exacta puede ser la casa de al lado: tiene que coincidir todo lo demás. En un PH, ni así.
        !compartida && cerca(precio, 0.02) && cerca(cubiertos, 0.02) && cerca(terreno, 0.02) && ambientes === 0);
  if (segura) return { veredicto: "misma", puntaje: puntaje(aFavor), aFavor, enContra };

  const parecidas = cerca(cubiertos, 0.1) || cerca(terreno, 0.1);
  const dudosa =
    enContra.length <= 1 &&
    (exacta
      ? compartida ? cerca(precio, 0.1) || parecidas : cerca(precio, 0.25) || parecidas
      : cerca(precio, 0.05) && parecidas && (ambientes ?? 0) <= 1);
  return dudosa ? { veredicto: "dudosa", puntaje: puntaje(aFavor), aFavor, enContra } : null;
}

/** Qué coincide y qué no entre dos casas, para mostrarlo en la revisión. */
export function medir(a: Comparable, b: Comparable) {
  const precio = brecha(a.precio, b.precio);
  const cubiertos = brecha(a.m2Cubiertos, b.m2Cubiertos);
  const terreno = brecha(a.m2Terreno, b.m2Terreno);
  const ambientes =
    a.ambientes === null || b.ambientes === null ? null : Math.abs(a.ambientes - b.ambientes);
  const aFavor: string[] = [];
  const enContra: string[] = [];
  const anotar = (nombre: string, valor: number | null, igual: number, distinto: number) => {
    if (valor === null) return;
    if (valor <= igual) aFavor.push(`${nombre} ${valor < 0.005 ? "igual" : "casi igual"}`);
    else if (valor > distinto) enContra.push(`${nombre} distinto`);
  };
  anotar("Precio", precio, 0.05, 0.25);
  anotar("Superficie cubierta", cubiertos, 0.05, 0.25);
  anotar("Terreno", terreno, 0.05, 0.2);
  if (ambientes === 0) aFavor.push("Mismos ambientes");
  else if (ambientes !== null && ambientes > 1) enContra.push("Ambientes distintos");
  return { precio, cubiertos, terreno, ambientes, aFavor, enContra: enContra.map((texto) => texto.replace("cubierta distinto", "cubierta distinta")) };
}

const PUNTOS: [RegExp, number][] = [
  [/^Mismo texto/, 40],   [/^Misma dirección/, 40], [/^Misma cuadra/, 20], [/^Precio/, 20], [/^Superficie/, 15], [/^Terreno/, 15], [/ambientes/, 10],
];

/** Frases de cuatro palabras de un aviso, para saber si dos textos son el mismo. */
export function frases(texto: string): Set<string> {
  const palabras = foldText(texto).split(/[^a-z0-9]+/).filter(Boolean);
  return new Set(palabras.slice(3).map((_, i) => palabras.slice(i, i + 4).join(" ")));
}

/** Qué parte del texto más corto está en el otro, de 0 a 1. Null si alguno dice muy poco. */
export function parecido(a: Set<string>, b: Set<string>): number | null {
  const [corto, largo] = a.size <= b.size ? [a, b] : [b, a];
  if (corto.size < 12) return null;
  return [...corto].filter((frase) => largo.has(frase)).length / corto.size;
}

/**
 * El texto desempata lo que la dirección y las medidas dejan en duda. Une solo si es el mismo
 * texto con el mismo precio y superficie: una inmobiliaria puede copiarlo para dos unidades.
 */
export function conTexto(
  a: Comparable, b: Comparable, dudosa: { aFavor: string[]; enContra: string[] }, texto: number | null, mismaInmobiliaria: boolean,
): { veredicto: "misma" | "dudosa" | "nada"; aFavor: string[] } {
  const { precio, cubiertos, terreno, ambientes } = medir(a, b);
  if (texto === null || texto < 0.6) {
    const soloAmbientes = dudosa.aFavor.every((motivo) => motivo === "Mismos ambientes");
    return { veredicto: soloAmbientes && texto !== null && texto < 0.3 ? "nada" : "dudosa", aFavor: dudosa.aFavor };
  }
  const aFavor = ["Mismo texto en el aviso", ...dudosa.aFavor];
  if (texto < 0.9 || dudosa.enContra.length > 0 || (ambientes ?? 0) > 0) return { veredicto: "dudosa", aFavor };
  const tope = mismaInmobiliaria ? 0.005 : 0.05;
  const igual = (valor: number | null) => valor !== null && valor <= tope;
  const compartida = [a.tipo, b.tipo].some((tipo) => tipo !== null && COMPARTIDAS.has(tipo));
  const medidas = [cubiertos, terreno].filter(igual).length;
  const segura = igual(precio) && (mismaInmobiliaria ? medidas > 0 && igual(cubiertos) && !compartida : medidas > 0);
  return { veredicto: segura ? "misma" : "dudosa", aFavor };
}

export function puntaje(aFavor: string[]): number {
  return aFavor.reduce((total, texto) => total + (PUNTOS.find(([patron]) => patron.test(texto))?.[1] ?? 0), 0);
}

function mismaCalle(a: Ficha, b: Ficha): boolean {
  const [corta, larga] = a.calle.length <= b.calle.length ? [a, b] : [b, a];
  return corta.calle.every((palabra) => larga.calle.includes(palabra));
}

function mismoLugar(a: Ficha, b: Ficha): boolean {
  const [puntoA, puntoB] = [puntoPlanilla(a), puntoPlanilla(b)];
  if (puntoA && puntoB) return distanciaKm(puntoA, puntoB) <= MAX_KM;
  return !(a.zona && b.zona && a.zona !== b.zona && !esPartidoEntero(a.zona, a.partido) && !esPartidoEntero(b.zona, b.partido));
}

export function brecha(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : Math.abs(a - b) / Math.max(a, b);
}

export type Par = { a: number; b: number; estado: "confirmada" | "rechazada" | "automatica" | "dudosa"; puntaje: number };

/**
 * Junta los pares en grupos. Dos casas que alguien dijo que son distintas nunca quedan
 * juntas, ni siquiera a través de una tercera: esos pares vuelven como `conflictos`.
 */
export function agrupar<T extends Par>(pares: T[]): { grupos: number[][]; conflictos: T[] } {
  const grupoDe = new Map<number, Set<number>>();
  const separadas = pares.filter((par) => par.estado === "rechazada");
  const conflictos: T[] = [];
  const firmes = pares
    .filter((par) => par.estado === "confirmada" || par.estado === "automatica")
    .sort((x, y) => Number(y.estado === "confirmada") - Number(x.estado === "confirmada") || y.puntaje - x.puntaje || x.a - y.a || x.b - y.b);
  for (const par of firmes) {
    const [uno, otro] = [grupoDe.get(par.a) ?? new Set([par.a]), grupoDe.get(par.b) ?? new Set([par.b])];
    if (uno === otro) continue;
    const choca = separadas.some(({ a, b }) => (uno.has(a) && otro.has(b)) || (uno.has(b) && otro.has(a)));
    if (choca) {
      conflictos.push(par);
      continue;
    }
    for (const id of otro) uno.add(id);
    for (const id of uno) grupoDe.set(id, uno);
  }
  return { grupos: [...new Set(grupoDe.values())].map((grupo) => [...grupo].sort((x, y) => x - y)), conflictos };
}

type Elegible = {
  id: number;
  shortlist: boolean;
  favorita: boolean;
  descartada: boolean;
  notas: string | null;
  publicada: boolean | null;
  resultado: string | null;
  precio: number | null;
};

const RESULTADOS = ["Cumple según el aviso", "Falta verificar", "Fuera de presupuesto"];

/** La casa que representa al grupo: la que ya elegiste; si no, la publicada más prometedora. */
export function principalDe<T extends Elegible>(grupo: T[]): T {
  const orden = (casa: T): number[] => [
    Number(!casa.shortlist),
    Number(!casa.favorita),
    Number(casa.descartada),
    Number(casa.publicada === false),
    Number(!casa.notas),
    RESULTADOS.includes(casa.resultado ?? "") ? RESULTADOS.indexOf(casa.resultado!) : RESULTADOS.length,
    casa.precio ?? Infinity,
    casa.id,
  ];
  return [...grupo].sort((x, y) => {
    const [a, b] = [orden(x), orden(y)];
    const i = a.findIndex((valor, n) => valor !== b[n]);
    return i < 0 ? 0 : a[i] - b[i];
  })[0];
}
