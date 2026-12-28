import { describe, expect, it } from "vitest";
import { mentionsOtherTown, parseAddress } from "../src/domain/address.js";
import { addressPrecision, asNumber, mapPrecision } from "../src/domain/normalize.js";

describe("parseAddress", () => {
  it.each([
    ["Formosa 2985", "Formosa", 2985, false],
    ["Formosa 1200", "Formosa", 1200, true],
    ["Aberastain al 4000", "Aberastain", 4000, true],
    ["Salcedo Al 1276", "Salcedo", 1276, true],
    ["9 de Julio 2442", "9 de Julio", 2442, false],
    ["AV. 9 DE JULIO 2646", "Avenida 9 DE JULIO", 2646, false],
    ["Cnel Delia 2420", "Coronel Delia", 2420, false],
    ["PRINGLES 3367 dto 4 P.B", "PRINGLES", 3367, false],
    ["Peron, Juan D., Pte. 3200", "Peron, Juan D., Presidente", 3200, true],
    ["Rojas y Acevedo 500", "Rojas y Acevedo", 500, true],
    ["Lisandro de la Torre 1215", "Lisandro de la Torre", 1215, false],
    ["PIEDRA BUENA 27", "PIEDRA BUENA", 27, false],
  ])("%s", (text, calle, altura, aproximada) => {
    expect(parseAddress(text)).toEqual({ calle, altura, cruce: null, aproximada });
  });

  it("reconoce una esquina", () => {
    expect(parseAddress("Manuela Pedraza y Ucrania")).toEqual({
      calle: "Manuela Pedraza",
      altura: null,
      cruce: "Ucrania",
      aproximada: true,
    });
  });

  it("no toma el número de una casa interna como altura", () => {
    expect(parseAddress("Chaco monoblock 10 casa 97")).toMatchObject({ calle: "Chaco", altura: null });
  });

  it.each([null, "", "No informada", "Sin dirección en el aviso (ref. 45985568)"])(
    "sin dirección: %s",
    (text) => expect(parseAddress(text)).toBeNull(),
  );
});

describe("precisión", () => {
  it("nunca marca como exacta una altura aproximada", () => {
    expect(mapPrecision("Por dirección", "Formosa al 1800")).toBe("cuadra");
    expect(mapPrecision("Por dirección", "Formosa 1800")).toBe("cuadra");
    expect(mapPrecision("Por dirección", "Formosa 1732")).toBe("direccion_exacta");
    expect(mapPrecision("Del aviso", "Formosa al 1800")).toBe("aviso");
    expect(addressPrecision("Llavallol")).toBe("zona");
  });

  it("distingue otra localidad de una calle con ese nombre", () => {
    expect(mentionsOtherTown("Juncal 638 Temperley")).toBe(true);
    expect(mentionsOtherTown("Marco Avellaneda 1700")).toBe(false);
  });
});

it("asNumber entiende miles y decimales", () => {
  expect(asNumber("89.000")).toBe(89000);
  expect(asNumber("144,4")).toBe(144.4);
  expect(asNumber("144.4")).toBe(144.4);
  expect(asNumber("1.250.000,50")).toBe(1250000.5);
  expect(asNumber("Consultar")).toBeNull();
});
