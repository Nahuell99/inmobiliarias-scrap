import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AttributionControl,
  LngLatBounds,
  Map as MapLibre,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapGeoJSONFeature,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { circlePolygon, toGeoJson, type PropertyFeature } from "../domain/geojson";
import { radioMetros } from "../domain/location";
import { mercadoDe, PRINCIPAL } from "../domain/mercados";
import {
  COLOR_SIN_RESULTADO,
  moneyOrMissing,
  RESULTADO_COLOR,
  textOrMissing,
  UBICACION_LABEL,
} from "./format";
import type { CatalogProperty } from "./types";

setWorkerUrl(workerUrl);

// Mapa base de OpenStreetMap servido por OpenFreeMap: gratis y sin clave.
const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const CLUSTER_MAX_ZOOM = 16;
const EMPTY = { type: "FeatureCollection" as const, features: [] };
/** Ancho de los paneles que se apoyan sobre el mapa ampliado. Igual que en styles.css. */
const ANCHO_FICHA = 460;
const ANCHO_FILTROS = 250;

const colorByResult = [
  "match",
  ["get", "resultado"],
  ...Object.entries(RESULTADO_COLOR).flat(),
  COLOR_SIN_RESULTADO,
] as unknown as ExpressionSpecification;
const isExact: ExpressionSpecification = ["get", "exacta"];
const isZone: ExpressionSpecification = ["==", ["get", "ubicacion"], "zona"];

type Props = {
  properties: CatalogProperty[];
  selected: CatalogProperty | null;
  filterKey: string;
  partido: string;
  /** El mapa ocupa toda la ventana, y los filtros y la ficha se apoyan encima. */
  amplio: boolean;
  conFiltros: boolean;
  onAmpliar: (amplio: boolean) => void;
  onSelect: (id: number) => void;
};

export default function PropertyMap({
  properties, selected, filterKey, partido, amplio, conFiltros, onAmpliar, onSelect,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const { west, south, east, north } = (mercadoDe(partido) ?? PRINCIPAL).limites;
  const inicial = useRef<[number, number, number, number]>([west, south, east, north]);
  // Lo que tapan los paneles: el encuadre usa solo la parte que se ve.
  /** Se ven todas las casas del filtro: nadie movió el mapa desde el último encuadre. */
  const encuadrado = useRef(true);
  const tapado = useRef({ left: 0, right: 0 });
  tapado.current = {
    left: amplio && conFiltros ? ANCHO_FILTROS : 0,
    right: amplio && selected ? ANCHO_FICHA : 0,
  };

  const data = useMemo(() => toGeoJson(properties), [properties]);
  const missing = properties.length - data.features.length;

  useEffect(() => {
    let instance: MapLibre | undefined;
    // Primero se dibuja la lista. En desarrollo, además, React monta dos veces y armaría dos mapas.
    const espera = setTimeout(() => {
      try {
        instance = new MapLibre({
          container: container.current!,
          style: STYLE_URL,
          bounds: inicial.current,
          maxZoom: 19,
          minZoom: 9,
          dragRotate: false,
          pitchWithRotate: false,
          attributionControl: false,
        });
        preparar(instance);
      } catch {
        setProblem("Este navegador no pudo abrir el mapa. La lista y las fichas siguen funcionando.");
      }
    });
    return () => {
      clearTimeout(espera);
      setMap(null);
      instance?.remove();
    };
  }, []);

  function preparar(instance: MapLibre) {
    instance.touchZoomRotate.disableRotation();
    instance.addControl(new AttributionControl({ compact: true }), "bottom-right");
    instance.addControl(new NavigationControl({ showCompass: false }), "top-right");
    instance.addControl(new ScaleControl({ maxWidth: 90 }), "bottom-right");
    instance.on("error", () => {
      if (!instance.isStyleLoaded()) {
        setProblem("No se pudo bajar el mapa base. Revisá la conexión y recargá.");
      }
    });
    instance.on("movestart", (event) => {
      if (event.originalEvent) encuadrado.current = false;
    });
    // Con el estilo alcanza para dibujar las casas: esperar "load" es esperar a que baje todo el mapa base.
    instance.once("style.load", () => {
      addLayers(instance);
      const cleanup = addInteractions(instance, (id) => select.current(id));
      instance.once("remove", cleanup);
      setProblem(null);
      setMap(instance);
    });
  }

  useEffect(() => {
    void map?.getSource<GeoJSONSource>("casas")?.setData(data);
  }, [map, data]);

  // Al ampliar, lo que estaba en el centro sigue en el centro de la parte que se ve.
  const tapadoAntes = useRef(tapado.current);
  useLayoutEffect(() => {
    if (map) {
      const { left, right } = tapadoAntes.current;
      const { width, height } = map.getCanvas().getBoundingClientRect();
      const centro = map.unproject([(left + width - right) / 2, height / 2]);
      map.resize();
      if (encuadrado.current) fitTo(map, latestData.current.features, tapado.current, 0);
      else map.easeTo({ center: centro, offset: [(tapado.current.left - tapado.current.right) / 2, 0], duration: 0 });
    }
    // Solo al ampliar o volver.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amplio]);
  useEffect(() => {
    tapadoAntes.current = tapado.current;
  });

  // El encuadre sigue a los filtros, no a cada nota o marca que se guarda.
  const latestData = useRef(data);
  latestData.current = data;
  useEffect(() => {
    if (!map) return;
    encuadrado.current = true;
    fitTo(map, latestData.current.features, tapado.current);
  }, [map, filterKey]);

  const selectedId = selected?.id ?? null;
  const { lat = null, lng = null, ubicacion = "desconocida" } = selected ?? {};
  useEffect(() => {
    if (!map) return;
    const source = map.getSource<GeoJSONSource>("elegida");
    if (lat === null || lng === null) {
      void source?.setData(EMPTY);
      return;
    }
    const radius = radioMetros(ubicacion);
    const point = {
      type: "Feature" as const,
      properties: {},
      geometry: { type: "Point" as const, coordinates: [lng, lat] },
    };
    void source?.setData({
      type: "FeatureCollection",
      features: radius > 0 ? [circlePolygon({ lat, lng }, radius), point] : [point],
    });
    // La ficha acaba de achicar el mapa: primero se mide, después se centra.
    map.resize();
    const zoom = ubicacion === "zona" ? 13.5 : 15.5;
    const { left, right } = tapado.current;
    const { x, y } = map.project([lng, lat]);
    const { clientWidth, clientHeight } = map.getContainer();
    const seVe = x > left && x < clientWidth - right && y > 0 && y < clientHeight;
    if (!seVe || map.getZoom() < zoom - 1.5) {
      encuadrado.current = false;
      map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), zoom), offset: [(left - right) / 2, 0] });
    }
  }, [map, selectedId, lat, lng, ubicacion]);

  return (
    <section className="map" aria-label="Mapa de las casas filtradas">
      <div ref={container} className="map-canvas" />
      {problem ? (
        <p className="map-problem" role="alert">
          {problem}
        </p>
      ) : null}
      <button type="button" className="map-ampliar" aria-pressed={amplio} onClick={() => onAmpliar(!amplio)}>
        {amplio ? "Volver a la lista" : "Ampliar mapa"}
      </button>
      <Legend fichaAbierta={selected !== null && !amplio} />
      <div className="map-foot">
        <button type="button" onClick={() => {
            if (!map) return;
            encuadrado.current = true;
            fitTo(map, data.features, tapado.current);
          }}>
          Ver todas
        </button>
        {missing > 0 ? <span>{missing} sin ubicar, solo en la lista</span> : null}
      </div>
    </section>
  );
}

function Legend({ fichaAbierta }: { fichaAbierta: boolean }) {
  const [open, setOpen] = useState(() => window.innerWidth > 1200);
  // Con la ficha abierta el mapa es chico y la leyenda lo taparía.
  useEffect(() => {
    if (fichaAbierta) setOpen(false);
  }, [fichaAbierta]);
  return (
    <details
      className="legend"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Referencias</summary>
      <ul>
        <li>
          <i className="pin exacto" /> Punto del aviso o dirección con altura
        </li>
        <li>
          <i className="pin aprox" /> Cuadra o altura aproximada
        </li>
        <li>
          <i className="pin zona" /> Solo se conoce la zona
        </li>
      </ul>
      <ul>
        {Object.entries(RESULTADO_COLOR).map(([resultado, color]) => (
          <li key={resultado}>
            <i className="punto" style={{ background: color }} /> {resultado}
          </li>
        ))}
      </ul>
    </details>
  );
}

function fitTo(map: MapLibre, features: PropertyFeature[], tapado: { left: number; right: number }, duration = 500) {
  map.resize();
  if (features.length === 0) return;
  const bounds = new LngLatBounds();
  for (const feature of features) bounds.extend(feature.geometry.coordinates);
  map.fitBounds(bounds, { padding: { top: 48, bottom: 48, left: 48 + tapado.left, right: 48 + tapado.right }, maxZoom: 15, duration });
}

function addLayers(map: MapLibre) {
  map.addSource("elegida", { type: "geojson", data: EMPTY });
  map.addSource("casas", {
    type: "geojson",
    data: EMPTY,
    cluster: true,
    clusterRadius: 46,
    clusterMaxZoom: CLUSTER_MAX_ZOOM,
  });
  map.addLayer({
    id: "elegida-area",
    type: "fill",
    source: "elegida",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": "#14342a", "fill-opacity": 0.12, "fill-outline-color": "#14342a" },
  });
  map.addLayer({
    id: "elegida-halo",
    type: "circle",
    source: "elegida",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": 16,
      "circle-color": "#14342a",
      "circle-opacity": 0.2,
      "circle-stroke-color": "#14342a",
      "circle-stroke-width": 2.5,
    },
  });
  map.addLayer({
    id: "grupos",
    type: "circle",
    source: "casas",
    filter: ["has", "point_count"],
    paint: {
      "circle-color": "#1f4d3a",
      "circle-opacity": 0.88,
      "circle-radius": ["step", ["get", "point_count"], 14, 10, 18, 50, 23, 200, 29],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2,
    },
  });
  map.addLayer({
    id: "grupos-total",
    type: "symbol",
    source: "casas",
    filter: ["has", "point_count"],
    layout: {
      "text-field": ["to-string", ["get", "point_count"]],
      "text-font": ["Noto Sans Bold"],
      "text-size": 13,
      "text-allow-overlap": true,
    },
    paint: { "text-color": "#ffffff" },
  });
  map.addLayer({
    id: "casas",
    type: "circle",
    source: "casas",
    filter: ["!", ["has", "point_count"]],
    paint: {
      "circle-radius": ["case", isZone, 12, isExact, 7.5, 7],
      "circle-color": ["case", isExact, colorByResult, isZone, colorByResult, "#ffffff"],
      "circle-opacity": ["case", isZone, 0.25, 1],
      "circle-stroke-color": ["case", isExact, "#ffffff", colorByResult],
      "circle-stroke-width": ["case", isExact, 2, isZone, 1.5, 3.5],
    },
  });
}

function addInteractions(map: MapLibre, onSelect: (id: number) => void): () => void {
  const hover = new Popup({ closeButton: false, closeOnClick: false, offset: 12, maxWidth: "260px" });
  const chooser = new Popup({ offset: 12, maxWidth: "300px" });

  const choose = (coordinates: [number, number], features: { properties: unknown }[]) => {
    hover.remove();
    chooser.setLngLat(coordinates).setDOMContent(
      chooserContent(features.map(propsOf), (id) => {
        chooser.remove();
        onSelect(id);
      }),
    );
    chooser.addTo(map);
  };

  map.on("click", "casas", (event) => {
    hover.remove();
    const features = uniqueById(event.features ?? []);
    if (features.length === 1) onSelect(propsOf(features[0]).id);
    // Varias casas en el mismo punto: hay que poder llegar a todas.
    else if (features.length > 1) choose(coordinatesOf(features[0]), features);
  });

  map.on("click", "grupos", async (event) => {
    const cluster = event.features?.[0];
    const source = map.getSource<GeoJSONSource>("casas");
    if (!cluster || !source) return;
    const id = cluster.properties.cluster_id as number;
    const center = coordinatesOf(cluster);
    try {
      const zoom = await source.getClusterExpansionZoom(id);
      if (zoom <= CLUSTER_MAX_ZOOM) {
        map.easeTo({ center, zoom });
        return;
      }
      const leaves = await source.getClusterLeaves(id, 100, 0);
      const [first] = leaves.map((leaf) => (leaf.geometry as GeoJSON.Point).coordinates);
      const stacked = leaves.every((leaf) => {
        const [x, y] = (leaf.geometry as GeoJSON.Point).coordinates;
        return Math.abs(x - first[0]) < 1e-5 && Math.abs(y - first[1]) < 1e-5;
      });
      if (stacked) choose(center, leaves as { properties: unknown }[]);
      else map.easeTo({ center, zoom });
    } catch {
      // Los filtros cambiaron mientras se abría: ese grupo ya no existe.
    }
  });

  map.on("mousemove", "casas", (event) => {
    const feature = event.features?.[0];
    if (!feature || chooser.isOpen()) return;
    hover.setLngLat(coordinatesOf(feature)).setDOMContent(hoverContent(propsOf(feature)));
    if (!hover.isOpen()) hover.addTo(map);
  });
  map.on("mouseleave", "casas", () => hover.remove());
  for (const layer of ["casas", "grupos"]) {
    map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
  }
  return () => {
    hover.remove();
    chooser.remove();
  };
}

type FeatureProps = PropertyFeature["properties"];

function propsOf(feature: { properties: unknown }): FeatureProps {
  return feature.properties as FeatureProps;
}

function coordinatesOf(feature: MapGeoJSONFeature): [number, number] {
  return (feature.geometry as GeoJSON.Point).coordinates as [number, number];
}

function uniqueById(features: MapGeoJSONFeature[]): MapGeoJSONFeature[] {
  return [...new Map(features.map((feature) => [propsOf(feature).id, feature])).values()];
}

function element(tag: string, text: string, className = ""): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function hoverContent(props: FeatureProps): HTMLElement {
  const root = element("div", "", "globo");
  root.append(
    element("strong", textOrMissing(props.direccion)),
    element("span", `${moneyOrMissing(props.precio)} · ${textOrMissing(props.resultado)}`),
    element("span", UBICACION_LABEL[props.ubicacion], "sub"),
  );
  return root;
}

function chooserContent(items: FeatureProps[], onPick: (id: number) => void): HTMLElement {
  const root = element("div", "", "globo");
  const soloZona = items.every((item) => item.ubicacion === "zona");
  const title = soloZona ? "casas de esta zona, sin punto propio" : "casas en este punto";
  root.append(element("strong", `${items.length} ${title}`));
  const list = element("ul", "");
  for (const item of items) {
    const button = element("button", `${textOrMissing(item.direccion)} · ${moneyOrMissing(item.precio)}`);
    button.addEventListener("click", () => onPick(item.id));
    const row = element("li", "");
    row.append(button);
    list.append(row);
  }
  root.append(list);
  return root;
}
