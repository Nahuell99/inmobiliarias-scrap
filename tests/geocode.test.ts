import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../src/db/client.js";
import { resolveLocation, type LocationRow } from "../src/domain/location.js";
import { geocodeMissing } from "../src/geocode/run.js";
import { ProviderError } from "../src/geocode/providers.js";

let db: Database.Database;
const CENTRO = { lat: -34.7, lng: -58.4 };

function addProperty(id: number, direccion: string, point: { lat: number; lng: number } | null = null, precision = "aviso") {
  db.prepare(
    `INSERT INTO properties (id, market_id, partido, direccion_publicada, zona, lat, lng, precision_mapa, imported_at, updated_at)
     VALUES (?, 'lanus', 'Lanús', ?, 'Lanús Oeste', ?, ?, ?, '', '')`,
  ).run(id, direccion, point?.lat ?? null, point?.lng ?? null, precision);
}
const located = (id: number) =>
  resolveLocation(db.prepare("SELECT * FROM properties WHERE id = ?").get(id) as LocationRow);
const house = (lat: number, lng: number, numero: string, partido = "Partido de Lanús") => ({
  lat: String(lat),
  lon: String(lng),
  display_name: `${numero}, Formosa, ${partido}`,
  address: { house_number: numero },
});

beforeEach(() => {
  db = new Database(":memory:");
  migrate(db);
  addProperty(1, "Referencia 123", CENTRO);
});

async function run(reply: (url: URL) => unknown, extra = {}) {
  const urls: URL[] = [];
  const summary = await geocodeMissing(db, {
    cacheFile: null,
    sleep: async () => {},
    fetchJson: async (url) => {
      urls.push(url);
      return reply(url);
    },
    ...extra,
  });
  return { summary, urls };
}

describe("geocodeMissing", () => {
  it("no consulta las casas con punto del aviso ni repite las cacheadas", async () => {
    addProperty(2, "Formosa 1732");
    addProperty(3, "FORMOSA  1732");
    const first = await run(() => [house(-34.69, -58.41, "1732")]);
    expect(first.urls).toHaveLength(1);
    expect(located(3)).toEqual({ point: { lat: -34.69, lng: -58.41 }, ubicacion: "direccion_exacta" });

    const second = await run(() => {
      throw new Error("no tenía que consultar");
    });
    expect(second.urls).toHaveLength(0);
    expect(second.summary.desdeCache).toBe(2);
  });

  it("una altura redonda queda como cuadra aunque el servicio dé una puerta", async () => {
    addProperty(2, "Formosa al 1800");
    await run(() => [house(-34.69, -58.41, "1800")]);
    expect(located(2).ubicacion).toBe("cuadra");
  });

  it("elige la homónima cercana y descarta otro partido", async () => {
    addProperty(2, "Formosa 1732");
    await run(() => [
      house(-34.7001, -58.4001, "1732", "Partido de Avellaneda"),
      house(-34.75, -58.35, "1732"),
      house(-34.705, -58.405, "1732"),
    ]);
    expect(located(2).point).toEqual({ lat: -34.705, lng: -58.405 });
  });

  it("si Nominatim solo encuentra la calle, usa Georef", async () => {
    addProperty(2, "Cnel Delia 2420");
    const { urls } = await run((url) =>
      url.host.includes("nominatim")
        ? [{ lat: "-34.7", lon: "-58.4", display_name: "Coronel, Partido de Lanús", address: {} }]
        : { direcciones: [{ nomenclatura: "CNL D ELIA 2420", ubicacion: { lat: -34.6859, lon: -58.4148 } }] },
    );
    expect(urls.map((url) => url.host)).toEqual(["nominatim.openstreetmap.org", "apis.datos.gob.ar"]);
    expect(located(2).point).toEqual({ lat: -34.6859, lng: -58.4148 });
  });

  it("si hay dos puntos creíbles no adivina: queda por zona", async () => {
    addProperty(2, "Av. Viamonte 2456");
    await run((url) =>
      url.host.includes("nominatim")
        ? [house(-34.705, -58.405, "2456"), house(-34.69, -58.39, "2456")]
        : { direcciones: [] },
    );
    expect(located(2)).toEqual({ point: CENTRO, ubicacion: "zona" });
  });

  it("Georef reintenta sin Pasaje o Avenida", async () => {
    addProperty(2, "Pasaje Dinamarca 446");
    const { urls } = await run((url) => {
      if (url.host.includes("nominatim")) return [];
      const found = url.searchParams.get("direccion") === "Dinamarca 446";
      return {
        direcciones: found
          ? [{ nomenclatura: "DINAMARCA 446", ubicacion: { lat: -34.705, lon: -58.405 } }]
          : [],
      };
    });
    expect(urls).toHaveLength(3);
    expect(located(2).ubicacion).toBe("direccion_exacta");
  });

  it("sin calle usable cae en el centro de la zona, sin consultar", async () => {
    addProperty(2, "No informada", null, "zona");
    addProperty(3, "Juncal 638 Temperley");
    const { urls } = await run(() => []);
    expect(urls).toHaveLength(0);
    expect(located(2)).toEqual({ point: CENTRO, ubicacion: "zona" });
    expect(located(3)).toEqual({ point: null, ubicacion: "desconocida" });
  });

  it("un punto del aviso fuera de Lanús no se usa", async () => {
    addProperty(2, "Aberastain al 4000", { lat: -34.625, lng: -58.379 });
    await run(() => [house(-34.71, -58.41, "4000")]);
    expect(located(2)).toEqual({ point: { lat: -34.71, lng: -58.41 }, ubicacion: "cuadra" });
  });

  it("ante un bloqueo corta, no cachea el error y después retoma", async () => {
    addProperty(2, "Formosa 1732");
    addProperty(3, "Formosa 1735");
    const blocked = await run(() => {
      throw new ProviderError("429", true);
    });
    expect(blocked.urls).toHaveLength(1);
    expect(blocked.summary.cortada).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM geocode_cache").get()).toEqual({ n: 0 });

    const retry = await run((url) => {
      const numero = /(\d+), Lan/.exec(url.searchParams.get("q")!)![1];
      return [house(-34.69, -58.41, numero)];
    });
    expect(retry.summary.encontradas).toBe(2);
  });
});

it("el punto del aviso con altura aproximada no se presenta como exacto", () => {
  addProperty(2, "Pico 3400", CENTRO);
  expect(located(1).ubicacion).toBe("aviso");
  expect(located(2).ubicacion).toBe("aviso_aprox");
});
