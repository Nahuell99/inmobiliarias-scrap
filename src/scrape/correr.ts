import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { loadCriteria, recalculate } from "../db/criteria.js";
import { actualizarCola } from "../db/directorio.js";
import { agruparDuplicados, restaurarDecisiones } from "../db/duplicados.js";
import { Bloqueo, Cliente, Interrumpido, Limite, NoPermitido, RespuestaInvalida, SinRespuesta } from "./cliente.js";
import { Almacen, consolidar, guardarCasas } from "./guardar.js";
import { Raw } from "./raw.js";
import {
  avisoSchema,
  CambioDeFormato,
  type Adaptador,
  type Aviso,
  type Cobertura,
  type Fuente,
  type Tanda,
} from "./tipos.js";

const HORAS_REANUDABLE = 48;
/** Después de un bloqueo se deja descansar a la web. */
export const MINUTOS_DE_ESPERA = 60;
const MAX_ERRORES = 50;
/** Si desaparece más que esto de golpe, lo más probable es que haya fallado la lectura. */
const BAJAS_CREIBLES = 0.4;
/** Acá cada ausencia se comprobó abriendo la ficha, así que se tolera más. */
const RETIROS_CREIBLES = 0.7;

export type Opciones = {
  /** Tope de fichas a pedir. Por defecto, lo que necesite el adaptador. */
  fichas?: number;
  maxPedidos?: number;
  desdeCero?: boolean;
  /** Vuelve a leer lo ya bajado, sin tocar la web. */
  reprocesar?: boolean;
  /** Carpeta con páginas de resultados guardadas a mano. No toca la web. */
  archivos?: string;
  forzar?: boolean;
  signal?: AbortSignal;
  avisar?: (mensaje: string) => void;
  /** Para las pruebas. */
  fetch?: typeof fetch;
  dormir?: (ms: number) => Promise<void>;
  raizRaw?: string;
  archivoCasas?: string | null;
  archivoDecisiones?: string;
};

export type Resumen = {
  corrida: number;
  fuente: string;
  estado: "completa" | "parcial" | "error";
  motivo: string | null;
  leidos: number;
  nuevos: number;
  actualizados: number;
  precios: number;
  bajas: number;
  fichas: number;
  pedidos: number;
  errores: string[];
  /** El sitio no contestó: vale la pena probar una vez más, más tarde. */
  reintentable: boolean;
};

type CorridaRow = {
  id: number;
  started_at: string;
  finished_at: string | null;
  estado: string;
  motivo: string | null;
  raw_dir: string | null;
  reanudable: number;
};

export async function correr(
  db: Database.Database,
  fuente: Fuente,
  adaptador: Adaptador,
  opciones: Opciones = {},
): Promise<Resumen> {
  loadCriteria(db); // Sin la planilla importada no se puede evaluar: mejor saberlo antes de pedir nada.
  const inicio = new Date();
  const avisar = opciones.avisar ?? (() => {});
  const anterior = corridaAnterior(db, fuente.id);
  // Reprocesar no vuelve a ver los avisos: conserva la fecha de cuando se bajaron.
  const ahora = (opciones.reprocesar && anterior?.started_at) || inicio.toISOString();
  if (!opciones.forzar && !opciones.reprocesar && !opciones.archivos) respetarDescanso(db, fuente, inicio);

  const corrida = Number(
    db
      .prepare("INSERT INTO scrape_runs (source_id, started_at, estado, reanudable) VALUES (?, ?, 'en_curso', 1)")
      .run(fuente.id, ahora).lastInsertRowid,
  );
  const rawDir = `${inicio.toISOString().slice(0, 10)}/${fuente.id}/corrida-${corrida}`;
  db.prepare("UPDATE scrape_runs SET raw_dir = ? WHERE id = ?").run(rawDir, corrida);

  const raw = new Raw(rawDir, opciones.raizRaw);
  if (opciones.reprocesar) {
    if (!anterior) throw new Error(`${fuente.nombre} no tiene corridas guardadas para reprocesar`);
    for (const dir of corridasDeLaFuente(db, fuente.id)) raw.reusar(dir);
  } else if (!opciones.desdeCero && !opciones.archivos) {
    for (const dir of cadenaReanudable(db, fuente.id, corrida, inicio)) {
      const paginas = raw.reusar(dir);
      if (paginas > 0) avisar(`Sigue la corrida que quedó cortada: ${paginas} páginas ya estaban bajadas`);
    }
  }
  const cliente = new Cliente({
    raw,
    pausaMs: adaptador.pausaMs,
    maxPedidos: opciones.maxPedidos,
    soloRaw: opciones.reprocesar,
    signal: opciones.signal,
    fetch: opciones.fetch,
    dormir: opciones.dormir,
  });

  const resumen: Resumen = {
    corrida, fuente: fuente.id, estado: "completa", motivo: null,
    leidos: 0, nuevos: 0, actualizados: 0, precios: 0, bajas: 0, fichas: 0, pedidos: 0, errores: [], reintentable: false,
  };
  const anotarError = (mensaje: string) => {
    if (resumen.errores.length < MAX_ERRORES) resumen.errores.push(mensaje);
  };
  let reanudable = false;

  try {
    const almacen = new Almacen(db, fuente.id, opciones.archivoCasas ?? undefined);
    const nuevas = new Set<string>();
    const guardar = (avisos: Aviso[], ref: string) =>
      db.transaction(() => {
        for (const leido of avisos) {
          const aviso = avisoSchema.safeParse(leido);
          if (!aviso.success) {
            const { path, message } = aviso.error.issues[0];
            anotarError(`${leido.url}: ${path.join(".")} ${message}`);
            continue;
          }
          const { estado, cambioPrecio } = almacen.guardar(aviso.data, ref, ahora);
          if (estado === "nuevo") nuevas.add(aviso.data.clave);
          if (cambioPrecio) resumen.precios += 1;
          if (estado === "actualizado" && !nuevas.has(aviso.data.clave)) cambiadas.add(aviso.data.clave);
          leidas.add(aviso.data.clave);
        }
      })();
    const leidas = new Set<string>();
    const cambiadas = new Set<string>();

    const listado = opciones.archivos
      ? leerArchivos(adaptador, raw, opciones.archivos)
      : adaptador.listar(fuente, cliente);
    for (;;) {
      const paso = await listado.next();
      if (paso.done) {
        if (!paso.value.completa) {
          resumen.estado = "parcial";
          resumen.motivo = paso.value.motivo ?? "El listado quedó incompleto";
        }
        break;
      }
      const habia = nuevas.size;
      guardar(paso.value.avisos, paso.value.ref);
      // Las casas nuevas quedan completas desde ya, aunque la corrida se corte de golpe.
      if (nuevas.size > habia) evaluarCasas(db);
      Object.assign(resumen, { leidos: leidas.size, nuevos: nuevas.size, actualizados: cambiadas.size });
      avisar(`${leidas.size} avisos leídos, ${nuevas.size} nuevos`);
    }
    // Si los conocidos se abren uno por uno, eso dice mejor cuáles ya no están.
    if (resumen.estado === "completa" && !adaptador.revisaConocidos) {
      const bajas = marcarBajas(db, fuente, adaptador, ahora);
      if (bajas === null) {
        resumen.estado = "parcial";
        resumen.motivo = "Faltan demasiados avisos de golpe. No se dio de baja ninguno: revisá el adaptador";
      } else resumen.bajas = bajas;
    }

    const retirados: string[] = [];
    const tope = opciones.archivos ? 0 : opciones.fichas ?? (adaptador.fichas === "faltantes" ? Infinity : 0);
    const conocidos = adaptador.revisaConocidos && tope > 0 ? sinVer(db, fuente, ahora) : [];
    const pendientes = [
      ...new Set([...conocidos, ...fichasPendientes(db, fuente.id, adaptador.fichas === "ninguna", opciones.reprocesar === true, tope)]),
    ].slice(0, tope);
    if (conocidos.length > 0) avisar(`${conocidos.length} avisos conocidos no aparecieron: se revisan uno por uno`);
    for (const [i, url] of pendientes.entries()) {
      try {
        const { aviso, ref } = await adaptador.ficha(url, fuente, cliente);
        guardar([aviso], ref);
        resumen.fichas += 1;
      } catch (error) {
        if (opciones.reprocesar && error instanceof Limite) continue; // Esa ficha nunca se bajó.
        if (error instanceof RespuestaInvalida && (error.status === 404 || error.status === 410)) {
          retirados.push(url);
          continue;
        }
        if (!(error instanceof CambioDeFormato || error instanceof RespuestaInvalida || error instanceof NoPermitido)) {
          throw error;
        }
        anotarError((error as Error).message);
        // Una ficha rara es un aviso raro. Muchas seguidas es que cambió la web.
        if (resumen.fichas === 0 && i >= 4) throw error;
      }
      if ((i + 1) % 10 === 0) avisar(`${i + 1} de ${pendientes.length} fichas`);
    }
    if (retirados.length > 10 && retirados.length > pendientes.length * RETIROS_CREIBLES) {
      throw new CambioDeFormato(`${retirados.length} de ${pendientes.length} fichas ya no existen. No se dio de baja ninguna: revisá el adaptador`);
    }
    Object.assign(resumen, { leidos: leidas.size, nuevos: nuevas.size, actualizados: cambiadas.size });
    resumen.bajas += retirar(db, fuente.id, retirados, ahora);
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    const corte = error instanceof Bloqueo || error instanceof Limite || error instanceof Interrumpido || error instanceof SinRespuesta;
    resumen.reintentable = error instanceof SinRespuesta;
    reanudable = corte && !opciones.reprocesar;
    resumen.estado = corte || resumen.leidos > 0 ? "parcial" : "error";
    resumen.motivo = error instanceof Bloqueo ? `Bloqueo: ${mensaje}` : mensaje;
    anotarError(mensaje);
  }
  resumen.pedidos = cliente.pedidos;

  db.transaction(() => {
    evaluarCasas(db);
    restaurarDecisiones(db, opciones.archivoDecisiones);
    agruparDuplicados(db);
    db.prepare(
      `UPDATE scrape_runs SET finished_at = @fin, estado = @estado, motivo = @motivo, altas = @nuevos,
         bajas = @bajas, cambios = @actualizados, precios = @precios, leidos = @leidos,
         fichas = @fichas, pedidos = @pedidos, errores = @errores, reanudable = @reanudable
       WHERE id = @corrida`,
    ).run({
      ...resumen,
      reintentable: undefined,
      fin: new Date().toISOString(),
      errores: resumen.errores.length > 0 ? JSON.stringify(resumen.errores) : null,
      reanudable: reanudable ? 1 : 0,
    });
    if (!opciones.reprocesar && !opciones.archivos) {
      db.prepare(
        `UPDATE sources SET ultima_corrida = @ahora, ultimo_error = @motivo,
           estado = CASE WHEN @estado = 'completa' THEN 'completa'
                         WHEN @leidos = 0 AND @estado <> 'completa' THEN 'sin_acceso' ELSE 'parcial' END
         WHERE id = @fuente`,
      ).run({ ahora, motivo: resumen.motivo, estado: resumen.estado, leidos: resumen.leidos, fuente: fuente.id });
    }
  })();
  actualizarCola(db);
  if (opciones.archivoCasas !== null) guardarCasas(db, opciones.archivoCasas);
  return resumen;
}

function evaluarCasas(db: Database.Database): void {
  db.transaction(() => {
    consolidar(db);
    recalculate(db);
  })();
}

async function* leerArchivos(
  adaptador: Adaptador,
  raw: Raw,
  carpeta: string,
): AsyncGenerator<Tanda, Cobertura> {
  if (!adaptador.leerGuardada) throw new Error(`${adaptador.nombre} no lee páginas guardadas`);
  const archivos = fs.readdirSync(carpeta).filter((nombre) => /\.html?$/i.test(nombre)).sort();
  if (archivos.length === 0) throw new Error(`No hay archivos .html en ${carpeta}`);
  for (const nombre of archivos) {
    const html = fs.readFileSync(path.join(carpeta, nombre), "utf8");
    yield { avisos: adaptador.leerGuardada(html), ref: raw.guardar(`archivo:${nombre}`, 200, html) };
  }
  return { completa: false, motivo: `Solo ${archivos.length} páginas guardadas a mano` };
}

function corridaAnterior(db: Database.Database, fuenteId: string): CorridaRow | undefined {
  return db
    .prepare("SELECT * FROM scrape_runs WHERE source_id = ? AND pedidos > 0 ORDER BY id DESC LIMIT 1")
    .get(fuenteId) as CorridaRow | undefined;
}

/** El descanso es del sitio: un portal que se lee para dos mercados tiene dos fuentes y una sola web. */
function respetarDescanso(db: Database.Database, fuente: Fuente, ahora: Date): void {
  const anterior = db
    .prepare(
      `SELECT r.* FROM scrape_runs r JOIN sources s ON s.id = r.source_id
       WHERE s.web = ? AND r.pedidos > 0 ORDER BY r.id DESC LIMIT 1`,
    )
    .get(fuente.web) as CorridaRow | undefined;
  if (!anterior?.motivo?.startsWith("Bloqueo") || !anterior.finished_at) return;
  const minutos = (ahora.getTime() - Date.parse(anterior.finished_at)) / 60_000;
  if (minutos >= MINUTOS_DE_ESPERA) return;
  throw new Error(
    `${fuente.nombre} cortó el acceso hace ${Math.round(minutos)} minutos. Esperá ${Math.ceil(MINUTOS_DE_ESPERA - minutos)} minutos más.`,
  );
}

function corridasDeLaFuente(db: Database.Database, fuenteId: string): string[] {
  return db
    .prepare("SELECT raw_dir FROM scrape_runs WHERE source_id = ? AND raw_dir IS NOT NULL ORDER BY id")
    .pluck()
    .all(fuenteId) as string[];
}

/** Corridas cortadas, una detrás de otra, hasta la última que terminó. */
function cadenaReanudable(db: Database.Database, fuenteId: string, actual: number, ahora: Date): string[] {
  const filas = db
    .prepare("SELECT * FROM scrape_runs WHERE source_id = ? AND id < ? ORDER BY id DESC")
    .all(fuenteId, actual) as CorridaRow[];
  const cadena: string[] = [];
  for (const fila of filas) {
    const horas = (ahora.getTime() - Date.parse(fila.started_at)) / 3_600_000;
    if (!fila.reanudable || !fila.raw_dir || horas > HORAS_REANUDABLE) break;
    cadena.unshift(fila.raw_dir);
  }
  return cadena;
}

/** Los avisos que ya no aparecen no se borran: quedan como no publicados. */
function marcarBajas(
  db: Database.Database,
  fuente: Fuente,
  { tiposRecorridos }: Adaptador,
  inicio: string,
): number | null {
  const suyos = `(scrape_source_id = @fuente OR scraped_at IS NULL AND clave LIKE @sitio
    AND (@tipos IS NULL OR tipo IN (SELECT value FROM json_each(@tipos)))) AND active = 1`;
  const valores = {
    fuente: fuente.id,
    sitio: sitioDe(fuente),
    tipos: tiposRecorridos && JSON.stringify(tiposRecorridos),
  };
  const activos = db.prepare(`SELECT COUNT(*) FROM listings WHERE ${suyos}`).pluck().get(valores) as number;
  const ausentes = db
    .prepare(`SELECT id FROM listings WHERE ${suyos} AND (scraped_at IS NULL OR scraped_at < @inicio)`)
    .pluck()
    .all({ ...valores, inicio }) as string[];
  if (ausentes.length > 10 && ausentes.length > activos * BAJAS_CREIBLES) return null;
  const baja = db.prepare(
    "UPDATE listings SET active = 0, scraped_at = ?, scrape_source_id = ? WHERE id = ?",
  );
  for (const id of ausentes) baja.run(inicio, fuente.id, id);
  return ausentes.length;
}

/** Avisos de este sitio que se conocían y no aparecieron en el listado de esta corrida. */
function sinVer(db: Database.Database, fuente: Fuente, inicio: string): string[] {
  return db
    .prepare(
      `SELECT url_aviso FROM listings
       WHERE (scrape_source_id = @fuente OR scraped_at IS NULL AND clave LIKE @sitio)
         AND active = 1 AND property_id IS NOT NULL AND (scraped_at IS NULL OR scraped_at < @inicio)
       ORDER BY scraped_at IS NOT NULL, scraped_at, precio`,
    )
    .pluck()
    .all({ fuente: fuente.id, sitio: sitioDe(fuente), inicio }) as string[];
}

function retirar(db: Database.Database, fuenteId: string, urls: string[], ahora: string): number {
  const baja = db.prepare(
    "UPDATE listings SET active = 0, scraped_at = ?, scrape_source_id = ? WHERE url_aviso = ? AND active = 1",
  );
  return urls.reduce((total, url) => total + baja.run(ahora, fuenteId, url).changes, 0);
}

/** Patrón de las claves de una web: "ejemplo.com.ar:%". */
function sitioDe(fuente: Fuente): string {
  return `${new URL(fuente.web).hostname.replace(/^www\./, "")}:%`;
}

/** Fichas que aportan algo: avisos en venta del catálogo que solo se vieron en la tarjeta. */
function fichasPendientes(
  db: Database.Database,
  fuenteId: string,
  aunqueTengaTexto: boolean,
  tambienLeidas: boolean,
  tope: number,
): string[] {
  if (tope <= 0) return [];
  const filas = db
    .prepare(
      `SELECT l.url_aviso FROM listings l JOIN properties p ON p.id = l.property_id
       WHERE l.scrape_source_id = @fuente AND l.active = 1
         AND (@todas = 1 AND l.apto_credito IS NULL AND p.origen = 'scrape'
              OR @leidas = 1 AND l.ficha_at IS NOT NULL
              OR l.ficha_at IS NULL AND (p.origen = 'scrape' OR l.descripcion IS NULL OR p.nivel_revision = 'Listado'))
       ORDER BY CASE p.resultado_criterios WHEN 'Cumple según el aviso' THEN 0 WHEN 'Falta verificar' THEN 1 ELSE 2 END,
         l.precio`,
    )
    .pluck()
    .all({ fuente: fuenteId, todas: aunqueTengaTexto ? 1 : 0, leidas: tambienLeidas ? 1 : 0 }) as string[];
  return filas.slice(0, tope);
}
