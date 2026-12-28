import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { NavLink, useLocation, useSearchParams } from "react-router-dom";
import { sinConfigurar, type Criterios } from "../domain/criteria";
import { catalogChanged, decidePair, fetchCatalog, fetchDescriptions, patchProperty, saveCriteria } from "./api";
import { FilterPanel } from "./FilterPanel";
import { applyFilters, countActive, type Descripciones, parseFilters, paresUtiles, serializeFilters, uniqueSorted } from "./filters";
import { formatNumber } from "./format";
import { PropertyDetail } from "./PropertyDetail";
import { PropertyList } from "./PropertyList";
import type { CatalogPayload, Filters, PropertyPatch } from "./types";

const PropertyMap = lazy(() => import("./PropertyMap"));
const NewsView = lazy(() => import("./NewsView"));
const DuplicatesView = lazy(() => import("./DuplicatesView"));
const DirectoryView = lazy(() => import("./DirectoryView"));
const CriteriaDialog = lazy(() => import("./CriteriaDialog"));

export function App() {
  const location = useLocation();
  const vistaShortlist = location.pathname.startsWith("/shortlist");
  const vistaDuplicados = location.pathname.startsWith("/duplicados");
  const vistaDirectorio = location.pathname.startsWith("/inmobiliarias");
  const vistaNovedades = location.pathname.startsWith("/novedades");
  const vistaCasas = !vistaDuplicados && !vistaDirectorio && !vistaNovedades;
  const [params, setParams] = useSearchParams();
  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(() => window.innerWidth > 1200);
  const [criteriaOpen, setCriteriaOpen] = useState(false);
  const [mobileView, setMobileView] = useState<"lista" | "mapa">("lista");
  const [descripciones, setDescripciones] = useState<Descripciones | null>(null);
  const mapaAmplio = params.get("mapa") === "amplio";

  useEffect(() => {
    fetchCatalog()
      .then(setCatalog)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "No se pudo cargar");
      });
  }, []);

  const recargar = useCallback(async () => {
    try {
      setCatalog(await fetchCatalog());
      setDescripciones(null);
    } catch {
      // Se sigue con lo que ya estaba cargado.
    }
  }, []);

  // Al volver a la pestaña después de una actualización, el catálogo se pone al día solo.
  useEffect(() => {
    const alVolver = () => {
      if (document.visibilityState === "visible") void catalogChanged().then((cambio) => (cambio ? recargar() : undefined));
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => document.removeEventListener("visibilitychange", alVolver);
  }, [recargar]);

  const filters = useMemo(() => parseFilters(params, vistaShortlist), [params, vistaShortlist]);
  const selectedId = params.get("id") ? Number(params.get("id")) : null;

  // El texto de los avisos se pide recién cuando se busca algo o se prueban criterios.
  const busca = filters.q.trim() !== "";
  useEffect(() => {
    if ((busca || criteriaOpen) && !descripciones) fetchDescriptions().then(setDescripciones, () => undefined);
  }, [busca, criteriaOpen, descripciones]);

  // La clave deja afuera la casa elegida: abrir una ficha no vuelve a filtrar ni mueve el mapa.
  const filterKey = `${vistaShortlist}|${serializeFilters(filters, null, vistaShortlist)}`;
  const deferredKey = useDeferredValue(filterKey);
  const visible = useMemo(() => {
    if (!catalog) return [];
    const [vista, query] = [deferredKey.startsWith("true"), deferredKey.split("|")[1]];
    return applyFilters(catalog.properties, parseFilters(new URLSearchParams(query), vista), vista, descripciones);
  }, [catalog, deferredKey, descripciones]);

  const selected = catalog?.properties.find((property) => property.id === selectedId) ?? null;

  const options = useMemo(() => {
    const properties = (catalog?.properties ?? []).filter((item) => !filters.partido || item.partido === filters.partido);
    return {
      partidos: catalog?.partidos ?? [],
      total: properties.length,
      zonas: uniqueSorted(properties.map((item) => item.zona)),
      inmobiliarias: uniqueSorted(properties.map((item) => item.inmobiliaria)),
      fuentes: uniqueSorted(properties.flatMap((item) => item.fuentes)),
      niveles: uniqueSorted(properties.map((item) => item.nivelRevision)),
    };
  }, [catalog, filters.partido]);

  const porRevisar = useMemo(() => (catalog ? paresUtiles(catalog).length : 0), [catalog]);

  const updateFilters = useCallback(
    (next: Filters) => {
      setParams(conMapa(serializeFilters(next, selectedId, vistaShortlist), mapaAmplio), { replace: true });
    },
    [mapaAmplio, selectedId, setParams, vistaShortlist],
  );

  const ampliar = useCallback(
    (amplio: boolean) => setParams((current) => conMapa(new URLSearchParams(current), amplio), { replace: true }),
    [setParams],
  );
  useEffect(() => {
    if (!mapaAmplio || !vistaCasas) return;
    const alTeclear = (event: KeyboardEvent) => {
      const escribiendo = event.target instanceof Element && event.target.closest("input, select, textarea, dialog");
      if (event.key === "Escape" && !escribiendo) ampliar(false);
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [ampliar, mapaAmplio, vistaCasas]);

  // Abrir una ficha suma al historial: "atrás" la cierra.
  const select = useCallback(
    (id: number | null) => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        if (id === null) next.delete("id");
        else next.set("id", String(id));
        return next;
      });
    },
    [setParams],
  );

  const savePatch = useCallback(async (id: number, patch: PropertyPatch): Promise<boolean> => {
    try {
      const updated = await patchProperty(id, patch);
      setCatalog(
        (current) =>
          current && {
            ...current,
            properties: current.properties.map((item) => (item.id === id ? updated : item)),
          },
      );
      setError(null);
      return true;
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar");
      return false;
    }
  }, []);

  const decide = useCallback(async (a: number, b: number, decision: "misma" | "distinta" | null) => {
    try {
      setCatalog(await decidePair(a, b, decision));
      setError(null);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar");
    }
  }, []);

  // Las que son la misma casa y las que podrían serlo.
  const { grupo, dudosas } = useMemo(() => {
    if (!catalog || !selected) return { grupo: [], dudosas: [] };
    const otras = new Set(
      catalog.dudosas.flatMap(({ a, b }) => (a === selected.id ? [b] : b === selected.id ? [a] : [])),
    );
    return {
      grupo: catalog.properties.filter(
        (casa) => casa !== selected && casa.duplicateGroupId !== null && casa.duplicateGroupId === selected.duplicateGroupId,
      ),
      dudosas: catalog.properties.filter((casa) => otras.has(casa.id)),
    };
  }, [catalog, selected]);

  const closeCriteria = useCallback(() => setCriteriaOpen(false), []);
  const applyCriteria = useCallback(async (criterios: Criterios): Promise<string | null> => {
    try {
      await saveCriteria(criterios);
      setCatalog(await fetchCatalog());
      return null;
    } catch (cause: unknown) {
      return cause instanceof Error ? cause.message : "No se pudo recalcular";
    }
  }, []);

  if (!catalog) {
    return (
      <main className="boot">
        <p>{error ?? "Cargando el catálogo…"}</p>
        {error ? (
          <p>Levantá la app con npm run dev para que la API local esté disponible.</p>
        ) : null}
      </main>
    );
  }

  const active = countActive(filters, vistaShortlist);
  const navSearch = (shortlist: boolean) =>
    serializeFilters(
      // Cada vista tiene su partido por defecto: la shortlist muestra los dos.
      { ...filters, partido: vistaShortlist === shortlist ? filters.partido : shortlist ? "" : catalog.partidos[0], sort: shortlist ? "shortlist" : "resultado", dir: "asc" },
      selectedId,
      shortlist,
    ).toString();

  return (
    <div className="shell">
      <header className="topbar">
        <h1>Comprar casa</h1>
        <nav aria-label="Vistas">
          <NavLink to={{ pathname: "/", search: navSearch(false) }} end>
            Catálogo
          </NavLink>
          <NavLink to={{ pathname: "/shortlist", search: navSearch(true) }}>Para ver primero</NavLink>
          <NavLink to="/novedades">Novedades</NavLink>
          <NavLink to="/duplicados">Repetidas{porRevisar > 0 ? ` (${porRevisar})` : ""}</NavLink>
          <NavLink to="/inmobiliarias">Inmobiliarias</NavLink>
        </nav>
        {vistaCasas ? (
          <button
            type="button"
            className={filtersOpen ? "toggle on" : "toggle"}
            aria-expanded={filtersOpen}
            aria-controls="filtros"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            Filtros{active > 0 ? ` (${active})` : ""}
          </button>
        ) : null}
        <button type="button" className="toggle" onClick={() => setCriteriaOpen(true)}>
          Criterios{catalog.criterios.precioMaximo === null ? "" : `: hasta USD ${formatNumber(catalog.criterios.precioMaximo)}`}
        </button>
        {vistaCasas ? (
          <>
          <div className="mobile-tabs" role="group" aria-label="Lista o mapa">
            {(["lista", "mapa"] as const).map((view) => (
              <button
                key={view}
                type="button"
                className={mobileView === view ? "toggle on" : "toggle"}
                aria-pressed={mobileView === view}
                onClick={() => setMobileView(view)}
              >
                {view === "lista" ? "Lista" : "Mapa"}
              </button>
            ))}
          </div>
          <p className="count" aria-live="polite">
            {visible.length.toLocaleString("es-AR")} de{" "}
            {options.total.toLocaleString("es-AR")} casas{filters.partido ? ` en ${filters.partido}` : ""}
          </p>
          </>
        ) : null}
      </header>

      {error ? (
        <p className="banner" role="alert">
          {error}
        </p>
      ) : null}

      {catalog.properties.length === 0 ? (
        <p className="banner">Todavía no hay casas. Para traerlas, corré npm run update -- --todas y volvé a esta pestaña.</p>
      ) : null}
      {sinConfigurar(catalog.criterios) ? (
        <p className="banner">
          Todavía no elegiste tus criterios: por ahora ninguna casa queda descartada.{" "}
          <button type="button" onClick={() => setCriteriaOpen(true)}>
            Configurarlos
          </button>
        </p>
      ) : null}

      <Suspense fallback={<main className="pagina">Cargando…</main>}>
        {vistaNovedades ? <NewsView onCatalogo={recargar} /> : null}
        {vistaDuplicados ? <DuplicatesView catalog={catalog} onDecide={decide} /> : null}
        {vistaDirectorio ? <DirectoryView /> : null}
      </Suspense>
      {vistaCasas ? (
        <div
          className={`workspace ver-${mobileView}${filtersOpen ? " con-filtros" : ""}${selected ? " con-ficha" : ""}${mapaAmplio ? " mapa-amplio" : ""}`}
        >
          {filtersOpen ? (
            <FilterPanel
              filters={filters}
              options={options}
              rasgos={catalog.criterios.rasgos}
              vistaShortlist={vistaShortlist}
              total={visible.length}
              onChange={updateFilters}
              onClose={() => setFiltersOpen(false)}
            />
          ) : null}
          <PropertyList
            properties={visible}
            selectedId={selectedId}
            vistaShortlist={vistaShortlist}
            gastosCompraPct={catalog.criterios.gastosCompraPct}
            filters={filters}
            onSort={updateFilters}
            onSelect={select}
          />
          <Suspense fallback={<section className="map empty">Cargando el mapa…</section>}>
            <PropertyMap
              properties={visible}
              selected={selected}
              filterKey={deferredKey}
              partido={filters.partido}
              amplio={mapaAmplio}
              conFiltros={filtersOpen}
              onAmpliar={ampliar}
              onSelect={select}
            />
          </Suspense>
          {selected ? (
            <PropertyDetail
              key={selected.id}
              property={selected}
              fueraDeFiltro={!visible.includes(selected)}
              criterios={catalog.criterios}
              grupo={grupo}
              dudosas={dudosas}
              onSelect={select}
              onDecide={decide}
              onClose={() => select(null)}
              onSave={savePatch}
            />
          ) : null}
        </div>
      ) : null}

      {criteriaOpen ? (
        <Suspense>
          <CriteriaDialog catalog={catalog} descripciones={descripciones} onClose={closeCriteria} onSave={applyCriteria} />
        </Suspense>
      ) : null}
    </div>
  );
}

/** El mapa ampliado queda en la dirección: sobrevive a recargar y a cambiar los filtros. */
function conMapa(params: URLSearchParams, amplio: boolean): URLSearchParams {
  if (amplio) params.set("mapa", "amplio");
  else params.delete("mapa");
  return params;
}
