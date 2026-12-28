import type { Criterios } from "../domain/criteria";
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
  const items: [string, string | null, string][] = [
    ["Independiente", property.independiente, independiente(property.independiente)],
    ["Habitable", property.habitable, habitable(property.habitable)],
    ["Patio", property.patio, patio(property, criterios)],
    ["Ampliable", property.ampliable, ampliable(property, criterios)],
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
  const tope = moneyOrMissing(criterios.precioMaximo);
  return valor <= criterios.precioMaximo
    ? `${moneyOrMissing(valor)} entra en el tope de ${tope}.`
    : `${moneyOrMissing(valor)} supera el tope de ${tope}.`;
}
