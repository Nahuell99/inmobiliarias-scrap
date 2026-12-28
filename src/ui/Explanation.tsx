import { CAMPOS_MINIMOS, llegaAlMinimo, MINIMOS, type Criterios, type Requisito } from "../domain/criteria";
import { claveDeRasgo } from "../domain/rasgos";
import { formatNumber, moneyOrMissing, textOrMissing } from "./format";
import type { CatalogProperty } from "./types";

/** Por qué la casa quedó en su resultado, con los criterios vigentes. */
export function Explanation({
  property,
  criterios,
}: {
  property: CatalogProperty;
  criterios: Criterios;
}) {
  // Lo que no es obligatorio se muestra igual, aclarando que no decidió nada.
  const requisito = (clave: Requisito, nombre: string, motivo: string): [string, string | null, string] => [
    nombre, property[clave], criterios.obligatorios.includes(clave) ? motivo : `${motivo} ${NO_DECIDE}`,
  ];
  const items: [string, string | null, string][] = [
    requisito("independiente", "Independiente", independiente(property.independiente)),
    requisito("habitable", "Habitable", habitable(property.habitable)),
    requisito("patio", "Patio", patio(property, criterios)),
    requisito("ampliable", "Ampliable", ampliable(property, criterios)),
    ...CAMPOS_MINIMOS.flatMap((campo): [string, string, string][] => {
      const minimo = criterios.minimos[campo];
      if (minimo === undefined) return [];
      const tiene = property[campo];
      return [[MINIMOS[campo], llegaAlMinimo(tiene, minimo), `${tiene === null ? "El aviso no lo dice" : `Tiene ${formatNumber(tiene)}`}; pediste ${formatNumber(minimo)} o más.`]];
    }),
    ...criterios.rasgos.map((rasgo): [string, string, string] => {
      const valor = property.rasgos[claveDeRasgo(rasgo)] ?? "No informa";
      return [rasgo.nombre, valor, rasgo.obligatorio ? RASGO[valor] : `${RASGO[valor]} ${NO_DECIDE}`];
    }),
    ["Precio", property.entraEnPresupuesto, precio(property, criterios)],
  ];
  return (
    <>
      <h3>Por qué quedó en “{textOrMissing(property.resultado)}”</h3>
      <ul className="explicacion">
        {items.map(([nombre, valor, motivo]) => (
          <li key={nombre} className={valor === "No" ? "no" : valor === "Sí" ? "si" : undefined}>
            <strong>
              {nombre}: {textOrMissing(valor)}.
            </strong>{" "}
            {motivo}
          </li>
        ))}
      </ul>
      {property.otrosMotivos.length > 0 ? (
        <p className="honest">
          Además, la planilla anotó: {property.otrosMotivos.join(", ").toLowerCase()}. No cambia el
          resultado.
        </p>
      ) : null}
      {property.otrosDatosAVerificar.length > 0 ? (
        <p className="muted">También conviene verificar: {property.otrosDatosAVerificar.join(", ")}.</p>
      ) : null}
    </>
  );
}

const NO_DECIDE = "No es obligatorio.";
const RASGO: Record<string, string> = {
  Sí: "El aviso lo nombra.",
  No: "El aviso dice que no tiene.",
  "A verificar": "El aviso habla de que se podría hacer.",
  "No informa": "El aviso no lo nombra.",
};

function independiente(valor: string | null): string {
  if (valor === "Sí") return "El aviso indica lote propio.";
  if (valor === "No") return "Es PH o comparte el terreno.";
  return "El aviso no aclara si el lote es propio.";
}

function habitable(valor: string | null): string {
  if (valor === "Sí") return "El aviso la describe en buen estado.";
  if (valor === "No") return "El aviso habla de refacción, reciclado o mal estado.";
  return "El aviso no lo dice o se contradice.";
}

function patio({ patioSegunAviso, m2Libres }: CatalogProperty, criterios: Criterios): string {
  if (patioSegunAviso === "Sí") return "El aviso nombra patio, jardín o fondo.";
  if (patioSegunAviso !== null) return "Lo indica la planilla.";
  if (m2Libres === null) return "El aviso no nombra patio ni permite calcular los metros libres.";
  const libres = `Tiene ${formatNumber(m2Libres)} m² libres`;
  if (m2Libres >= criterios.libresPatioConfirmado) {
    return `${libres}: se confirma desde ${formatNumber(criterios.libresPatioConfirmado)}.`;
  }
  if (m2Libres < criterios.libresSinPatio) {
    return `${libres}: con menos de ${formatNumber(criterios.libresSinPatio)} se da por descartado.`;
  }
  return `${libres}: hacen falta ${formatNumber(criterios.libresPatioConfirmado)} para confirmarlo.`;
}

function ampliable({ ampliableSegunAviso, m2Libres }: CatalogProperty, criterios: Criterios): string {
  if (ampliableSegunAviso === "Sí") return "Lo dice el aviso.";
  if (ampliableSegunAviso !== null) return "Lo indica la planilla.";
  if (m2Libres === null) return "No se pueden calcular los metros libres.";
  const libres = `Tiene ${formatNumber(m2Libres)} m² libres`;
  const minimo = formatNumber(criterios.libresAmpliacion);
  return m2Libres >= criterios.libresAmpliacion
    ? `${libres}: se confirma desde ${minimo}.`
    : `${libres}, menos de ${minimo}. Puede ampliarse hacia arriba.`;
}

function precio({ precio: valor }: CatalogProperty, criterios: Criterios): string {
  if (valor === null) return "El aviso no publica precio.";
  if (criterios.precioMaximo === null) return `${moneyOrMissing(valor)}. No elegiste un tope.`;
  const tope = moneyOrMissing(criterios.precioMaximo);
  return valor <= criterios.precioMaximo
    ? `${moneyOrMissing(valor)} entra en el tope de ${tope}.`
    : `${moneyOrMissing(valor)} supera el tope de ${tope}.`;
}
