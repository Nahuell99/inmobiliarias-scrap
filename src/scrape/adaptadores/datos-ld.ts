import type { HTMLElement } from "node-html-parser";

export type InmuebleLd = {
  "@type"?: string;
  name?: string;
  description?: string;
  offers?: { price?: number | string; priceCurrency?: string };
  address?: { streetAddress?: string; addressLocality?: string };
  geo?: { latitude?: number | string; longitude?: number | string };
  additionalProperty?: { name?: string; value?: number | string }[];
};

/** Datos estructurados de una ficha (schema.org). */
export function inmuebleLd(documento: HTMLElement, tipo: string): InmuebleLd | null {
  for (const script of documento.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const datos = JSON.parse(script.innerHTML) as InmuebleLd;
      if (datos["@type"] === tipo) return datos;
    } catch {
      // Un bloque con JSON roto no impide leer los demás.
    }
  }
  return null;
}

export function precioLd({ offers }: InmuebleLd): string | null {
  return offers?.price ? `${offers.priceCurrency ?? "$"} ${offers.price}` : null;
}
