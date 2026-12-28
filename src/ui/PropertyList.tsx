import { memo, useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  COLOR_SIN_RESULTADO,
  formatNumber,
  moneyOrMissing,
  numberOrMissing,
  RESULTADO_COLOR,
  textOrMissing,
  UBICACION_CORTA,
} from "./format";
import { noDisponible } from "./filters";
import type { CatalogProperty, Filters, SortKey } from "./types";

type Props = {
  properties: CatalogProperty[];
  selectedId: number | null;
  vistaShortlist: boolean;
  gastosCompraPct: number;
  filters: Filters;
  onSort: (filters: Filters) => void;
  onSelect: (id: number) => void;
};

const COLUMNS: [SortKey, string][] = [
  ["direccion", "Dirección"],
  ["precio", "Precio"],
  ["m2Cubiertos", "Cubiertos"],
  ["m2Terreno", "Terreno"],
  ["m2Libres", "Libres"],
  ["resultado", "Resultado"],
  ["ubicacion", "Ubicación"],
];

export const PropertyList = memo(function PropertyList({
  properties,
  selectedId,
  vistaShortlist,
  gastosCompraPct,
  filters,
  onSort,
  onSelect,
}: Props) {
  const scroller = useRef<HTMLElement>(null);
  // Solo se dibujan las filas que se ven: con 2.000 casas la tabla entera tardaba segundos.
  const virtualizer = useVirtualizer({
    count: properties.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => (vistaShortlist ? 130 : 76),
    getItemKey: (index) => properties[index].id,
    overscan: 8,
    // Lugar para el encabezado fijo arriba y para ver la fila entera abajo.
    scrollPaddingStart: 40,
    scrollPaddingEnd: 110,
  });

  // Al elegir en el mapa, la lista acompaña.
  const selectedIndex = properties.findIndex((property) => property.id === selectedId);
  useEffect(() => {
    if (selectedIndex >= 0) virtualizer.scrollToIndex(selectedIndex, { align: "auto" });
    // Solo cuando cambia la casa elegida, no cuando cambia el orden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  if (properties.length === 0) {
    return (
      <section className="list empty">
        <h2>Sin resultados</h2>
        <p>Ninguna casa coincide con estos filtros. Probá ampliar zona, precio o resultado.</p>
      </section>
    );
  }

  const rows = virtualizer.getVirtualItems();
  const before = rows[0]?.start ?? 0;
  const after = virtualizer.getTotalSize() - (rows.at(-1)?.end ?? 0);

  function sortBy(key: SortKey) {
    const flip = filters.sort === key && filters.dir === "asc";
    onSort({ ...filters, sort: key, dir: flip ? "desc" : "asc" });
  }

  return (
    <section className="list" ref={scroller} aria-label={vistaShortlist ? "Para ver primero" : "Casas"}>
      <table aria-rowcount={properties.length}>
        <thead>
          <tr>
            {COLUMNS.map(([key, label]) => {
              const active = filters.sort === key;
              const sort = active ? (filters.dir === "asc" ? "ascending" : "descending") : undefined;
              return (
                <th key={key} aria-sort={sort}>
                  <button type="button" onClick={() => sortBy(key)}>
                    {label}
                    {active ? (filters.dir === "asc" ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {before > 0 ? <tr className="hueco" style={{ height: before }} aria-hidden /> : null}
          {rows.map((row) => {
            const property = properties[row.index];
            return (
              <tr
                key={row.key}
                ref={virtualizer.measureElement}
                data-index={row.index}
                aria-rowindex={row.index + 1}
                className={property.id === selectedId ? "selected" : undefined}
                onClick={() => onSelect(property.id)}
              >
                <Row property={property} vistaShortlist={vistaShortlist} />
              </tr>
            );
          })}
          {after > 0 ? <tr className="hueco" style={{ height: after }} aria-hidden /> : null}
        </tbody>
      </table>
      <p className="list-note">
        Con gastos: precio más {formatNumber(gastosCompraPct * 100)}%. Los datos salen del aviso, no
        de una visita.
      </p>
    </section>
  );
});

const Row = memo(function Row({
  property,
  vistaShortlist,
}: {
  property: CatalogProperty;
  vistaShortlist: boolean;
}) {
  const marks = [
    property.agregadaEl ? "Nueva" : null,
    property.shortlist && !vistaShortlist ? "Shortlist" : null,
    property.favorita ? "Favorita" : null,
    property.descartada ? "Descartada" : null,
    property.candidata ? "Candidata" : null,
    property.duplicateGroupId ? "Repetida, unida" : null,
  ].filter(Boolean);
  const avisos = noDisponible(property);
  return (
    <>
      <td className="c-direccion">
        <button type="button" className="row-link">
          {vistaShortlist && property.shortlistOrden ? `${property.shortlistOrden}. ` : ""}
          {textOrMissing(property.direccion)}
        </button>
        <p className="sub">
          {textOrMissing(property.zona)} · {textOrMissing(property.inmobiliaria)}
        </p>
        {vistaShortlist && property.porQue ? <p className="why">{property.porQue}</p> : null}
        {avisos.length > 0 ? <p className="marks alerta">{avisos.join(" · ")}</p> : null}
        {marks.length > 0 ? <p className="marks">{marks.join(" · ")}</p> : null}
      </td>
      <td className="c-precio">
        {moneyOrMissing(property.precio)}
        {property.precioAnterior !== null ? (
          <p className={(property.precio ?? 0) < property.precioAnterior ? "sub baja" : "sub"}>
            {(property.precio ?? 0) < property.precioAnterior ? "Bajó de" : "Antes"} {moneyOrMissing(property.precioAnterior)}
          </p>
        ) : null}
        {property.costoConGastos !== null ? (
          <p className="sub">{moneyOrMissing(property.costoConGastos)} con gastos</p>
        ) : null}
      </td>
      <td data-label="Cubiertos">{numberOrMissing(property.m2Cubiertos, " m²")}</td>
      <td data-label="Terreno">{numberOrMissing(property.m2Terreno, " m²")}</td>
      <td data-label="Libres">{numberOrMissing(property.m2Libres, " m²")}</td>
      <td className="c-resultado">
        <span
          className="punto"
          style={{ background: RESULTADO_COLOR[property.resultado ?? ""] ?? COLOR_SIN_RESULTADO }}
        />
        {textOrMissing(property.resultado)}
      </td>
      <td className="c-ubicacion">{UBICACION_CORTA[property.ubicacion]}</td>
    </>
  );
});
