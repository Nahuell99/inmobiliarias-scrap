import type { Adaptador } from "../tipos.js";
import { argencasas } from "./argencasas.js";
import { brick } from "./brick.js";
import { campisi } from "./campisi.js";
import { gamba } from "./gamba.js";
import { buscadorprop } from "./buscadorprop.js";
import { houzez } from "./houzez.js";
import { mapaprop } from "./mapaprop.js";
import { ramallo } from "./ramallo.js";
import { retamales } from "./retamales.js";
import { tecnogestion } from "./tecnogestion.js";
import { tokko } from "./tokko.js";
import { xintel } from "./xintel.js";
import { zonaprop } from "./zonaprop.js";

/** Para sumar una familia alcanza con agregar su adaptador acá. */
export const ADAPTADORES: Adaptador[] = [
  zonaprop, buscadorprop, xintel, tokko, argencasas, houzez, mapaprop, ramallo, brick, tecnogestion, gamba, campisi, retamales,
];

export function adaptadorPorId(id: string | null | undefined): Adaptador | null {
  return ADAPTADORES.find((adaptador) => adaptador.id === id) ?? null;
}

/** Para una web sin adaptador, como una red social, la identidad es la dirección misma. */
export function claveLibre(url: string): string {
  const { hostname, pathname, searchParams, hash } = new URL(url);
  const id = searchParams.get("id") ?? searchParams.get("story_fbid");
  return `${hostname.replace(/^www\./, "")}:${pathname.replace(/^\/|\/$/g, "")}${id ? `?${id}` : ""}${hash}`;
}

/** Identidad de un aviso a partir de su URL, sin saber de qué fuente viene. */
export function claveDeUrl(url: string | null): string | null {
  if (!url || !URL.canParse(url)) return null;
  for (const adaptador of ADAPTADORES) {
    const clave = adaptador.clave(url);
    if (clave) return clave;
  }
  return null;
}
