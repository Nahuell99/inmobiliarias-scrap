import { useEffect, useRef, useState } from "react";
import { cuantasCondiciones, type Criterios } from "../domain/criteria";
import { fetchDetails } from "./api";
import { esExacta } from "../domain/location";
import { Explanation } from "./Explanation";
import {
  formatDate,
  formatNumber,
  moneyOrMissing,
  NO_INFORMA,
  numberOrMissing,
  textOrMissing,
  UBICACION_LABEL,
} from "./format";
import type { CatalogDetail, CatalogProperty, Decidir, PropertyPatch } from "./types";

type Props = {
  property: CatalogProperty;
  fueraDeFiltro: boolean;
  criterios: Criterios;
  /** Las otras casas del grupo: son la misma publicada más de una vez. */
  grupo: CatalogProperty[];
  /** Las que podrían ser la misma y nadie confirmó. */
  dudosas: CatalogProperty[];
  onSelect: (id: number) => void;
  onDecide: Decidir;
  onClose: () => void;
  onSave: (id: number, patch: PropertyPatch) => Promise<boolean>;
};

/** Se monta de nuevo por cada casa (`key`), así el borrador nunca se mezcla entre fichas. */
export function PropertyDetail({
  property, fueraDeFiltro, criterios, grupo, dudosas, onSelect, onDecide, onClose, onSave,
}: Props) {
  const save = (patch: PropertyPatch) => onSave(property.id, patch);
  const casas = [property, ...grupo];
  const detalles = useDetalles(casas.map(({ id }) => id));
  const avisos = casas.flatMap((casa) => (detalles?.get(casa.id)?.listings ?? []).map((listing) => ({ casa, listing })));
  const descripcion = detalles?.get(property.id)?.descripcion;

  return (
    <section className="detail" aria-label={`Ficha de ${textOrMissing(property.direccion)}`}>
      <div className="detail-head">
        <div>
          <h2>{textOrMissing(property.direccion)}</h2>
          <p className="muted">
            {textOrMissing(property.zona)}
            {property.zona === property.partido ? "" : `, ${property.partido}`} · {textOrMissing(property.tipo)} · Ficha {property.id}
          </p>
        </div>
        <button type="button" onClick={onClose}>
          Cerrar
        </button>
      </div>

      {fueraDeFiltro ? (
        <p className="honest">Esta casa no entra en los filtros actuales. Por eso no está en la lista.</p>
      ) : null}

      {property.publicada === false ? (
        <p className="honest">Su aviso ya no está publicado. Puede haberse vendido: confirmalo antes de coordinar.</p>
      ) : null}
      {property.agregadaEl ? (
        <p className="muted">
          La encontró el scrape el {formatDate(property.agregadaEl)}. No está en la planilla: los requisitos salen de reglas sobre el texto del aviso.
        </p>
      ) : null}

      <div className="actions">
        <button
          type="button"
          className={property.shortlist ? "on" : undefined}
          onClick={() => void save({ shortlist: !property.shortlist })}
        >
          {property.shortlist ? "Sacar de shortlist" : "Pasar a shortlist"}
        </button>
        <button
          type="button"
          className={property.favorita ? "on" : undefined}
          onClick={() => void save({ favorita: !property.favorita })}
        >
          {property.favorita ? "Sacar de favoritas" : "Marcar favorita"}
        </button>
        <button
          type="button"
          className={property.descartada ? "on warn" : "warn"}
          onClick={() => void save({ descartada: !property.descartada })}
        >
          {property.descartada ? "Recuperar" : "Descartar"}
        </button>
      </div>

      <Repetidas property={property} grupo={grupo} dudosas={dudosas} onSelect={onSelect} onDecide={onDecide} />

      <dl className="facts">
        <Fact label="Precio según el aviso" value={moneyOrMissing(property.precio)} />
        {property.precioAnterior !== null ? (
          <Fact label="Precio anterior" value={moneyOrMissing(property.precioAnterior)} />
        ) : null}
        <Fact
          label={`Costo con gastos (${formatNumber(criterios.gastosCompraPct * 100)}%)`}
          value={moneyOrMissing(property.costoConGastos)}
        />
        <Fact label="Resultado" value={textOrMissing(property.resultado)} />
        <Fact
          label="Requisitos confirmados"
          value={
            property.requisitosConfirmados === null
              ? NO_INFORMA
              : `${property.requisitosConfirmados} de ${cuantasCondiciones(criterios)}`
          }
        />
        <Fact label="Independiente, no PH" value={textOrMissing(property.independiente)} />
        <Fact label="Habitable" value={textOrMissing(property.habitable)} />
        <Fact label="Patio" value={textOrMissing(property.patio)} />
        <Fact label="Se puede ampliar" value={textOrMissing(property.ampliable)} />
        <Fact label="Entra en presupuesto" value={textOrMissing(property.entraEnPresupuesto)} />
        <Fact label="Apto crédito" value={textOrMissing(property.aptoCredito)} />
        <Fact label="Cubiertos" value={numberOrMissing(property.m2Cubiertos, " m²")} />
        <Fact label="Terreno" value={numberOrMissing(property.m2Terreno, " m²")} />
        <Fact label="Libres" value={numberOrMissing(property.m2Libres, " m²")} />
        <Fact label="Medidas del lote" value={textOrMissing(property.medidasLote)} />
        <Fact label="Ambientes" value={numberOrMissing(property.ambientes)} />
        <Fact label="Dormitorios" value={numberOrMissing(property.dormitorios)} />
        <Fact label="Baños" value={numberOrMissing(property.banos)} />
        <Fact label="Cochera" value={textOrMissing(property.cochera)} />
        <Fact label="Estado según el aviso" value={textOrMissing(property.estadoAviso)} />
        <Fact label="Antigüedad" value={numberOrMissing(property.antiguedadAnios, " años")} />
        <Fact label="Alquilada o reservada" value={textOrMissing(property.alquiladaReservada)} />
        <Fact label="Dos o más viviendas" value={textOrMissing(property.dosOMasViviendas)} />
        <Fact
          label="Precio por m² cubierto"
          value={property.usdPorM2 === null ? NO_INFORMA : moneyOrMissing(property.usdPorM2)}
        />
        <Fact label="Frente a la mediana de la zona" value={textOrMissing(property.comparacionPrecio)} />
        {property.distanciaEstacionM === null ? null : (
          <Fact label="A la estación Lanús" value={numberOrMissing(property.distanciaEstacionM, " m")} />
        )}
        <Fact label="Inmobiliaria" value={textOrMissing(property.inmobiliaria)} />
        <Fact label="Nivel de revisión" value={textOrMissing(property.nivelRevision)} />
        <Fact label="Ubicación" value={UBICACION_LABEL[property.ubicacion]} />
      </dl>

      <LocationNote property={property} />
      {property.precio === null ? (
        <p className="honest">Esta casa no tiene precio publicado. No se estima uno.</p>
      ) : null}

      <Explanation property={property} criterios={criterios} />

      <Notes property={property} onSave={save} />

      <h3>Avisos</h3>
      {detalles ? null : <p className="muted">Cargando los avisos…</p>}
      <ul className="listings">
        {avisos.map(({ casa, listing }) => (
          <li key={listing.id}>
            <p>
              {listing.rol === "principal" ? "Aviso principal" : "Otro aviso"} ·{" "}
              {textOrMissing(listing.inmobiliaria ?? listing.fuente)} ·{" "}
              {moneyOrMissing(listing.precio)}
              {casa === property ? "" : ` · Ficha ${casa.id}`}
            </p>
            {listing.revisadoEl ? (
              <p className="muted">
                {listing.publicado ? "Visto publicado el" : "Ya no aparecía publicado el"}{" "}
                {formatDate(listing.revisadoEl)}
              </p>
            ) : null}
            <p>
              {listing.urlAviso ? (
                <a href={listing.urlAviso} target="_blank" rel="noreferrer">
                  Abrir aviso
                </a>
              ) : (
                "Sin URL de aviso"
              )}
              {listing.urlMapa || listing.urlMapaDireccion ? (
                <>
                  {" · "}
                  <a
                    href={listing.urlMapa ?? listing.urlMapaDireccion ?? undefined}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ver en Google Maps
                  </a>
                </>
              ) : null}
            </p>
            {listing.rol !== "principal" && listing.detalles ? (
              <p className="muted">{listing.detalles}</p>
            ) : null}
          </li>
        ))}
      </ul>

      <h3>Detalle según el aviso</h3>
      <p>{textOrMissing(property.detalles)}</p>
      {descripcion ? (
        <details>
          <summary>Descripción completa</summary>
          <p className="descripcion">{descripcion}</p>
        </details>
      ) : null}

      <h3>Historial de precio</h3>
      {detalles ? <PriceHistory listings={avisos.map(({ listing }) => listing)} /> : null}
    </section>
  );
}

/** Los avisos y la descripción pesan más que todo el resto: se piden al abrir la ficha. */
function useDetalles(ids: number[]): Map<number, CatalogDetail> | null {
  const [detalles, setDetalles] = useState<Map<number, CatalogDetail> | null>(null);
  const clave = ids.join(",");
  useEffect(() => {
    const corte = new AbortController();
    fetchDetails(clave.split(",").map(Number), corte.signal)
      .then((filas) => setDetalles(new Map(filas.map((fila) => [fila.id, fila]))))
      .catch(() => {
        if (!corte.signal.aborted) setDetalles(new Map());
      });
    return () => corte.abort();
  }, [clave]);
  return detalles;
}

function Repetidas({
  property, grupo, dudosas, onSelect, onDecide,
}: Pick<Props, "property" | "grupo" | "dudosas" | "onSelect" | "onDecide">) {
  const [guardando, setGuardando] = useState(false);
  const decidir = async (otra: number, decision: "misma" | "distinta") => {
    setGuardando(true);
    await onDecide(property.id, otra, decision);
    setGuardando(false);
  };
  const fila = (casa: CatalogProperty, unida: boolean) => (
    <li key={casa.id}>
      <button type="button" className="row-link" onClick={() => onSelect(casa.id)}>
        {textOrMissing(casa.direccion)}
      </button>{" "}
      · Ficha {casa.id} · {textOrMissing(casa.inmobiliaria)} · {moneyOrMissing(casa.precio)}
      <div className="actions">
        {unida ? null : (
          <button type="button" disabled={guardando} onClick={() => void decidir(casa.id, "misma")}>
            Es la misma casa
          </button>
        )}
        <button type="button" disabled={guardando} onClick={() => void decidir(casa.id, "distinta")}>
          {unida ? "Separar" : "Son distintas"}
        </button>
      </div>
    </li>
  );
  return (
    <>
      {grupo.length > 0 ? (
        <div className="repetidas">
          <h3>También publicada como</h3>
          <ul className="listings">{grupo.map((casa) => fila(casa, true))}</ul>
        </div>
      ) : null}
      {dudosas.length > 0 ? (
        <details className="repetidas" open={dudosas.length <= 2}>
          <summary>Puede ser la misma que {dudosas.length === 1 ? "esta otra" : `otras ${dudosas.length}`}</summary>
          <ul className="listings">{dudosas.map((casa) => fila(casa, false))}</ul>
        </details>
      ) : null}
    </>
  );
}

function PriceHistory({ listings }: { listings: CatalogDetail["listings"] }) {
  const conCambios = listings.filter((listing) => listing.precios.length > 1);
  if (conCambios.length === 0) {
    return <p className="muted">Ningún scrape registró un cambio de precio.</p>;
  }
  return (
    <ul className="listings">
      {conCambios.map((listing) => (
        <li key={listing.id}>
          <p>{textOrMissing(listing.inmobiliaria ?? listing.fuente)}</p>
          {listing.precios.map(({ precio, fecha }) => (
            <p key={fecha}>
              {formatDate(fecha)}: {moneyOrMissing(precio)}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}

function LocationNote({ property }: { property: CatalogProperty }) {
  const notes: string[] = [];
  if (property.ubicacion === "desconocida") {
    notes.push("No se pudo ubicar esta casa: no aparece en el mapa.");
  } else if (property.ubicacion === "zona") {
    notes.push("El aviso no da una dirección ubicable. El punto es el centro de la zona, no la casa.");
  } else if (!esExacta(property.ubicacion)) {
    notes.push("La altura publicada es aproximada. La casa está cerca del punto, no necesariamente ahí.");
  }
  if (property.ubicacionDudosa) {
    notes.push("El punto queda lejos del resto de las casas de esa zona. Confirmá la dirección o la zona.");
  }
  return notes.map((note) => (
    <p key={note} className="honest">
      {note}
    </p>
  ));
}

const FIELDS = [
  ["porQue", "Por qué mirarla", "Todavía no hay un motivo cargado"],
  ["quePreguntar", "Qué preguntar", "Todavía no hay preguntas cargadas"],
  ["notas", "Notas", "Anotá lo que quieras recordar de esta casa"],
] as const;

type Draft = Record<(typeof FIELDS)[number][0], string>;

/** Guarda solo, un momento después de escribir o al salir de la ficha. */
function Notes({
  property,
  onSave,
}: {
  property: CatalogProperty;
  onSave: (patch: PropertyPatch) => Promise<boolean>;
}) {
  const initial: Draft = {
    porQue: property.porQue ?? "",
    quePreguntar: property.quePreguntar ?? "",
    notas: property.notas ?? "",
  };
  const [draft, setDraft] = useState(initial);
  const [status, setStatus] = useState<"" | "Guardando…" | "Guardado" | "Sin guardar">("");
  const saved = useRef(initial);
  const latest = useRef({ draft, onSave });
  latest.current = { draft, onSave };

  const flush = useRef(async () => {
    const current = latest.current.draft;
    const previous = saved.current;
    const patch: PropertyPatch = {};
    for (const [key] of FIELDS) if (current[key] !== previous[key]) patch[key] = current[key];
    if (Object.keys(patch).length === 0) return;
    saved.current = current;
    setStatus("Guardando…");
    const ok = await latest.current.onSave(patch);
    // Si falló, lo no guardado vuelve a contar como pendiente.
    if (!ok) saved.current = { ...saved.current, ...pick(previous, patch) };
    setStatus(ok ? "Guardado" : "Sin guardar");
  }).current;

  useEffect(() => {
    const timer = setTimeout(() => void flush(), 800);
    return () => clearTimeout(timer);
  }, [draft, flush]);

  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void flush();
    };
  }, [flush]);

  return (
    <div className="notes">
      {FIELDS.map(([key, label, placeholder]) => (
        <label key={key}>
          {label}
          <textarea
            value={draft[key]}
            rows={3}
            maxLength={10_000}
            placeholder={placeholder}
            onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
            onBlur={() => void flush()}
          />
        </label>
      ))}
      <p className="muted estado" role="status">
        {status === "Sin guardar" ? (
          <button type="button" onClick={() => void flush()}>
            No se guardó. Reintentar
          </button>
        ) : (
          status || "Se guarda solo."
        )}
      </p>
    </div>
  );
}

function pick(source: Draft, keys: PropertyPatch): Partial<Draft> {
  return Object.fromEntries(
    FIELDS.filter(([key]) => key in keys).map(([key]) => [key, source[key]]),
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className={value === NO_INFORMA ? "falta" : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
