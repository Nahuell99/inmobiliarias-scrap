import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { DATA_DIR } from "../db/client.js";
import { restoreMarkOf } from "../db/marks.js";
import { normalizeAddress, slugify } from "../domain/normalize.js";
import { puntoPlanilla } from "../domain/location.js";
import { esPartidoEntero, esZonaprop, mercadoDe } from "../domain/mercados.js";
import { leerAviso } from "../domain/lectura.js";
import { claveDeUrl } from "./adaptadores/index.js";
import { metrosLibres } from "./normalizar.js";
import type { Aviso } from "./tipos.js";
import { Indice, type Comparable } from "./vincular.js";

/** Qué casa le tocó a cada aviso. Mantiene los números de ficha si se rehace la base. */
export const CASAS_JSON = path.join(DATA_DIR, "avisos-casas.json");
/** Las casas que no vienen de la planilla se numeran desde acá, para no chocar con ella. */
export const PRIMER_ID = 100_001;

type ListingRow = {
  id: string;
  property_id: number | null;
  precio: number | null;
  active: number;
  first_seen_at: string;
} & Record<string, unknown>;

export type Guardado = { estado: "nuevo" | "actualizado" | "igual"; cambioPrecio: boolean };

// Columna del aviso → campo canónico. Un dato que la web deja de publicar no borra el que había.
const CAMPOS = {
  tipo: "tipo",
  precio: "precio",
  moneda: "moneda",
  precio_texto: "precioTexto",
  direccion_publicada: "direccion",
  zona: "zona",
  partido: "partido",
  m2_cubiertos: "m2Cubiertos",
  m2_terreno: "m2Terreno",
  m2_libres: "m2Libres",
  ambientes: "ambientes",
  dormitorios: "dormitorios",
  banos: "banos",
  cochera: "cochera",
  antiguedad_anios: "antiguedad",
  apto_credito: "aptoCredito",
  estado_aviso: "estado",
  alquilada_reservada: "reservada",
  descripcion: "descripcion",
  detalles: "detalles",
  lat: "lat",
  lng: "lng",
  inmobiliaria: "inmobiliaria",
} as const satisfies Record<string, keyof Aviso>;
const COLUMNAS = Object.keys(CAMPOS) as (keyof typeof CAMPOS)[];
// Lo que ya leyó la planilla a mano no se cambia por la versión corta de una tarjeta.
const DE_LA_PLANILLA = new Set(["tipo", "direccion_publicada", "zona", "partido", "inmobiliaria", "detalles"]);
// Leída la ficha, del listado solo se toma lo que cambia con el tiempo: el resto viene resumido o abreviado.
const DEL_LISTADO = new Set(["precio", "moneda", "precio_texto", "estado_aviso", "alquilada_reservada"]);

/** Las corridas de sitios distintos van a la vez: comparten la numeración y las casas conocidas. */
type Compartido = { indice: Indice; proximoId: number };
const COMPARTIDOS = new WeakMap<Database.Database, Compartido>();

export class Almacen {
  private readonly compartido: Compartido;
  private readonly casaDeAviso: Map<string, number>;
  private readonly nombres: Map<string, string>;

  constructor(
    private readonly db: Database.Database,
    private readonly fuenteId: string,
    archivoCasas = CASAS_JSON,
    /** Quién leyó los avisos, si no fue un adaptador. */
    private readonly cargadoPor: string | null = null,
  ) {
    completarClaves(db);
    this.casaDeAviso = leerCasas(archivoCasas);
    this.nombres = new Map(
      (db.prepare("SELECT nombre FROM sources").pluck().all() as string[]).map((nombre) => [
        slugify(nombre),
        nombre,
      ]),
    );
    const maximo = db.prepare("SELECT MAX(id) FROM properties").pluck().get() as number | null;
    const indice = new Indice();
    const proximoId = Math.max(PRIMER_ID, (maximo ?? 0) + 1, ...[...this.casaDeAviso.values()].map((id) => id + 1));
    this.compartido = COMPARTIDOS.get(db) ?? { indice, proximoId };
    COMPARTIDOS.set(db, Object.assign(this.compartido, { indice, proximoId: Math.max(proximoId, this.compartido.proximoId) }));
    for (const casa of db
      .prepare(
        `SELECT id, direccion_publicada direccion, zona, partido, tipo, precio_referencia precio, ambientes,
                m2_cubiertos m2Cubiertos, m2_terreno m2Terreno, lat, lng FROM properties`,
      )
      .all() as (Comparable & { id: number })[]) {
      indice.agregar(casa.id, casa);
    }
  }

  guardar(original: Aviso, ref: string, ahora: string): Guardado {
    const aviso = {
      ...original,
      inmobiliaria: this.nombres.get(slugify(original.inmobiliaria ?? "")) ?? original.inmobiliaria,
    };
    const previo = this.db.prepare("SELECT * FROM listings WHERE clave = ?").get(aviso.clave) as
      | ListingRow
      | undefined;
    return previo ? this.actualizar(previo, aviso, ref, ahora) : this.crear(aviso, ref, ahora);
  }

  private actualizar(previo: ListingRow, aviso: Aviso, ref: string, ahora: string): Guardado {
    const protegidas = previo.raw_ref === "seed" || String(previo.id).startsWith("seed");
    const conFicha = !aviso.ficha && previo.ficha_at !== null;
    const cambios = COLUMNAS.filter((columna) => {
      const nuevo = aviso[CAMPOS[columna]];
      if (nuevo === null || nuevo === previo[columna]) return false;
      if (previo[columna] === null) return true;
      return !(protegidas && DE_LA_PLANILLA.has(columna)) && !(conFicha && !DEL_LISTADO.has(columna));
    });
    const precioNuevo = aviso.precio;
    const cambioPrecio = precioNuevo !== null && previo.precio !== null && precioNuevo !== previo.precio;
    if (precioNuevo !== null && precioNuevo !== previo.precio) {
      if (previo.precio !== null && !this.tieneHistorial(previo.id)) {
        this.anotarPrecio(previo.id, previo.property_id, previo.precio, previo.first_seen_at);
      }
      this.anotarPrecio(previo.id, previo.property_id, precioNuevo, ahora);
    }

    const valores = Object.fromEntries(cambios.map((columna) => [columna, aviso[CAMPOS[columna]]]));
    this.db
      .prepare(
        `UPDATE listings SET ${cambios.map((columna) => `${columna} = @${columna}, `).join("")}
           active = 1, last_seen_at = @ahora, scraped_at = @ahora, 
           -- Un aviso cargado con ayuda no le saca el suyo a la fuente que lo lee sola.
           scrape_source_id = CASE WHEN @cargadoPor IS NULL THEN @fuente ELSE COALESCE(scrape_source_id, @fuente) END,
           cargado_por = CASE
             WHEN @cargadoPor IS NOT NULL THEN CASE WHEN scrape_source_id IS NULL OR cargado_por IS NOT NULL THEN @cargadoPor END
             WHEN raw_ref NOT LIKE 'fuente:%' THEN cargado_por END, -- Solo se le completó un dato: sigue valiendo.
           precision_mapa = COALESCE(@precision, precision_mapa), raw_ref = @ref, ficha_at = CASE WHEN @ficha = 1 THEN @ahora ELSE ficha_at END
         WHERE id = @id`,
      )
      .run({ ...valores, id: previo.id, precision: conFicha && previo.lat !== null ? null : precision(aviso), ahora, ref, fuente: this.fuenteId, cargadoPor: this.cargadoPor, ficha: aviso.ficha ? 1 : 0 });

    // Un aviso guardado sin casa puede ganarla cuando la ficha aclara el tipo o la zona.
    if (previo.property_id === null) this.vincular(previo.id, aviso, ahora);
    const estado = cambios.length > 0 || previo.active === 0 ? "actualizado" : "igual";
    return { estado, cambioPrecio };
  }

  private crear(aviso: Aviso, ref: string, ahora: string): Guardado {
    const valores = Object.fromEntries(COLUMNAS.map((columna) => [columna, aviso[CAMPOS[columna]]]));
    this.db
      .prepare(
        `INSERT INTO listings (id, clave, source_id, scrape_source_id, source_listing_id, url_aviso,
           operacion, ${COLUMNAS.join(", ")}, precision_mapa, rol, first_seen_at, last_seen_at,
           scraped_at, ficha_at, active, raw_ref, cargado_por)
         VALUES (@clave, @clave, @fuente, @fuente, @idEnFuente, @url, @operacion,
           ${COLUMNAS.map((columna) => `@${columna}`).join(", ")}, @precision, 'adicional', @ahora, @ahora,
           @ahora, @fichaAt, 1, @ref, @cargadoPor)`,
      )
      .run({
        ...valores,
        clave: aviso.clave,
        fuente: this.fuenteId,
        idEnFuente: aviso.idEnFuente,
        url: aviso.url,
        operacion: aviso.operacion,
        precision: precision(aviso),
        ahora,
        cargadoPor: this.cargadoPor,
        fichaAt: aviso.ficha ? ahora : null,
        ref,
      });
    const casa = this.vincular(aviso.clave, aviso, ahora);
    if (aviso.precio !== null) this.anotarPrecio(aviso.clave, casa, aviso.precio, ahora);
    return { estado: "nuevo", cambioPrecio: false };
  }

  /** Solo arma casa para lo que entra en el catálogo: vivienda, en venta y en un partido que se sigue. */
  private vincular(listingId: string, aviso: Aviso, ahora: string): number | null {
    const mercado = mercadoDe(aviso.partido);
    if (aviso.operacion !== "venta" || !aviso.tipo || !mercado) return null;
    const guardada = this.casaDeAviso.get(aviso.clave) ?? null;
    let casa = guardada !== null && this.existe(guardada) ? guardada : this.compartido.indice.buscar(aviso);
    if (casa === null) {
      casa = guardada ?? this.compartido.proximoId++;
      this.db
        .prepare(
          `INSERT INTO properties (id, market_id, partido, tipo, origen, origen_datos, imported_at, updated_at)
           VALUES (?, ?, ?, ?, 'scrape', ?, ?, ?)`,
        )
        .run(casa, mercado.id, mercado.partido, aviso.tipo, this.nombreFuente(), ahora, ahora);
      this.db.prepare("UPDATE listings SET rol = 'principal' WHERE id = ?").run(listingId);
      restoreMarkOf(this.db, casa);
      this.compartido.indice.agregar(casa, aviso);
    }
    this.db.prepare("UPDATE listings SET property_id = ? WHERE id = ?").run(casa, listingId);
    this.db
      .prepare("INSERT OR IGNORE INTO listing_properties (listing_id, property_id) VALUES (?, ?)")
      .run(listingId, casa);
    return casa;
  }

  private existe(id: number): boolean {
    return this.db.prepare("SELECT 1 FROM properties WHERE id = ?").get(id) !== undefined;
  }

  private nombreFuente(): string {
    return this.db.prepare("SELECT nombre FROM sources WHERE id = ?").pluck().get(this.fuenteId) as string;
  }

  private tieneHistorial(listingId: string): boolean {
    return this.db.prepare("SELECT 1 FROM price_history WHERE listing_id = ?").get(listingId) !== undefined;
  }

  private anotarPrecio(listingId: string, casa: number | null, precio: number, fecha: string): void {
    this.db
      .prepare(
        "INSERT INTO price_history (listing_id, property_id, precio, moneda, captured_at) VALUES (?, ?, ?, 'USD', ?)",
      )
      .run(listingId, casa, precio, fecha);
  }
}

function precision({ lat, puntoExacto }: Aviso): "aviso" | "cuadra" | null {
  if (lat === null) return null;
  return puntoExacto ? "aviso" : "cuadra";
}

/** Les pone identidad a los avisos de la planilla, para reconocerlos cuando aparezcan en la web. */
export function completarClaves(db: Database.Database): void {
  const filas = db
    .prepare("SELECT id, url_aviso FROM listings WHERE clave IS NULL AND url_aviso IS NOT NULL")
    .all() as { id: string; url_aviso: string }[];
  const actualizar = db.prepare(
    "UPDATE listings SET clave = @clave WHERE id = @id AND NOT EXISTS (SELECT 1 FROM listings WHERE clave = @clave)",
  );
  db.transaction(() => {
    for (const { id, url_aviso } of filas) {
      const clave = claveDeUrl(url_aviso);
      if (clave) actualizar.run({ id, clave });
    }
  })();
}

function leerCasas(archivo: string): Map<string, number> {
  if (!fs.existsSync(archivo)) return new Map();
  return new Map(Object.entries(JSON.parse(fs.readFileSync(archivo, "utf8")) as Record<string, number>));
}

export function guardarCasas(db: Database.Database, archivo = CASAS_JSON): void {
  const filas = db
    .prepare("SELECT clave, property_id FROM listings WHERE property_id >= ? AND clave IS NOT NULL ORDER BY property_id, clave")
    .all(PRIMER_ID) as { clave: string; property_id: number }[];
  // Lo que la base todavía no volvió a ver se conserva: puede ser una base recién rehecha.
  const casas = leerCasas(archivo);
  for (const fila of filas) casas.set(fila.clave, fila.property_id);
  fs.writeFileSync(archivo, `${JSON.stringify(Object.fromEntries(casas), null, 1)}\n`, "utf8");
}

type AvisoGuardado = {
  property_id: number;
  rol: string;
  scraped_at: string | null;
  ficha_at: string | null;
  scrape_source_id: string | null;
  cargado_por: string | null;
  tipo: string | null;
  precio: number | null;
  direccion_publicada: string | null;
  partido: string | null;
  zona: string | null;
  m2_cubiertos: number | null;
  m2_terreno: number | null;
  m2_libres: number | null;
  ambientes: number | null;
  dormitorios: number | null;
  banos: number | null;
  cochera: string | null;
  antiguedad_anios: number | null;
  apto_credito: string | null;
  estado_aviso: string | null;
  alquilada_reservada: string | null;
  descripcion: string | null;
  detalles: string | null;
  lat: number | null;
  lng: number | null;
  precision_mapa: string | null;
  inmobiliaria: string | null;
  source_id: string | null;
};

/**
 * Lleva a cada casa lo que se leyó en sus avisos. En las de la planilla solo
 * actualiza el precio y completa lo que faltaba; las nuevas salen enteras de acá.
 * Se puede repetir: también corre después de reimportar la planilla.
 */
export function consolidar(db: Database.Database): void {
  const avisos = db
    .prepare(
      `SELECT l.* FROM listings l
       WHERE l.property_id IN (SELECT property_id FROM listings WHERE scraped_at IS NOT NULL)
       ORDER BY l.property_id, CASE l.rol WHEN 'principal' THEN 0 ELSE 1 END, l.active DESC, l.id`,
    )
    .all() as AvisoGuardado[];
  const porCasa = new Map<number, AvisoGuardado[]>();
  for (const aviso of avisos) {
    const grupo = porCasa.get(aviso.property_id);
    if (grupo) grupo.push(aviso);
    else porCasa.set(aviso.property_id, [aviso]);
  }
  const casas = db.prepare("SELECT * FROM properties").all() as (Record<string, unknown> & {
    id: number;
    origen: string;
  })[];
  db.transaction(() => {
    for (const casa of casas) {
      const suyos = porCasa.get(casa.id);
      if (!suyos) continue;
      const cambios = casa.origen === "scrape" ? casaNueva(suyos) : casaDePlanilla(casa, suyos);
      const valores = { ...cambios, avisos_unificados: suyos.length };
      const columnas = Object.keys(valores);
      db.prepare(
        `UPDATE properties SET ${columnas.map((columna) => `${columna} = @${columna}`).join(", ")} WHERE id = @id`,
      ).run({ ...valores, id: casa.id });
    }
  })();
}

function primero<K extends keyof AvisoGuardado>(avisos: AvisoGuardado[], campo: K): AvisoGuardado[K] | null {
  return avisos.find((aviso) => aviso[campo] !== null)?.[campo] ?? null;
}

function casaNueva(avisos: AvisoGuardado[]): Record<string, unknown> {
  const tipo = primero(avisos, "tipo");
  const estado = primero(avisos, "estado_aviso");
  const detalles = primero(avisos, "detalles");
  const lectura = leerAviso({ tipo, descripcion: primero(avisos, "descripcion"), estado, detalles });
  const cubiertos = primero(avisos, "m2_cubiertos");
  const terreno = primero(avisos, "m2_terreno") ?? lectura.m2Lote;
  const direccion = primero(avisos, "direccion_publicada");
  const ubicado = avisos.find((aviso) => puntoPlanilla(aviso));
  const principal = avisos[0];
  return {
    direccion_publicada: direccion,
    direccion_normalizada: normalizeAddress(direccion),
    zona: avisos.find((aviso) => aviso.zona && !esPartidoEntero(aviso.zona, aviso.partido))?.zona ?? primero(avisos, "zona"),
    tipo,
    precio_referencia: primero(avisos, "precio"),
    moneda: "USD",
    ambientes: primero(avisos, "ambientes"),
    dormitorios: primero(avisos, "dormitorios"),
    banos: primero(avisos, "banos"),
    cochera: primero(avisos, "cochera"),
    antiguedad_anios: primero(avisos, "antiguedad_anios"),
    m2_cubiertos: cubiertos,
    m2_terreno: terreno,
    m2_libres: primero(avisos, "m2_libres") ?? metrosLibres(terreno, cubiertos),
    medidas_lote: lectura.medidasLote,
    apto_credito: primero(avisos, "apto_credito") ?? lectura.aptoCredito,
    estado_aviso: estado,
    alquilada_reservada: primero(avisos, "alquilada_reservada") ?? lectura.reservada,
    dos_o_mas_viviendas: lectura.dosOMasViviendas,
    detalles,
    inmobiliaria: primero(avisos, "inmobiliaria"),
    lat: ubicado?.lat ?? null,
    lng: ubicado?.lng ?? null,
    precision_mapa: ubicado?.precision_mapa ?? "desconocida",
    nivel_revision: nivel(principal),
    independiente: lectura.independiente,
    habitable: lectura.habitable,
    patio_aviso: lectura.patio,
    ampliable_aviso: lectura.ampliable,
  };
}

/** Lo que cargó una persona o una IA no se confunde con lo que leyó el código. */
export const NIVEL_CON_AYUDA = "Cargado con ayuda";

function nivel(aviso: AvisoGuardado): string {
  if (aviso.cargado_por) return NIVEL_CON_AYUDA;
  if (esZonaprop(aviso.scrape_source_id)) return "Aviso de Zonaprop";
  return aviso.ficha_at ? "Ficha completa" : "Listado";
}

const COMPLETABLES = {
  ambientes: "ambientes",
  dormitorios: "dormitorios",
  banos: "banos",
  cochera: "cochera",
  antiguedad_anios: "antiguedad_anios",
  estado_aviso: "estado_aviso",
  alquilada_reservada: "alquilada_reservada",
  detalles: "detalles",
} as const satisfies Record<string, keyof AvisoGuardado>;

function casaDePlanilla(casa: Record<string, unknown>, avisos: AvisoGuardado[]): Record<string, unknown> {
  const leidos = avisos.filter((aviso) => aviso.scraped_at !== null);
  const cambios: Record<string, unknown> = {};
  const principal = avisos[0];
  if (principal.scraped_at !== null && principal.precio !== null) cambios.precio_referencia = principal.precio;
  else if (casa.precio_referencia === null) cambios.precio_referencia = primero(leidos, "precio");
  for (const [columna, campo] of Object.entries(COMPLETABLES)) {
    if (casa[columna] === null) cambios[columna] = primero(leidos, campo);
  }
  // Las medidas van juntas: mezclar el terreno de un aviso con los cubiertos de otro inventa metros libres.
  if (casa.m2_cubiertos === null && casa.m2_terreno === null) {
    const medido = leidos.find((aviso) => aviso.m2_cubiertos !== null || aviso.m2_terreno !== null);
    if (medido) {
      cambios.m2_cubiertos = medido.m2_cubiertos;
      cambios.m2_terreno = medido.m2_terreno;
      cambios.m2_libres = casa.m2_libres ?? medido.m2_libres;
    }
  }
  if (casa.apto_credito === "No informa" || casa.apto_credito === null) {
    cambios.apto_credito = primero(leidos, "apto_credito") ?? casa.apto_credito;
  }
  const ubicado = leidos.find((aviso) => aviso.precision_mapa !== "cuadra" && puntoPlanilla(aviso));
  if (ubicado && casa.precision_mapa !== "aviso") {
    Object.assign(cambios, { lat: ubicado.lat, lng: ubicado.lng, precision_mapa: "aviso" });
  }
  // La planilla la había leído solo desde la tarjeta: ahora está la ficha entera.
  const ficha = leidos.find((aviso) => aviso.ficha_at !== null && aviso.descripcion !== null);
  if (casa.nivel_revision === "Listado" && ficha) {
    const lectura = leerAviso({
      tipo: casa.tipo as string | null,
      descripcion: ficha.descripcion,
      estado: ficha.estado_aviso,
      detalles: ficha.detalles,
    });
    cambios.nivel_revision = "Ficha completa";
    if (casa.independiente === "A verificar") cambios.independiente = lectura.independiente;
    if (casa.habitable === "A verificar") cambios.habitable = lectura.habitable;
    cambios.patio_aviso = casa.patio_aviso ?? lectura.patio;
    cambios.ampliable_aviso = casa.ampliable_aviso ?? lectura.ampliable;
  }
  return cambios;
}
