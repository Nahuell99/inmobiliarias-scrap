import { foldText } from "./text.js";

/** Algo que se busca en el texto del aviso, como una pileta. Lo define cada uno. */
export type Rasgo = {
  nombre: string;
  /** Con una alcanza. Sin importar mayúsculas, tildes ni plural. */
  palabras: string[];
  /** Frases que parecen y no son: "pileta de lavar". */
  excepto: string[];
  /** Si es obligatorio, decide el resultado. Si no, se muestra y se puede filtrar. */
  obligatorio: boolean;
};

export type ValorRasgo = "Sí" | "No" | "A verificar" | "No informa";

/** Para empezar con un clic. Después se puede cambiar todo. */
export const RASGOS_SUGERIDOS: Rasgo[] = [
  {
    nombre: "Pileta",
    palabras: ["pileta", "piscina", "natatorio"],
    excepto: [
      "pileta de lavar", "pileta para lavar", "pileta de lavadero", "lavadero con pileta", "pileta de cocina",
      "pileta de lavado", "pileta de lavamanos", "pileta lavadero", "lavadero pileta", "lavadero cubierto con pileta", "lavadero y pileta",
      "mesada con pileta", "mesada y pileta", "pileta y mesada", "pileta con mesada", "pileta de acero", "pileta en acero", "pileta con agua",
      "pileta doble", "doble pileta", "pileta con pie", "pileta y ducha", "granito con pileta", "anafe pileta", "baño con pileta",
      "inodoro pileta", "inodoro y pileta", "bidet pileta", "bidet y pileta", "lavatorio con pileta", "vanitory con pileta",
    ],
    obligatorio: false,
  },
  { nombre: "Cochera", palabras: ["cochera", "garage", "garaje", "entrada de auto", "entrada para auto"], excepto: [], obligatorio: false },
  { nombre: "Parrilla", palabras: ["parrilla", "asador"], excepto: [], obligatorio: false },
  { nombre: "Quincho", palabras: ["quincho"], excepto: [], obligatorio: false },
  { nombre: "Terraza", palabras: ["terraza", "azotea"], excepto: [], obligatorio: false },
  { nombre: "Apto crédito", palabras: ["apto credito", "apta credito", "apto banco", "apto hipotecario"], excepto: [], obligatorio: false },
];

/** Con qué se guarda y se filtra. Sale del nombre. */
export const claveDeRasgo = ({ nombre }: Pick<Rasgo, "nombre">): string =>
  foldText(nombre).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Lo que dice el aviso de una casa, listo para buscar. */
export const textoDelAviso = (detalles: string | null, descripcion: string | null | undefined): string =>
  foldText(`${detalles ?? ""}. ${descripcion ?? ""}`);

const NIEGA = /\b(?:sin|ni|no (?:tiene|posee|cuenta con|hay|es|incluye))\s+(?:(?:una?|la|el)\s+)?$/;
const FUTURO =
  /\b(?:para|posibilidad(?:es)? de|posible|futur[ao])\s+(?:(?:una?|la|el|su|futur[ao]|hacer|construir|poner|instalar|colocar|agregar)\s+)*$/;

/** Arma las búsquedas una sola vez para revisar miles de avisos. */
export function detectorDe({ palabras, excepto }: Pick<Rasgo, "palabras" | "excepto">): (texto: string) => ValorRasgo {
  const si = busqueda(palabras);
  const noCuenta = busqueda(excepto);
  if (!si) return () => "No informa";
  return (original) => {
    const texto = noCuenta ? original.replace(noCuenta, " ; ") : original;
    let valor: ValorRasgo = "No informa";
    for (const { index } of texto.matchAll(si)) {
      const antes = texto.slice(Math.max(0, index - 60), index);
      if (NIEGA.test(antes)) valor = valor === "No informa" ? "No" : valor;
      // "Espacio para pileta" no es una pileta, pero conviene preguntar.
      else if (FUTURO.test(antes)) valor = "A verificar";
      else return "Sí";
    }
    return valor;
  };
}

function busqueda(frases: string[]): RegExp | null {
  const partes = frases
    .map((frase) => foldText(frase).split(/[^a-z0-9ñ]+/).filter(Boolean).join("[^a-z0-9]+"))
    .filter(Boolean)
    // La más larga primero, para que "pileta de lavar" gane sobre "pileta".
    .sort((a, b) => b.length - a.length);
  return partes.length > 0 ? new RegExp(`(?<![a-z0-9])(?:${partes.join("|")})(?:e?s)?(?![a-z0-9])`, "g") : null;
}
