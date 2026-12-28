import { describe, expect, it } from "vitest";
import { mentionsOtherTown } from "../src/domain/address.js";
import { comparar, cuadra, fichaDe, type Comparable } from "../src/domain/duplicados.js";
import { puntoPlanilla } from "../src/domain/location.js";
import { esZonaprop, idZonaprop, mercadoDe, MERCADOS, partidoCanonico, zonaConocida } from "../src/domain/mercados.js";
import { categoriasDelMapa } from "../src/scrape/adaptadores/argencasas.js";
import { ubicacion } from "../src/scrape/normalizar.js";
import { normalizeZone } from "../src/domain/normalize.js";

const lomas = MERCADOS.find(({ id }) => id === "lomas")!;

describe("mercados", () => {
  it("reconoce el partido aunque cada web lo escriba distinto", () => {
    for (const texto of ["Lomas De Zamora (Partido)", "lomas de zamora", "Partido de Lomas de Zamora", "Banfield", "Temperley"]) {
      expect(partidoCanonico(texto)).toBe("Lomas de Zamora");
    }
    expect(partidoCanonico("LANUS")).toBe("Lanús");
    expect(partidoCanonico("Quilmes")).toBe("Quilmes");
    expect(ubicacion(normalizeZone("Remedios de Escalada Este"), null)).toEqual({ zona: "Remedios de Escalada", partido: "Lanús" });
    expect(ubicacion(normalizeZone("BANFIELD OESTE"), null)).toEqual({ zona: "Banfield", partido: "Lomas de Zamora" });
    // Gerli está partido entre dos: si la web dice Avellaneda, no es de Lanús.
    expect(ubicacion("Gerli", "Avellaneda").partido).toBe("Avellaneda");
  });

  it("ninguna zona es de dos mercados y cada uno tiene su portal", () => {
    const formas = MERCADOS.flatMap(({ zonas }) => Object.entries(zonas).flatMap(([nombre, otras]) => [nombre, ...otras]));
    expect(new Set(formas).size).toBe(formas.length);
    expect(MERCADOS.map(idZonaprop)).toEqual(["zonaprop", "zonaprop-lomas"]);
    expect([esZonaprop("zonaprop-lomas"), esZonaprop("otra"), esZonaprop(null)]).toEqual([true, false, false]);
    expect([zonaConocida("banfield")?.mercado, mercadoDe("Avellaneda")]).toEqual([lomas, null]);
  });

  it("un punto vale solo dentro del partido de la casa", () => {
    const temperley = { lat: -34.78, lng: -58.4 };
    expect(puntoPlanilla({ ...temperley, partido: "Lomas de Zamora" })).toEqual(temperley);
    expect(puntoPlanilla({ ...temperley, partido: "Lanús" })).toBeNull();
    expect(mentionsOtherTown("Juncal 638 Temperley", "Lanús")).toBe(true);
    expect(mentionsOtherTown("Juncal 638 Temperley", "Lomas de Zamora")).toBe(false);
    expect(mentionsOtherTown("Juncal 638 Lanús", "Lomas de Zamora")).toBe(true);
  });

  it("la misma dirección en dos partidos son dos casas", () => {
    const casa: Comparable = {
      direccion: "San Martín 1520", zona: null, partido: "Lanús", tipo: "Casa", precio: 90_000,
      ambientes: 3, m2Cubiertos: 80, m2Terreno: 200, lat: null, lng: null,
    };
    const [a, b] = [fichaDe(casa)!, fichaDe({ ...casa, partido: "Lomas de Zamora" })!];
    expect(comparar(a, fichaDe(casa)!)?.veredicto).toBe("misma");
    expect(cuadra(a)).not.toBe(cuadra(b));
  });

  it("de una web de Argencasas lee las categorías de los partidos que se siguen", () => {
    const urls = ["casas-venta-gerli-este", "ph-venta-banfield", "casas-venta-lomas-de-zamora-partido", "casas-venta-quilmes", "locales-venta-lanus"];
    const xml = urls.map((ruta) => `<loc>https://x.com.ar/${ruta}</loc>`).join("");
    expect(categoriasDelMapa(xml).map((url) => url.split("/").at(-1))).toEqual(urls.slice(0, 3));
  });
});
