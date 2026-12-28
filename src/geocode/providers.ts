import { type LatLng, dentroDe } from "../domain/location.js";
import type { Mercado } from "../domain/mercados.js";
import type { ParsedAddress } from "../domain/address.js";

export type Candidate = LatLng & { detalle: string };
export type FetchJson = (url: URL) => Promise<unknown>;
export type Provider = {
  id: string;
  /** Espera antes de cada pedido. Nominatim admite como máximo uno por segundo. */
  pausaMs: number;
  buscar: (address: ParsedAddress, mercado: Mercado, fetchJson: FetchJson) => Promise<Candidate[]>;
};

export class ProviderError extends Error {
  constructor(
    message: string,
    /** El servicio pidió frenar (403 o 429): no hay que insistir. */
    readonly bloqueo: boolean,
  ) {
    super(message);
  }
}

export const fetchJson: FetchJson = async (url) => {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": "comprar-casa-local/0.2 (uso personal)" },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    throw new ProviderError(`${url.host}: ${String(cause)}`, false);
  }
  if (!response.ok) {
    throw new ProviderError(
      `${url.host} respondió ${response.status}`,
      response.status === 403 || response.status === 429,
    );
  }
  return response.json();
};

type NominatimResult = {
  lat: string;
  lon: string;
  display_name: string;
  address?: { house_number?: string };
};

export const nominatim: Provider = {
  id: "nominatim",
  pausaMs: 1200,
  async buscar(address, { partido, limites }, get) {
    // Sin altura devuelve el medio de la calle, que puede estar a dos kilómetros.
    if (address.altura === null) return [];
    const url = new URL("https://nominatim.openstreetmap.org/search");
    const { west, north, east, south } = limites;
    url.search = new URLSearchParams({
      q: `${address.calle} ${address.altura}, ${partido}, Buenos Aires`,
      format: "jsonv2",
      addressdetails: "1",
      limit: "5",
      countrycodes: "ar",
      viewbox: `${west},${north},${east},${south}`,
      bounded: "1",
    }).toString();
    const results = (await get(url)) as NominatimResult[];
    return results
      .filter(
        (item) =>
          item.address?.house_number === String(address.altura) &&
          item.display_name.includes(`Partido de ${partido}`),
      )
      .map((item) => ({
        lat: Number(item.lat),
        lng: Number(item.lon),
        detalle: item.display_name,
      }))
      .filter((punto) => dentroDe(limites, punto));
  },
};

type GeorefResponse = {
  direcciones?: {
    nomenclatura: string;
    altura?: { valor: number | string | null };
    ubicacion?: { lat: number | null; lon: number | null };
  }[];
};

/** Geocodificador oficial de datos.gob.ar. Resuelve esquinas y nombres abreviados. */
export const georef: Provider = {
  id: "georef",
  pausaMs: 400,
  async buscar(address, mercado, get) {
    if (address.altura === null && address.cruce === null) return [];
    const found = await consultarGeoref(address, mercado, get);
    if (found.length > 0) return found;
    // El nomenclador suele tener "Dinamarca" donde el aviso dice "Pasaje Dinamarca".
    const calle = address.calle.replace(/^(avenida|pasaje)\s+/i, "");
    return calle === address.calle ? [] : consultarGeoref({ ...address, calle }, mercado, get);
  },
};

async function consultarGeoref(address: ParsedAddress, { partido, limites }: Mercado, get: FetchJson): Promise<Candidate[]> {
  const url = new URL("https://apis.datos.gob.ar/georef/api/direcciones");
  url.search = new URLSearchParams({
    direccion:
      address.altura === null
        ? `${address.calle} y ${address.cruce}`
        : `${address.calle} ${address.altura}`,
    departamento: partido,
    provincia: "06",
    max: "5",
  }).toString();
  const body = (await get(url)) as GeorefResponse;
  return (body.direcciones ?? []).flatMap((item) => {
    const { lat, lon } = item.ubicacion ?? {};
    if (typeof lat !== "number" || typeof lon !== "number") return [];
    const point = { lat, lng: lon, detalle: item.nomenclatura };
    return dentroDe(limites, point) ? [point] : [];
  });
}
