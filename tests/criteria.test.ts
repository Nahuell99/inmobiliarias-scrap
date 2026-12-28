import { describe, expect, it } from "vitest";
import {
  costoConGastos,
  esCandidata,
  CRITERIOS_EN_BLANCO,
  evaluar,
  otrosDatosAVerificar,
  otrosMotivos,
  sinConfigurar,
  validarCriterios,
  type Criterios,
  type DatosEvaluables,
} from "../src/domain/criteria.js";
import { detectorDe, RASGOS_SUGERIDOS, textoDelAviso } from "../src/domain/rasgos.js";

const CRITERIOS: Criterios = {
  obligatorios: ["independiente", "habitable", "patio", "ampliable"],
  minimos: {},
  rasgos: [],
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

describe("criterios propios", () => {
  const con = (cambios: Partial<Criterios>) => ({ ...CRITERIOS_EN_BLANCO, ...cambios });
  const PILETA = { nombre: "Pileta", palabras: ["pileta"], excepto: [], obligatorio: true };

  it("en blanco no descarta ninguna casa", () => {
    expect(sinConfigurar(CRITERIOS_EN_BLANCO)).toBe(true);
    expect(evaluar({ ...COMPLETA, independiente: "No", precio: 900_000 }, CRITERIOS_EN_BLANCO)).toMatchObject({
      resultado: "Cumple según el aviso", entraEnPresupuesto: "Sin tope",
    });
  });

  it("solo decide lo que se marcó como obligatorio", () => {
    const ph = { ...COMPLETA, independiente: "No" };
    expect(evaluar(ph, con({ obligatorios: ["habitable"] })).resultado).toBe("Cumple según el aviso");
    expect(evaluar(ph, con({ obligatorios: ["habitable", "independiente"] })).resultado).toBe("No cumple");
  });

  it("los mínimos descartan, y sin el dato queda a verificar", () => {
    const criterios = con({ minimos: { dormitorios: 3 } });
    const dormitorios = (cuantos: number | null) => evaluar({ ...COMPLETA, dormitorios: cuantos }, criterios).resultado;
    expect([dormitorios(3), dormitorios(2), dormitorios(null)]).toEqual(["Cumple según el aviso", "No cumple", "Falta verificar"]);
  });

  it("una característica obligatoria decide, y una informativa no", () => {
    const casa = (pileta: string) => ({ ...COMPLETA, rasgos: { pileta } });
    const resultados = ["Sí", "No", "No informa"].map((valor) => evaluar(casa(valor), con({ rasgos: [PILETA] })).resultado);
    expect(resultados).toEqual(["Cumple según el aviso", "No cumple", "Falta verificar"]);
    expect(evaluar(casa("No"), con({ rasgos: [{ ...PILETA, obligatorio: false }] })).resultado).toBe("Cumple según el aviso");
  });

  it("no deja guardar una característica vacía o repetida", () => {
    expect(validarCriterios(con({ rasgos: [PILETA, { ...PILETA, nombre: "PILETA" }] }))).toHaveProperty("rasgos");
    expect(validarCriterios(con({ rasgos: [{ ...PILETA, palabras: [] }] }))).toHaveProperty("rasgos");
    expect(validarCriterios(con({ minimos: { banos: 0 } }))).toHaveProperty("banos");
  });
});

describe("buscar una característica en el aviso", () => {
  const pileta = detectorDe(RASGOS_SUGERIDOS[0]);
  const lee = (texto: string) => pileta(textoDelAviso(null, texto));

  it.each([
    ["Parque con PILETA climatizada", "Sí"],
    ["Fondo libre. Piscinas de natación y quincho", "Sí"],
    ["Lavadero con pileta de lavar", "No informa"],
    ["Mesada con pileta en acero. Al fondo, pileta de material", "Sí"],
    ["Baño con inodoro, bidet, pileta", "No informa"],
    ["Patio sin pileta", "No"],
    ["No tiene pileta", "No"],
    ["Amplio fondo con espacio para pileta", "A verificar"],
    ["Posibilidad de construir una pileta", "A verificar"],
    ["Quincho y parrilla", "No informa"],
  ])("%s: %s", (texto, esperado) => expect(lee(texto)).toBe(esperado));

  it("acepta tildes, plurales y frases de varias palabras", () => {
    const detectar = detectorDe({ palabras: ["Galpón", "entrada de auto"], excepto: [] });
    expect(["Dos galpones", "entrada  de autos", "galponcito"].map((texto) => detectar(textoDelAviso(null, texto)))).toEqual(["Sí", "Sí", "No informa"]);
  });
});
