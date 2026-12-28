import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  CAMPOS_MINIMOS,
  contarResultados,
  CRITERIO_CAMPOS,
  evaluar,
  MINIMOS,
  REQUISITOS,
  RESULTADOS,
  TODOS_LOS_REQUISITOS,
  validarCriterios,
  type CampoNumerico,
  type Criterios,
  type Minimo,
  type Requisito,
} from "../domain/criteria";
import { claveDeRasgo, detectorDe, RASGOS_SUGERIDOS, textoDelAviso, type Rasgo } from "../domain/rasgos";
import { parseAmount, type Descripciones } from "./filters";
import { formatNumber, RESULTADO_COLOR } from "./format";
import type { CatalogPayload } from "./types";

type Props = {
  catalog: CatalogPayload;
  /** El texto de los avisos, para probar las características. Null mientras se lee. */
  descripciones: Descripciones | null;
  onClose: () => void;
  /** Devuelve el error, o null si se guardó. */
  onSave: (criterios: Criterios) => Promise<string | null>;
};

const CAMPOS: Record<CampoNumerico, { label: string; unidad: string; ayuda: string }> = {
  precioMaximo: {
    label: "Precio máximo",
    unidad: "USD",
    ayuda: "Por encima, la casa queda fuera de presupuesto. Se compara sin sumar gastos. Vacío: sin tope.",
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

const AYUDA_REQUISITO: Record<Requisito, string> = {
  independiente: "Lote propio, sin compartir el terreno.",
  habitable: "Para mudarse sin refaccionar antes.",
  patio: "Por lo que dice el aviso o por los metros libres.",
  ampliable: "Por lo que dice el aviso o por los metros libres.",
};

type RasgoDraft = { id: number; nombre: string; palabras: string; excepto: string; obligatorio: boolean };
type Draft = {
  numeros: Record<CampoNumerico, string>;
  minimos: Record<Minimo, string>;
  obligatorios: Requisito[];
  rasgos: RasgoDraft[];
};

let ultimoId = 0;
const rasgoADraft = ({ nombre, palabras, excepto, obligatorio }: Rasgo): RasgoDraft => ({
  id: (ultimoId += 1), nombre, palabras: palabras.join(", "), excepto: excepto.join(", "), obligatorio,
});

const toDraft = (criterios: Criterios): Draft => ({
  numeros: Object.fromEntries(CRITERIO_CAMPOS.map((campo) => [campo, show(campo, criterios[campo])])) as Draft["numeros"],
  minimos: Object.fromEntries(
    CAMPOS_MINIMOS.map((campo) => [campo, criterios.minimos[campo] === undefined ? "" : formatNumber(criterios.minimos[campo])]),
  ) as Draft["minimos"],
  obligatorios: criterios.obligatorios,
  rasgos: criterios.rasgos.map(rasgoADraft),
});

function show(campo: CampoNumerico, value: number | null): string {
  if (value === null) return "";
  if (campo !== "gastosCompraPct") return formatNumber(value);
  return (value * 100).toLocaleString("es-AR", { maximumFractionDigits: 3 });
}

const separar = (texto: string) => texto.split(/[,\n]/).map((parte) => parte.trim()).filter(Boolean);

function fromDraft({ numeros, minimos, obligatorios, rasgos }: Draft): Criterios {
  const leidos = Object.fromEntries(
    CRITERIO_CAMPOS.map((campo) => {
      if (campo === "precioMaximo" && numeros[campo].trim() === "") return [campo, null];
      const value = parseAmount(numeros[campo]) ?? NaN;
      // Se redondea para que 8,5% vuelva a ser exactamente 0,085.
      return [campo, campo === "gastosCompraPct" ? Number((value / 100).toFixed(6)) : value];
    }),
  ) as Pick<Criterios, CampoNumerico>;
  return {
    ...leidos,
    obligatorios: TODOS_LOS_REQUISITOS.filter((requisito) => obligatorios.includes(requisito)),
    minimos: Object.fromEntries(
      CAMPOS_MINIMOS.filter((campo) => minimos[campo].trim() !== "").map((campo) => [campo, parseAmount(minimos[campo]) ?? NaN]),
    ),
    rasgos: rasgos.map(({ nombre, palabras, excepto, obligatorio }) => ({
      nombre: nombre.trim(), palabras: separar(palabras), excepto: separar(excepto), obligatorio,
    })),
  };
}

const mismos = (a: Criterios, b: Criterios) => JSON.stringify(a) === JSON.stringify(fromDraft(toDraft(b)));

export default function CriteriaDialog({ catalog, descripciones, onClose, onSave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(() => toDraft(catalog.criterios));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const cambiar = (cambio: (actual: Draft) => Draft) => {
    setProblem(null);
    setDraft(cambio);
  };
  const cambiarRasgo = (id: number, cambio: Partial<RasgoDraft>) =>
    cambiar((actual) => ({ ...actual, rasgos: actual.rasgos.map((rasgo) => (rasgo.id === id ? { ...rasgo, ...cambio } : rasgo)) }));

  const criterios = useMemo(() => fromDraft(draft), [draft]);
  const errores = validarCriterios(criterios);
  const valido = Object.keys(errores).length === 0;

  // Revisar miles de textos no puede trabar lo que se escribe.
  const probados = useDeferredValue(criterios);
  const textos = useMemo(
    () => descripciones && catalog.properties.map(({ id, detalles }) => textoDelAviso(detalles, descripciones.get(id))),
    [catalog, descripciones],
  );
  const claveRasgos = JSON.stringify(probados.rasgos.map(({ nombre, palabras, excepto }) => ({ nombre, palabras, excepto })));
  const encontrados = useMemo(() => {
    const rasgos = JSON.parse(claveRasgos) as Pick<Rasgo, "nombre" | "palabras" | "excepto">[];
    if (rasgos.length === 0) return { porCasa: null, cuantas: [] as number[] };
    if (!textos) return null;
    const porRasgo = rasgos.map((rasgo) => {
      const detectar = detectorDe(rasgo);
      return { clave: claveDeRasgo(rasgo), valores: textos.map(detectar) };
    });
    return {
      porCasa: textos.map((_, casa) => Object.fromEntries(porRasgo.map(({ clave, valores }) => [clave, valores[casa]]))),
      cuantas: porRasgo.map(({ valores }) => valores.filter((valor) => valor === "Sí").length),
    };
  }, [claveRasgos, textos]);

  // Mismo motor que el servidor: lo que se ve acá es lo que va a quedar.
  const preview = useMemo(() => {
    if (Object.keys(validarCriterios(probados)).length > 0 || !encontrados) return null;
    const nuevos = catalog.properties.map(
      (property, casa) => evaluar({ ...property, rasgos: encontrados.porCasa?.[casa] ?? {} }, probados).resultado,
    );
    return {
      conteo: contarResultados(nuevos),
      cambian: nuevos.filter((nuevo, index) => nuevo !== catalog.properties[index].resultado).length,
    };
  }, [catalog, probados, encontrados]);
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

  const numero = (campo: CampoNumerico) => {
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
          value={draft.numeros[campo]}
          aria-invalid={Boolean(errores[campo])}
          aria-describedby={`criterio-${campo}-ayuda`}
          onChange={({ target }) => cambiar((actual) => ({ ...actual, numeros: { ...actual.numeros, [campo]: target.value } }))}
        />
        <p id={`criterio-${campo}-ayuda`} className={errores[campo] ? "error" : "muted"}>
          {errores[campo] ?? ayuda}
          {!errores[campo] && criterios[campo] !== original && original !== null ? ` Original: ${show(campo, original)}.` : ""}
        </p>
      </div>
    );
  };
  const sugeridos = RASGOS_SUGERIDOS.filter(
    (sugerido) => !criterios.rasgos.some((rasgo) => claveDeRasgo(rasgo) === claveDeRasgo(sugerido)),
  );
  const agregar = (rasgo: Rasgo) => cambiar((actual) => ({ ...actual, rasgos: [...actual.rasgos, rasgoADraft(rasgo)] }));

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

        <fieldset>
          <legend>Presupuesto</legend>
          <div className="criterios-campos">{(["precioMaximo", "gastosCompraPct"] as const).map(numero)}</div>
        </fieldset>

        <fieldset>
          <legend>Qué tiene que cumplir</legend>
          <p className="muted">Lo que marques decide el resultado. Lo demás se sigue viendo en la ficha.</p>
          <div className="criterios-campos">
            {TODOS_LOS_REQUISITOS.map((requisito) => (
              <div key={requisito} className="criterio">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.obligatorios.includes(requisito)}
                    onChange={({ target }) =>
                      cambiar((actual) => ({
                        ...actual,
                        obligatorios: target.checked ? [...actual.obligatorios, requisito] : actual.obligatorios.filter((otro) => otro !== requisito),
                      }))
                    }
                  />
                  {REQUISITOS[requisito]}
                </label>
                <p className="muted">{AYUDA_REQUISITO[requisito]}</p>
              </div>
            ))}
            {(["libresPatioConfirmado", "libresSinPatio", "libresAmpliacion"] as const).map(numero)}
          </div>
        </fieldset>

        <fieldset>
          <legend>Mínimos</legend>
          <p className="muted">Vacío: no importa. Si el aviso no lo dice, la casa queda a verificar.</p>
          <div className="criterios-minimos">
            {CAMPOS_MINIMOS.map((campo) => (
              <div key={campo} className="criterio">
                <label htmlFor={`minimo-${campo}`}>{MINIMOS[campo]}</label>
                <input
                  id={`minimo-${campo}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={draft.minimos[campo]}
                  aria-invalid={Boolean(errores[campo])}
                  onChange={({ target }) => cambiar((actual) => ({ ...actual, minimos: { ...actual.minimos, [campo]: target.value } }))}
                />
                {errores[campo] ? <p className="error">{errores[campo]}</p> : null}
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>Características que buscás</legend>
          <p className="muted">
            Se buscan en el texto de cada aviso. Si es obligatoria, decide el resultado; si no, aparece en la ficha y en los filtros.
          </p>
          {draft.rasgos.map((rasgo, index) => (
            <div key={rasgo.id} className="rasgo">
              <div className="criterio">
                <label htmlFor={`rasgo-${rasgo.id}`}>Nombre</label>
                <input id={`rasgo-${rasgo.id}`} autoComplete="off" value={rasgo.nombre} onChange={({ target }) => cambiarRasgo(rasgo.id, { nombre: target.value })} />
              </div>
              <div className="criterio">
                <label htmlFor={`rasgo-${rasgo.id}-palabras`}>Palabras que cuentan, separadas por comas</label>
                <input id={`rasgo-${rasgo.id}-palabras`} autoComplete="off" value={rasgo.palabras} onChange={({ target }) => cambiarRasgo(rasgo.id, { palabras: target.value })} />
              </div>
              <div className="criterio">
                <label htmlFor={`rasgo-${rasgo.id}-excepto`}>Frases que no cuentan (opcional)</label>
                <input id={`rasgo-${rasgo.id}-excepto`} autoComplete="off" value={rasgo.excepto} onChange={({ target }) => cambiarRasgo(rasgo.id, { excepto: target.value })} />
              </div>
              <div className="rasgo-pie">
                <label className="check">
                  <input type="checkbox" checked={rasgo.obligatorio} onChange={({ target }) => cambiarRasgo(rasgo.id, { obligatorio: target.checked })} />
                  Obligatoria
                </label>
                <span className="muted">
                  {encontrados === null ? "Leyendo los avisos…" : `La nombran ${formatNumber(encontrados.cuantas[index] ?? 0)} casas`}
                </span>
                <button type="button" aria-label={`Quitar ${rasgo.nombre}`} onClick={() => cambiar((actual) => ({ ...actual, rasgos: actual.rasgos.filter(({ id }) => id !== rasgo.id) }))}>
                  Quitar
                </button>
              </div>
            </div>
          ))}
          {errores.rasgos ? <p className="error">{errores.rasgos}</p> : null}
          <div className="rasgos-sugeridos">
            {sugeridos.map((sugerido) => (
              <button key={sugerido.nombre} type="button" onClick={() => agregar(sugerido)}>
                + {sugerido.nombre}
              </button>
            ))}
            <button type="button" onClick={() => agregar({ nombre: "", palabras: [], excepto: [], obligatorio: false })}>
              + Otra
            </button>
          </div>
        </fieldset>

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
          {!valido
            ? "Corregí los valores marcados para ver el efecto."
            : preview === null
              ? "Leyendo los avisos…"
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
            disabled={mismos(criterios, catalog.criteriosPlanilla)}
            onClick={() => cambiar(() => toDraft(catalog.criteriosPlanilla))}
          >
            Valores originales
          </button>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="on" disabled={!valido || saving || mismos(criterios, catalog.criterios)}>
            {saving ? "Recalculando…" : "Guardar y recalcular"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
