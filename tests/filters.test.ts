import { describe, expect, it } from "vitest";
import type { CatalogProperty } from "../src/domain/catalog.js";
import { circlePolygon, toGeoJson } from "../src/domain/geojson.js";
import { distanciaKm } from "../src/domain/location.js";
import {
  applyFilters,
  countActive,
  EMPTY_FILTERS,
  parseAmount,
  parseFilters,
  serializeFilters,
} from "../src/ui/filters.js";

const casa = (id: number, extra: Partial<CatalogProperty> = {}) =>
  ({
    id,
    direccion: `Calle ${id}`,
    partido: "Lanús",
    zona: "Lanús Oeste",
    precio: 90000,
    costoConGastos: 97650,
    lat: -34.7,
    lng: -58.4,
    ubicacion: "aviso",
    resultado: "Falta verificar",
    descartada: false,
    shortlist: false,
    fuentes: [],
    avisos: 1,
    otrosMotivos: [],
    alquiladaReservada: null,
    ...extra,
  }) as CatalogProperty;
it("abre en el partido principal y deja elegir otro o todos", () => {
  const casas = [casa(1), casa(2, { partido: "Lomas de Zamora" })];
  const con = (query: string, vista = false) => ids(applyFilters(casas, parseFilters(new URLSearchParams(query), vista), vista));
  expect([con(""), con("partido=Lomas de Zamora"), con("partido=todos")]).toEqual([[1], [2], [1, 2]]);
  for (const [query, vista] of [["", false], ["partido=todos", false], ["", true], ["partido=Lan%C3%BAs", true]] as const) {
    expect(serializeFilters(parseFilters(new URLSearchParams(query), vista), null, vista).toString()).toBe(query);
  }
  expect(countActive(parseFilters(new URLSearchParams("partido=todos"), false))).toBe(1);
});

it("busca en las descripciones cuando ya llegaron", () => {
  const casas = [casa(1), casa(2, { detalles: "Quincho" })];
  const buscar = (textos: Map<number, string> | null) => ids(applyFilters(casas, { ...EMPTY_FILTERS, q: "quincho" }, false, textos));
  expect(buscar(null)).toEqual([2]);
  expect(buscar(new Map([[1, "casa con quincho y parrilla"]])).sort()).toEqual([1, 2]);
});

it("esconde lo que ya no está disponible solo si se pide", () => {
  const casas = [casa(1), casa(2, { alquiladaReservada: "Alquilada" }), casa(3, { otrosMotivos: ["Vendido"] }), casa(4, { publicada: false })];
  const con = (query: string) => ids(applyFilters(casas, parseFilters(new URLSearchParams(query), false), false));
  expect([con(""), con("disponibles=1")]).toEqual([[1, 2, 3, 4], [1]]);
  expect(serializeFilters(parseFilters(new URLSearchParams("disponibles=1"), false), null, false).toString()).toBe("disponibles=1");
});

it("filtra por novedad", () => {
  const hoy = new Date().toISOString();
  const casas = [
    casa(1, { agregadaEl: hoy, publicada: true }),
    casa(2, { agregadaEl: "2020-01-01T00:00:00.000Z", publicada: false }),
    casa(3, { precioAnterior: 95_000 }),
    casa(4, { precioAnterior: 80_000 }),
  ].map((item) => ({ agregadaEl: null, precioAnterior: null, publicada: null, ...item }));
  const filtrar = (novedad: string) =>
    ids(applyFilters(casas, { ...EMPTY_FILTERS, novedad }, false)).sort();
  expect(filtrar("agregadas")).toEqual([1, 2]);
  expect(filtrar("semana")).toEqual([1]);
  expect(filtrar("bajaron")).toEqual([3]);
  expect(filtrar("retiradas")).toEqual([2]);
  expect(filtrar("publicadas")).toEqual([1]);
});
it("muestra una sola casa por grupo, elegida entre las que pasan el filtro", () => {
  const casas = [
    casa(1, { duplicateGroupId: "grupo-1", precio: 90_000, publicada: null }),
    casa(2, { duplicateGroupId: "grupo-1", precio: 70_000, publicada: null }),
    casa(3),
  ];
  const filtrar = (cambios = {}, vista = false) => ids(applyFilters(casas, { ...EMPTY_FILTERS, ...cambios }, vista)).sort();
  expect(filtrar()).toEqual([2, 3]);
  expect(filtrar({ precioMin: "80000" })).toEqual([1, 3]);
  expect(filtrar({ ocultarDuplicados: false })).toEqual([1, 2, 3]);
  expect(filtrar({ soloVariosAvisos: true })).toEqual([2]);
  // En la shortlist se ven todas las que elegiste.
  for (const item of casas) item.shortlist = true;
  expect(filtrar({}, true)).toEqual([1, 2, 3]);
});
const ids = (items: CatalogProperty[]) => items.map((item) => item.id);

describe("filtros", () => {
  it("van y vuelven por la URL en las dos vistas", () => {
    for (const vista of [false, true]) {
      const filters = {
        ...parseFilters(new URLSearchParams(), vista),
        q: "patio y fondo",
        precioMax: "150.000",
        ubicacion: "cuadra" as const,
        ocultarDescartadas: false,
        sort: "resultado" as const,
        dir: "desc" as const,
      };
      expect(parseFilters(serializeFilters(filters, 5, vista), vista)).toEqual(filters);
    }
  });

  it("cuentan solo lo que achica la lista", () => {
    expect(countActive(EMPTY_FILTERS)).toBe(0);
    expect(countActive({ ...EMPTY_FILTERS, zona: "Gerli", sort: "precio" })).toBe(1);
  });

  it("entienden montos con punto de miles", () => {
    expect(parseAmount("150.000")).toBe(150000);
    expect(parseAmount("150000")).toBe(150000);
    expect(parseAmount("144,5")).toBe(144.5);
    expect(parseAmount("abc")).toBeNull();
  });

  it("buscan todas las palabras, sin importar orden ni acentos", () => {
    const items = [casa(1, { detalles: "Jardín al fondo" }), casa(2, { detalles: "Fondo libre" })];
    expect(ids(applyFilters(items, { ...EMPTY_FILTERS, q: "fondo jardin" }, false))).toEqual([1]);
  });

  it("dejan los datos faltantes al final en ambos sentidos", () => {
    const items = [casa(1, { precio: null }), casa(2, { precio: 50000 }), casa(3)];
    const sorted = (dir: "asc" | "desc") =>
      ids(applyFilters(items, { ...EMPTY_FILTERS, sort: "precio", dir }, false));
    expect(sorted("asc")).toEqual([2, 3, 1]);
    expect(sorted("desc")).toEqual([3, 2, 1]);
  });

  it("no muestran casas sin precio cuando hay tope", () => {
    const items = [casa(1, { precio: null }), casa(2)];
    expect(ids(applyFilters(items, { ...EMPTY_FILTERS, precioMax: "150000" }, false))).toEqual([2]);
  });
});

describe("GeoJSON", () => {
  it("lleva la precisión y omite lo que no tiene punto", () => {
    const { features } = toGeoJson([
      casa(1),
      casa(2, { ubicacion: "cuadra" }),
      casa(3, { lat: null, lng: null, ubicacion: "desconocida" }),
    ]);
    expect(features.map((f) => [f.id, f.properties.exacta, f.properties.radio_m])).toEqual([
      [1, true, 0],
      [2, false, 120],
    ]);
    expect(features[0].geometry.coordinates).toEqual([-58.4, -34.7]);
  });

  it("dibuja el círculo con el radio pedido", () => {
    const center = { lat: -34.7, lng: -58.4 };
    for (const [lng, lat] of circlePolygon(center, 900).geometry.coordinates[0]) {
      expect(distanciaKm(center, { lat, lng })).toBeCloseTo(0.9, 1);
    }
  });
});
