import { useEffect, useMemo, useRef, useState } from "react";
import {
  contarResultados,
  CRITERIO_CAMPOS,
  evaluar,
  RESULTADOS,
  validarCriterios,
  type Criterios,
} from "../domain/criteria";
import { parseAmount } from "./filters";
import { formatNumber, RESULTADO_COLOR } from "./format";
import type { CatalogPayload } from "./types";

type Props = {
  catalog: CatalogPayload;
  onClose: () => void;
  /** Devuelve el error, o null si se guardó. */
  onSave: (criterios: Criterios) => Promise<string | null>;
};

const CAMPOS: Record<keyof Criterios, { label: string; unidad: string; ayuda: string }> = {
  precioMaximo: {
    label: "Precio máximo",
    unidad: "USD",
    ayuda: "Por encima, la casa queda fuera de presupuesto. Se compara sin sumar gastos.",
  },
  libresPatioConfirmado: {
    label: "Patio confirmado desde",
    unidad: "m² libres",
    ayuda: "También se confirma si el aviso nombra patio, jardín o fondo.",
  },
  libresSinPatio: {
    label: "Sin patio por debajo de",
    unidad: "m² libres",
    ayuda: "Entre este valor y el anterior queda a verificar.",
  },
  libresAmpliacion: {
    label: "Ampliación confirmada desde",
    unidad: "m² libres",
    ayuda: "Con menos queda a verificar, porque puede ampliarse hacia arriba.",
  },
  gastosCompraPct: {
    label: "Gastos de compra",
    unidad: "% del precio",
    ayuda: "Comisión, escribano y sellos. Cambia el costo con gastos, no el resultado.",
  },
};

type Draft = Record<keyof Criterios, string>;

const toDraft = (criterios: Criterios) =>
  Object.fromEntries(
    CRITERIO_CAMPOS.map((campo) => [campo, show(campo, criterios[campo])]),
  ) as Draft;

function show(campo: keyof Criterios, value: number): string {
  if (campo !== "gastosCompraPct") return formatNumber(value);
  return (value * 100).toLocaleString("es-AR", { maximumFractionDigits: 3 });
}

function fromDraft(draft: Draft): Criterios {
  return Object.fromEntries(
    CRITERIO_CAMPOS.map((campo) => {
      const value = parseAmount(draft[campo]) ?? NaN;
      // Se redondea para que 8,5% vuelva a ser exactamente 0,085.
      return [campo, campo === "gastosCompraPct" ? Number((value / 100).toFixed(6)) : value];
    }),
  ) as Criterios;
}

export default function CriteriaDialog({ catalog, onClose, onSave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(() => toDraft(catalog.criterios));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const criterios = useMemo(() => fromDraft(draft), [draft]);
  const errores = validarCriterios(criterios);
  const valido = Object.keys(errores).length === 0;
  const igual = (otros: Criterios) => CRITERIO_CAMPOS.every((campo) => criterios[campo] === otros[campo]);

  // Mismo motor que el servidor: lo que se ve acá es lo que va a quedar.
  const preview = useMemo(() => {
    if (Object.keys(validarCriterios(criterios)).length > 0) return null;
    const nuevos = catalog.properties.map((property) => evaluar(property, criterios).resultado);
    return {
      conteo: contarResultados(nuevos),
      cambian: nuevos.filter((nuevo, index) => nuevo !== catalog.properties[index].resultado).length,
    };
  }, [catalog, criterios]);
  const ahora = useMemo(
    () => contarResultados(catalog.properties.map((property) => property.resultado)),
    [catalog],
  );

  async function submit() {
    if (!valido || saving) return;
    setSaving(true);
    const error = await onSave(criterios);
    setSaving(false);
    if (error) setProblem(error);
    else onClose();
  }

  return (
    <dialog ref={dialog} className="criterios" aria-labelledby="criterios-titulo" onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id="criterios-titulo">Criterios de compra</h2>
        <div className="criterios-campos">
          {CRITERIO_CAMPOS.map((campo) => {
            const { label, unidad, ayuda } = CAMPOS[campo];
            const original = catalog.criteriosPlanilla[campo];
            return (
              <div key={campo} className="criterio">
                <label htmlFor={`criterio-${campo}`}>
                  {label} ({unidad})
                </label>
                <input
                  id={`criterio-${campo}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={draft[campo]}
                  aria-invalid={Boolean(errores[campo])}
                  aria-describedby={`criterio-${campo}-ayuda`}
                  onChange={(event) => {
                    setProblem(null);
                    setDraft((current) => ({ ...current, [campo]: event.target.value }));
                  }}
                />
                <p id={`criterio-${campo}-ayuda`} className={errores[campo] ? "error" : "muted"}>
                  {errores[campo] ?? ayuda}
                  {!errores[campo] && criterios[campo] !== original
                    ? ` En la planilla: ${show(campo, original)}.`
                    : ""}
                </p>
              </div>
            );
          })}
        </div>

        <table className="criterios-vista">
          <thead>
            <tr>
              <th>Resultado</th>
              <th>Ahora</th>
              <th>Con estos valores</th>
            </tr>
          </thead>
          <tbody>
            {RESULTADOS.map((nombre) => {
              const cambia = preview !== null && preview.conteo[nombre] !== ahora[nombre];
              return (
                <tr key={nombre}>
                  <td>
                    <span className="punto" style={{ background: RESULTADO_COLOR[nombre] }} />
                    {nombre}
                  </td>
                  <td>{formatNumber(ahora[nombre])}</td>
                  <td className={cambia ? "cambia" : undefined}>
                    {preview ? formatNumber(preview.conteo[nombre]) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted" aria-live="polite">
          {preview === null
            ? "Corregí los valores marcados para ver el efecto."
            : preview.cambian === 1
              ? "1 casa cambia de resultado."
              : `${formatNumber(preview.cambian)} casas cambian de resultado.`}
        </p>
        {problem ? (
          <p className="error" role="alert">
            {problem}
          </p>
        ) : null}

        <div className="criterios-pie">
          <button
            type="button"
            disabled={igual(catalog.criteriosPlanilla)}
            onClick={() => setDraft(toDraft(catalog.criteriosPlanilla))}
          >
            Valores de la planilla
          </button>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="on"
            disabled={!valido || saving || igual(catalog.criterios)}
          >
            {saving ? "Recalculando…" : "Guardar y recalcular"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
