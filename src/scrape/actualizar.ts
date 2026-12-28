import type Database from "better-sqlite3";
import { paresDudosos } from "../db/duplicados.js";
import { listSources, upsertSource, type SourceRow } from "../db/sources.js";
import type { CambioDePrecio, CasaDelResumen, Etapa, FuenteLeida, ResumenActualizacion } from "../domain/actualizacion.js";
import { esZonaprop, idZonaprop, PRINCIPAL, type Mercado } from "../domain/mercados.js";
import { geocodeMissing } from "../geocode/run.js";
import { adaptadorPorId } from "./adaptadores/index.js";
import { correr, type Opciones, type Resumen } from "./correr.js";

/** Sitios distintos a la vez. A cada uno se le sigue pidiendo de a una página, con su pausa. */
const EN_PARALELO = 4;
const TOPE_LISTA = 40;
const PROMETEDORAS = ["Cumple según el aviso", "Falta verificar"];

export type OpcionesActualizar = {
  mercados: Mercado[];
  /** También las fuentes que nunca se leyeron. */
  todas?: boolean;
  /** Solo las inmobiliarias que nunca se leyeron. */
  nuevas?: boolean;
  sinMapa?: boolean;
  signal?: AbortSignal;
  avisar?: (mensaje: string) => void;
  correr?: Opciones;
  /** Para las pruebas. */
  leer?: (fuente: SourceRow) => Promise<Resumen>;
};

/** Portales, familias, webs propias y, al final, otra vuelta a las que no contestaron. */
export async function actualizar(db: Database.Database, opciones: OpcionesActualizar): Promise<ResumenActualizacion> {
  const { mercados, signal, avisar = () => {} } = opciones;
  const inicio = new Date().toISOString();
  const id = Number(
    db
      .prepare("INSERT INTO updates (market_id, started_at) VALUES (?, ?)")
      .run(mercados.length === 1 ? mercados[0].id : null, inicio).lastInsertRowid,
  );
  for (const mercado of mercados) asegurarZonaprop(db, mercado);
  const antes = foto(db);
  const leidas = new Map<string, FuenteLeida>();
  const sinRespuesta: SourceRow[] = [];

  const leer = async (fuente: SourceRow, etapa: Etapa) => {
    if (signal?.aborted) return;
    const desde = Date.now();
    const anotar = (datos: Pick<FuenteLeida, "estado" | "motivo" | "leidos" | "nuevos">) => {
      const leida = { id: fuente.id, nombre: fuente.nombre, etapa, ...datos, segundos: Math.round((Date.now() - desde) / 1000) };
      leidas.set(fuente.id, leida);
      avisar(`${fuente.nombre}: ${leida.estado}, ${leida.leidos} avisos, ${leida.nuevos} nuevos${leida.motivo ? `. ${leida.motivo}` : ""}`);
    };
    try {
      const resumen = await (opciones.leer?.(fuente) ??
        correr(db, { ...fuente, web: fuente.web! }, adaptadorPorId(fuente.adapter_id)!, { ...opciones.correr, signal }));
      if (resumen.reintentable && etapa !== "reintentos") sinRespuesta.push(fuente);
      anotar(resumen);
    } catch (error) {
      // Una fuente que falla no frena a las demás.
      anotar({ estado: "salteada", motivo: error instanceof Error ? error.message : String(error), leidos: 0, nuevos: 0 });
    }
  };

  const fuentes = elegirFuentes(db, mercados, opciones);
  for (const etapa of ["portales", "familias", "propias"] as const) {
    const suyas = fuentes.filter((fuente) => etapaDe(fuente) === etapa);
    // Las webs de una misma familia comparten servidor: van de a una.
    const grupos = Map.groupBy(suyas, (fuente) => (etapa === "propias" ? fuente.id : fuente.adapter_id!));
    await enParalelo([...grupos.values()], async (grupo) => {
      for (const fuente of grupo) await leer(fuente, etapa);
    });
  }
  for (const fuente of sinRespuesta) await leer(fuente, "reintentos");

  let mapa: ResumenActualizacion["mapa"] = null;
  if (!opciones.sinMapa && !signal?.aborted) {
    avisar("Ubicando las casas nuevas en el mapa");
    const { encontradas, porZona, sinUbicar } = await geocodeMissing(db);
    mapa = { ubicadas: encontradas, porZona, sinUbicar };
  }

  const resumen: ResumenActualizacion = {
    inicio,
    fin: new Date().toISOString(),
    interrumpida: signal?.aborted === true,
    mercados: mercados.map(({ partido }) => partido),
    fuentes: [...leidas.values()],
    ...comparar(antes, foto(db)),
    mapa,
  };
  db.prepare("UPDATE updates SET finished_at = ?, resumen_json = ? WHERE id = ?").run(resumen.fin, JSON.stringify(resumen), id);
  return resumen;
}

/** Las que ya se leyeron alguna vez, salvo que se pidan `todas` o solo las `nuevas`. */
function elegirFuentes(db: Database.Database, mercados: Mercado[], { todas, nuevas }: OpcionesActualizar): SourceRow[] {
  return listSources(db).filter(
    (fuente) =>
      fuente.web !== null &&
      adaptadorPorId(fuente.adapter_id) !== null &&
      mercados.some(({ id }) => id === (fuente.market_id ?? PRINCIPAL.id)) &&
      (nuevas ? !esZonaprop(fuente.id) && !fuente.ultima_corrida : todas || esZonaprop(fuente.id) || fuente.ultima_corrida),
  );
}

function etapaDe(fuente: SourceRow): Exclude<Etapa, "reintentos"> {
  if (esZonaprop(fuente.id)) return "portales";
  return adaptadorPorId(fuente.adapter_id)?.familia === "propia" ? "propias" : "familias";
}

/** Zonaprop no está en la planilla: se registra una fuente por mercado la primera vez. */
export function asegurarZonaprop(db: Database.Database, mercado: Mercado): void {
  const id = idZonaprop(mercado);
  if (listSources(db).some((fuente) => fuente.id === id)) return;
  upsertSource(db, {
    id,
    nombre: mercado === PRINCIPAL ? "Zonaprop" : `Zonaprop ${mercado.nombre}`,
    web: "https://www.zonaprop.com.ar",
    familia: "zonaprop",
    modo: "codigo",
    estado: "pendiente",
    adapter_id: "zonaprop",
    diagnosticada_at: new Date().toISOString(),
    diagnostico: "Portal",
    market_id: mercado.id,
  });
}

async function enParalelo<T>(tareas: T[], hacer: (tarea: T) => Promise<void>): Promise<void> {
  const pendientes = [...tareas];
  await Promise.all(
    Array.from({ length: Math.min(EN_PARALELO, pendientes.length) }, async () => {
      for (let tarea = pendientes.shift(); tarea !== undefined; tarea = pendientes.shift()) await hacer(tarea);
    }),
  );
}

type CasaFoto = CasaDelResumen & { partido: string; publicada: number };
type Foto = { casas: Map<number, CasaFoto>; pares: Set<string>; cola: Set<string> };

function foto(db: Database.Database): Foto {
  const casas = db
    .prepare(
      `SELECT p.id, p.direccion_publicada direccion, p.partido, p.zona, p.precio_referencia precio, p.resultado_criterios resultado,
              p.shortlist OR p.favorita marcada, EXISTS (SELECT 1 FROM listings l WHERE l.property_id = p.id AND l.active = 1) publicada
       FROM properties p`,
    )
    .all() as (Omit<CasaFoto, "marcada"> & { marcada: number })[];
  return {
    casas: new Map(casas.map((casa) => [casa.id, { ...casa, marcada: Boolean(casa.marcada) }])),
    pares: new Set(paresDudosos(db).map(({ a, b }) => `${a}-${b}`)),
    cola: new Set(db.prepare("SELECT clave FROM ai_queue WHERE estado IN ('pendiente', 'en_curso', 'propuesta')").pluck().all() as string[]),
  };
}

function comparar(antes: Foto, ahora: Foto): Pick<ResumenActualizacion, "altas" | "precios" | "bajas" | "volvieron" | "cola" | "repetidas"> {
  const altas: CasaFoto[] = [];
  const bajas: CasaFoto[] = [];
  const precios: CambioDePrecio[] = [];
  let volvieron = 0;
  for (const casa of ahora.casas.values()) {
    const previa = antes.casas.get(casa.id);
    if (!previa) {
      altas.push(casa);
      continue;
    }
    if (previa.publicada && !casa.publicada) bajas.push(casa);
    if (!previa.publicada && casa.publicada) volvieron += 1;
    if (previa.precio !== null && casa.precio !== null && previa.precio !== casa.precio) precios.push({ ...corta(casa), antes: previa.precio });
  }
  const nuevas = (de: Set<string>, en: Set<string>) => [...en].filter((clave) => !de.has(clave)).length;
  const porPartido: Record<string, number> = {};
  for (const { partido } of altas) porPartido[partido] = (porPartido[partido] ?? 0) + 1;
  return {
    altas: {
      total: altas.length,
      prometedoras: altas.filter(prometedora).length,
      porPartido,
      lista: altas.sort(porInteres).slice(0, TOPE_LISTA).map(corta),
    },
    precios: {
      total: precios.length,
      bajaron: precios.filter(({ precio, antes }) => precio! < antes).length,
      lista: precios.sort((a, b) => Number(b.marcada) - Number(a.marcada) || a.precio! / a.antes - b.precio! / b.antes).slice(0, TOPE_LISTA),
    },
    bajas: { total: bajas.length, lista: bajas.sort(porInteres).slice(0, TOPE_LISTA).map(corta) },
    volvieron,
    cola: { total: ahora.cola.size, nuevas: nuevas(antes.cola, ahora.cola) },
    repetidas: { total: ahora.pares.size, nuevas: nuevas(antes.pares, ahora.pares) },
  };
}

function prometedora({ resultado }: CasaDelResumen): boolean {
  return PROMETEDORAS.includes(resultado ?? "");
}

/** Primero las que ya elegiste, después las que pueden servir y las más baratas. */
function porInteres(a: CasaDelResumen, b: CasaDelResumen): number {
  return Number(b.marcada) - Number(a.marcada) || orden(a) - orden(b) || (a.precio ?? Infinity) - (b.precio ?? Infinity);
}

function orden({ resultado }: CasaDelResumen): number {
  const puesto = PROMETEDORAS.indexOf(resultado ?? "");
  return puesto < 0 ? PROMETEDORAS.length : puesto;
}

function corta({ id, direccion, zona, precio, resultado, marcada }: CasaDelResumen): CasaDelResumen {
  return { id, direccion, zona, precio, resultado, marcada };
}
