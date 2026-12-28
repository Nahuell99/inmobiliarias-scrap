import { describe, expect, it } from "vitest";
import {
  costoConGastos,
  esCandidata,
  evaluar,
  otrosDatosAVerificar,
  otrosMotivos,
  validarCriterios,
  type Criterios,
  type DatosEvaluables,
} from "../src/domain/criteria.js";

const CRITERIOS: Criterios = {
  precioMaximo: 150_000,
  libresPatioConfirmado: 40,
  libresSinPatio: 15,
  libresAmpliacion: 80,
  gastosCompraPct: 0.085,
};
const COMPLETA: DatosEvaluables = {
  precio: 89_000,
  m2Libres: 100,
  independiente: "Sí",
  habitable: "Sí",
  patioSegunAviso: null,
  ampliableSegunAviso: null,
};
const resultado = (datos: Partial<DatosEvaluables>, criterios: Partial<Criterios> = {}) =>
  evaluar({ ...COMPLETA, ...datos }, { ...CRITERIOS, ...criterios }).resultado;

describe("resultado", () => {
  it("cumple con los cuatro requisitos y el precio", () => {
    expect(evaluar(COMPLETA, CRITERIOS)).toEqual({
      entraEnPresupuesto: "Sí",
      patio: "Sí",
      ampliable: "Sí",
      requisitosConfirmados: 4,
      resultado: "Cumple según el aviso",
    });
  });

  it("falta verificar si algún requisito no está confirmado", () => {
    expect(resultado({ habitable: "A verificar" })).toBe("Falta verificar");
    expect(resultado({ independiente: null })).toBe("Falta verificar");
  });

  it("no cumple con un solo No", () => {
    expect(resultado({ independiente: "No" })).toBe("No cumple");
    expect(resultado({ habitable: "No" })).toBe("No cumple");
    expect(resultado({ m2Libres: 5 })).toBe("No cumple");
  });

  it("sin precio y fuera de presupuesto", () => {
    expect(resultado({ precio: null })).toBe("Sin precio");
    expect(resultado({ precio: 150_001 })).toBe("Fuera de presupuesto");
    expect(resultado({ precio: 150_000 })).toBe("Cumple según el aviso");
  });

  it("un No pesa más que el precio, como en la planilla", () => {
    expect(resultado({ independiente: "No", precio: 200_000 })).toBe("No cumple");
    expect(resultado({ independiente: "No", precio: null })).toBe("No cumple");
  });

  it("bajar el tope a USD 80.000 deja afuera una casa de USD 89.000", () => {
    expect(resultado({}, { precioMaximo: 80_000 })).toBe("Fuera de presupuesto");
  });
});

describe("patio y ampliación", () => {
  const evaluarLibres = (m2Libres: number | null) => evaluar({ ...COMPLETA, m2Libres }, CRITERIOS);

  it.each([
    [null, "A verificar", "A verificar"],
    [0, "No", "A verificar"],
    [14.9, "No", "A verificar"],
    [15, "A verificar", "A verificar"],
    [39.9, "A verificar", "A verificar"],
    [40, "Sí", "A verificar"],
    [80, "Sí", "Sí"],
  ])("%s m² libres", (libres, patio, ampliable) => {
    expect(evaluarLibres(libres)).toMatchObject({ patio, ampliable });
  });

  it("lo que dice el aviso manda sobre los metros", () => {
    const datos = { ...COMPLETA, m2Libres: 3, patioSegunAviso: "Sí", ampliableSegunAviso: "Sí" };
    expect(evaluar(datos, CRITERIOS)).toMatchObject({ patio: "Sí", ampliable: "Sí" });
  });
});

it("el costo con gastos de USD 89.000 es USD 96.565", () => {
  expect(costoConGastos(89_000, CRITERIOS)).toBe(96_565);
  expect(costoConGastos(null, CRITERIOS)).toBeNull();
});

it("rechaza criterios imposibles", () => {
  expect(validarCriterios(CRITERIOS)).toEqual({});
  expect(validarCriterios({ ...CRITERIOS, precioMaximo: 0 })).toHaveProperty("precioMaximo");
  expect(validarCriterios({ ...CRITERIOS, precioMaximo: NaN })).toHaveProperty("precioMaximo");
  expect(validarCriterios({ ...CRITERIOS, libresSinPatio: 50 })).toHaveProperty("libresSinPatio");
  expect(validarCriterios({ ...CRITERIOS, gastosCompraPct: 8.5 })).toHaveProperty("gastosCompraPct");
});

it("separa lo que el motor no evalúa", () => {
  const motivos = otrosMotivos("Es PH o comparte el terreno; Fuera de la zona preferida; Supera USD 150.000; Vendido");
  expect(motivos).toEqual(["Fuera de la zona preferida", "Vendido"]);
  expect(otrosDatosAVerificar("lote propio, zona, ampliación, tamaño del patio para pileta")).toEqual([
    "zona",
    "tamaño del patio para pileta",
  ]);
  expect(esCandidata("Falta verificar", [])).toBe(true);
  expect(esCandidata("Falta verificar", motivos)).toBe(false);
  expect(esCandidata("Fuera de presupuesto", [])).toBe(false);
});
