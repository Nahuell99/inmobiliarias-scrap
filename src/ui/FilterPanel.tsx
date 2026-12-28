import type { ReactNode } from "react";
import { UBICACIONES } from "../domain/location";
import { claveDeRasgo, type Rasgo } from "../domain/rasgos";
import { clavesElegidas, emptyFilters, NOVEDADES, RESULTADO_ORDER } from "./filters";
import { UBICACION_LABEL } from "./format";
import type { Filters, SortKey } from "./types";

type Props = {
  filters: Filters;
  options: { partidos: string[]; zonas: string[]; inmobiliarias: string[]; fuentes: string[]; niveles: string[] };
  rasgos: Rasgo[];
  vistaShortlist: boolean;
  total: number;
  onChange: (filters: Filters) => void;
  onClose: () => void;
};

type Option = string | [value: string, label: string];
type TextKey = { [K in keyof Filters]: Filters[K] extends string ? K : never }[keyof Filters];
type FlagKey = { [K in keyof Filters]: Filters[K] extends boolean ? K : never }[keyof Filters];

const REQUISITO = ["Sí", "No", "A verificar"];

export function FilterPanel({ filters, options, rasgos, vistaShortlist, total, onChange, onClose }: Props) {
  const patch = (partial: Partial<Filters>) => onChange({ ...filters, ...partial });

  const select = (key: TextKey, label: string, values: Option[], empty = "Cualquiera") => (
    <label>
      {label}
      <select
        value={filters[key]}
        onChange={(event) => patch({ [key]: event.target.value } as Partial<Filters>)}
      >
        <option value="">{empty}</option>
        {values.map((option) => {
          const [value, text] = typeof option === "string" ? [option, option] : option;
          return (
            <option key={value} value={value}>
              {text}
            </option>
          );
        })}
      </select>
    </label>
  );
  const number = (key: TextKey, label: string) => (
    <label>
      {label}
      <input
        inputMode="numeric"
        value={filters[key]}
        onChange={(event) => patch({ [key]: event.target.value } as Partial<Filters>)}
      />
    </label>
  );
  const flag = (key: FlagKey, label: string) => (
    <label className="check">
      <input
        type="checkbox"
        checked={filters[key]}
        onChange={(event) => patch({ [key]: event.target.checked })}
      />
      {label}
    </label>
  );
  const rasgo = ({ nombre }: Rasgo) => {
    const clave = claveDeRasgo({ nombre });
    const elegidas = clavesElegidas(filters);
    return (
      <label key={clave} className="check">
        <input
          type="checkbox"
          checked={elegidas.includes(clave)}
          onChange={({ target }) =>
            patch({ rasgos: (target.checked ? [...elegidas, clave] : elegidas.filter((otra) => otra !== clave)).join(",") })
          }
        />
        Con {nombre.toLowerCase()}
      </label>
    );
  };
  const pair = (left: ReactNode, right: ReactNode) => (
    <div className="pair">
      {left}
      {right}
    </div>
  );

  const sorts: [SortKey, string][] = [
    ["resultado", "Resultado"],
    ["precio", "Precio"],
    ["m2Cubiertos", "m² cubiertos"],
    ["m2Terreno", "Terreno"],
    ["m2Libres", "m² libres"],
    ["direccion", "Dirección"],
    ["ubicacion", "Precisión de ubicación"],
  ];
  if (vistaShortlist) sorts.unshift(["shortlist", "Orden de la shortlist"]);

  return (
    <aside className="filters" id="filtros" aria-label="Filtros">
      <label>
        Buscar
        <input
          type="search"
          value={filters.q}
          onChange={(event) => patch({ q: event.target.value })}
          placeholder="Dirección, inmobiliaria o detalle"
        />
      </label>
      <label>
        Partido
        <select value={filters.partido} onChange={(event) => patch({ partido: event.target.value, zona: "" })}>
          <option value="">Todos</option>
          {options.partidos.map((partido) => (
            <option key={partido} value={partido}>
              {partido}
            </option>
          ))}
        </select>
      </label>
      {select("zona", "Zona", options.zonas, "Todas")}
      {select("resultado", "Resultado", RESULTADO_ORDER, "Todos")}
      {select(
        "novedad",
        "Novedades",
        Object.entries(NOVEDADES).map(([value, { label }]): Option => [value, label]),
        "Todas",
      )}
      {pair(number("precioMin", "Precio mín."), number("precioMax", "Precio máx."))}
      {number("costoMax", "Costo con gastos máx.")}
      {pair(
        select("independiente", "Independiente", REQUISITO, "Todas"),
        select("habitable", "Habitable", REQUISITO, "Todas"),
      )}
      {pair(select("patio", "Patio", REQUISITO, "Todas"), select("ampliable", "Ampliable", REQUISITO, "Todas"))}
      {rasgos.map(rasgo)}
      {select("aptoCredito", "Apto crédito", ["Sí", "No", "No informa"])}
      {select(
        "ubicacion",
        "Precisión de ubicación",
        UBICACIONES.map((value): Option => [value, UBICACION_LABEL[value]]),
      )}
      {pair(number("m2CubiertosMin", "Cubiertos mín."), number("m2TerrenoMin", "Terreno mín."))}
      {pair(number("m2LibresMin", "Libres mín."), number("ambientesMin", "Ambientes mín."))}
      {pair(number("dormitoriosMin", "Dormitorios mín."), number("banosMin", "Baños mín."))}
      {select("cochera", "Cochera", [
        ["si", "Con cochera"],
        ["no", "Sin cochera"],
      ])}
      {select("inmobiliaria", "Inmobiliaria", options.inmobiliarias, "Todas")}
      {select("fuente", "Fuente de algún aviso", options.fuentes, "Todas")}
      {select("nivelRevision", "Nivel de revisión", options.niveles, "Todos")}
      {pair(
        <label>
          Orden
          <select
            value={filters.sort}
            onChange={(event) => patch({ sort: event.target.value as SortKey })}
          >
            {sorts.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>,
        <label>
          Sentido
          <select
            value={filters.dir}
            onChange={(event) => patch({ dir: event.target.value as Filters["dir"] })}
          >
            <option value="asc">Ascendente</option>
            <option value="desc">Descendente</option>
          </select>
        </label>,
      )}
      {vistaShortlist ? null : flag("soloShortlist", "Solo shortlist")}
      {flag("soloFavoritas", "Solo favoritas")}
      {flag("ocultarDescartadas", "Ocultar descartadas")}
      {flag("soloVariosAvisos", "Solo con más de un aviso")}
      {vistaShortlist ? null : flag("ocultarDuplicados", "Ocultar duplicados")}
      {flag("soloDisponibles", "Ocultar vendidas, alquiladas y retiradas")}
      <div className="filters-foot">
        <button
          type="button"
          onClick={() => onChange({ ...emptyFilters(vistaShortlist), sort: filters.sort, dir: filters.dir })}
        >
          Limpiar filtros
        </button>
        <button type="button" className="on solo-chico" onClick={onClose}>
          Ver {total.toLocaleString("es-AR")} casas
        </button>
      </div>
    </aside>
  );
}
