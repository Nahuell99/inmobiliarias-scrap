import type Database from "better-sqlite3";
import { listSources, upsertSource, type SourceRow } from "../db/sources.js";
import { ADAPTADORES } from "./adaptadores/index.js";
import { Cliente } from "./cliente.js";
import { Raw } from "./raw.js";

export type Diagnostico = {
  familia: string;
  adaptador: string | null;
  confianza: number;
  modo: "codigo" | "hibrido" | "ia";
  detalle: string;
};

/** Plataformas que se reconocen aunque todavía no tengan adaptador. */
const OTRAS_FAMILIAS: [string, RegExp][] = [
  ["argenprop", /argenprop\.com\/(?:casas|inmuebles)/i],
];

/** Reconoce la familia por la portada. Es barato: robots.txt y una página. */
export async function diagnosticar(web: string, cliente: Cliente): Promise<Diagnostico> {
  const portal = ADAPTADORES.find((adaptador) => adaptador.detectar({ url: web, html: "" }) === 1);
  const html = portal ? "" : (await cliente.get(web)).cuerpo;
  const [mejor] = ADAPTADORES.map((adaptador) => ({
    adaptador,
    confianza: adaptador.detectar({ url: web, html }),
  })).sort((a, b) => b.confianza - a.confianza);
  const familia = mejor.adaptador.familia ?? mejor.adaptador.id;
  if (mejor.confianza >= 0.8) {
    return {
      familia,
      adaptador: mejor.adaptador.id,
      confianza: mejor.confianza,
      modo: "codigo",
      detalle: `Reconocida como ${mejor.adaptador.nombre}`,
    };
  }
  if (mejor.confianza > 0) {
    return {
      familia,
      adaptador: null,
      confianza: mejor.confianza,
      modo: "hibrido",
      detalle: `Tiene rastros de ${mejor.adaptador.nombre}, pero no el listado que lee el adaptador`,
    };
  }
  const otra = OTRAS_FAMILIAS.find(([, patron]) => patron.test(html));
  return {
    familia: otra?.[0] ?? "propia",
    adaptador: null,
    confianza: otra ? 0.7 : 0,
    modo: "hibrido",
    detalle: otra ? `Reconocida como ${otra[0]}. Todavía no hay adaptador` : "No es de una familia conocida",
  };
}

export function clienteDeDiagnostico(nombre: string): Cliente {
  const dia = new Date().toISOString().slice(0, 10);
  return new Cliente({ raw: new Raw(`${dia}/diagnostico/${nombre}`), pausaMs: 3000, maxPedidos: 6 });
}

/** La web de una fuente. Si la planilla no la tiene, sale de sus propios avisos. */
export function webDe(db: Database.Database, source: SourceRow): string | null {
  const urls = db
    .prepare("SELECT url_aviso FROM listings WHERE source_id = ? AND url_aviso IS NOT NULL")
    .pluck()
    .all(source.id) as string[];
  const conteo = new Map<string, number>();
  for (const url of urls) {
    const { origin } = new URL(url);
    conteo.set(origin, (conteo.get(origin) ?? 0) + 1);
  }
  const [masUsada] = [...conteo].sort((a, b) => b[1] - a[1]);
  return masUsada?.[0] ?? source.web;
}

export async function diagnosticarFuente(
  db: Database.Database,
  source: SourceRow,
): Promise<{ source: SourceRow; web: string | null; diagnostico: Diagnostico | null; error: string | null }> {
  const web = webDe(db, source);
  if (!web) return { source, web, diagnostico: null, error: "No tiene web ni avisos" };
  try {
    const diagnostico = await diagnosticar(web, clienteDeDiagnostico(source.id));
    // Los avisos de una inmobiliaria sin web propia ya vienen con la corrida del portal.
    const esPortal = diagnostico.familia === "zonaprop" && source.id !== "zonaprop";
    upsertSource(db, {
      ...source,
      web,
      familia: diagnostico.familia,
      modo: diagnostico.modo,
      adapter_id: esPortal ? null : diagnostico.adaptador,
      diagnosticada_at: new Date().toISOString(),
      diagnostico: esPortal ? "Publica en Zonaprop: la cubre esa corrida" : diagnostico.detalle,
    });
    return { source, web, diagnostico, error: null };
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    upsertSource(db, { ...source, web, diagnosticada_at: new Date().toISOString(), diagnostico: mensaje });
    return { source, web, diagnostico: null, error: mensaje };
  }
}

export async function diagnosticarTodas(
  db: Database.Database,
  alTerminar: (resultado: Awaited<ReturnType<typeof diagnosticarFuente>>) => void,
  elegir: (source: SourceRow) => boolean = () => true,
  simultaneas = 4,
): Promise<void> {
  // Son webs distintas: en cada una hay un solo pedido por vez.
  const pendientes = listSources(db).filter(elegir);
  const trabajar = async () => {
    for (let source = pendientes.shift(); source; source = pendientes.shift()) {
      alTerminar(await diagnosticarFuente(db, source));
    }
  };
  await Promise.all(Array.from({ length: simultaneas }, trabajar));
}
