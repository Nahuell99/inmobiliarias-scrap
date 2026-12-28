import type Database from "better-sqlite3";
import { esZonaprop, idZonaprop, mercadoPorId, PRINCIPAL } from "../domain/mercados.js";
import type { FuenteDelDirectorio, PendienteIA, Situacion } from "../domain/directorio.js";

type Fila = {
  id: string;
  market_id: string;
  nombre: string;
  web: string | null;
  web_texto: string | null;
  instagram: string | null;
  instagram_url: string | null;
  telefono: string | null;
  familia: string;
  modo: string;
  estado: string;
  adapter_id: string | null;
  ultima_corrida: string | null;
  ultimo_error: string | null;
  observaciones: string | null;
  diagnosticada_at: string | null;
  diagnostico: string | null;
  nota: string | null;
  casas_anuncia: number | null;
  cargadas_planilla: number | null;
  casas: number;
  avisos: number;
  ultima_lectura: string | null;
  con_ayuda: string | null;
};

/** Cada inmobiliaria con su situación y el motivo. Se calcula al leer: no puede quedar vieja. */
export function leerDirectorio(db: Database.Database): FuenteDelDirectorio[] {
  const filas = db
    .prepare(
      `SELECT s.*, COUNT(DISTINCT CASE WHEN l.active = 1 THEN l.property_id END) casas,
              COUNT(CASE WHEN l.active = 1 AND l.property_id IS NOT NULL THEN 1 END) avisos,
              -- Las páginas guardadas a mano no cuentan como corrida, pero son una lectura.
              (SELECT started_at FROM scrape_runs WHERE source_id = s.id AND leidos > 0 ORDER BY id DESC LIMIT 1) ultima_lectura,
              MAX(CASE WHEN l.cargado_por IS NOT NULL THEN l.scraped_at END) con_ayuda
       FROM sources s LEFT JOIN listings l ON l.source_id = s.id
       GROUP BY s.id ORDER BY s.nombre COLLATE NOCASE`,
    )
    .all() as Fila[];
  return filas.map((fila) => {
    const mercado = mercadoPorId(fila.market_id) ?? PRINCIPAL;
    const portal = filas.find(({ id }) => id === idZonaprop(mercado)) ?? null;
    const { situacion, motivo } = situacionDe(fila, portal);
    return {
      id: fila.id,
      nombre: fila.nombre,
      partido: mercado.partido,
      web: fila.web,
      instagram: fila.instagram,
      instagramUrl: fila.instagram_url,
      telefono: fila.telefono,
      familia: fila.familia,
      modo: fila.modo,
      situacion,
      motivo,
      ultimaCorrida: situacion === "por_portal" ? portal && leidaEl(portal) : leidaEl(fila),
      observaciones: fila.observaciones,
      casas: fila.casas,
      avisos: fila.avisos,
      casasPlanilla: fila.cargadas_planilla,
    };
  });
}

function leidaEl(fila: Fila): string | null {
  return fila.ultima_corrida ?? fila.ultima_lectura ?? fila.con_ayuda;
}

function situacionDe(fila: Fila, portal: Fila | null): { situacion: Situacion; motivo: string } {
  if (fila.familia === "zonaprop" && !esZonaprop(fila.id)) {
    return {
      situacion: "por_portal",
      motivo: `Sus avisos se leen con la corrida de Zonaprop${portal && portal.estado !== "completa" ? ", que por ahora es parcial" : ""}`,
    };
  }
  if (fila.con_ayuda && !fila.adapter_id) {
    return { situacion: "con_ayuda", motivo: fila.nota ?? "Sus avisos se cargaron a mano. Para refrescarlos, reabrila en la cola" };
  }
  if (fila.nota && !fila.adapter_id) return { situacion: fila.web ? "en_cola" : "sin_catalogo", motivo: fila.nota };
  if (!fila.web) return { situacion: "sin_catalogo", motivo: "La planilla no trae web ni redes: falta buscar dónde publica" };
  if (!fila.adapter_id) {
    // El diagnóstico que falló guarda el error: "acceso rechazado (403)".
    const rechazada = /rechazado|bots|429|no responde|robots/i.test(fila.diagnostico ?? "");
    return {
      situacion: rechazada ? "sin_acceso" : "en_cola",
      motivo: fila.diagnostico ?? "Falta diagnosticar la web",
    };
  }
  if (!fila.ultima_corrida) {
    return fila.ultima_lectura
      ? { situacion: "parcial", motivo: "Solo se leyeron páginas guardadas a mano: falta una corrida entera" }
      : { situacion: "sin_leer", motivo: "Hay adaptador, pero todavía no se corrió" };
  }
  if (fila.estado === "completa") return { situacion: "al_dia", motivo: "La última corrida leyó todo el listado" };
  return {
    situacion: fila.estado === "sin_acceso" ? "sin_acceso" : "parcial",
    motivo: fila.ultimo_error ?? "La última corrida quedó incompleta",
  };
}

const EN_COLA = new Set<Situacion>(["en_cola", "sin_catalogo", "sin_acceso"]);

/**
 * Deja en la cola lo que el código no puede resolver, con el motivo. No llama a ninguna IA.
 * Lo que ya se resolvió a mano no se toca, salvo que ahora falle por otra cosa.
 */
export function actualizarCola(db: Database.Database): number {
  const ahora = new Date().toISOString();
  const pendientes = [...fuentesPendientes(db), ...casasPendientes(db)];
  const guardar = db.prepare(
    `INSERT INTO ai_queue (clave, source_id, property_id, url, motivo, prioridad, estado, created_at)
     VALUES (@clave, @fuente, @casa, @url, @motivo, @prioridad, 'pendiente', @ahora)
     ON CONFLICT(clave) DO UPDATE SET url = excluded.url, motivo = excluded.motivo, prioridad = excluded.prioridad
       , estado = 'pendiente', updated_at = CASE WHEN ai_queue.estado = 'pendiente' THEN updated_at ELSE excluded.created_at END
     WHERE ai_queue.estado = 'pendiente' OR ai_queue.estado IN ('aceptada', 'descartada') AND ai_queue.motivo IS NOT excluded.motivo`,
  );
  db.transaction(() => {
    for (const pendiente of pendientes) guardar.run({ ...pendiente, ahora });
    // Lo que el código ya pudo leer sale solo. Lo que alguien reabrió, no.
    db.prepare(
      "DELETE FROM ai_queue WHERE estado IN ('pendiente', 'en_curso') AND aceptado_por IS NULL AND clave NOT IN (SELECT value FROM json_each(?))",
    ).run(JSON.stringify(pendientes.map(({ clave }) => clave)));
  })();
  return pendientes.length;
}

type Entrada = { clave: string; fuente: string | null; casa: number | null; url: string | null; motivo: string; prioridad: number };

/** Prioridad 1: ya sabemos que tiene casas de las que seguimos. 2: tiene web o redes. 3: no se sabe dónde publica. */
function fuentesPendientes(db: Database.Database): Entrada[] {
  return leerDirectorio(db)
    .filter(({ situacion }) => EN_COLA.has(situacion))
    .map((fuente) => ({
      clave: `fuente:${fuente.id}`,
      fuente: fuente.id,
      casa: null,
      url: fuente.web ?? fuente.instagramUrl,
      motivo: fuente.motivo,
      prioridad: fuente.casas > 0 ? 1 : fuente.web || fuente.instagram ? 2 : 3,
    }));
}

/** Casas que pueden servir y no dicen dónde están: la dirección puede estar en el texto del aviso. */
function casasPendientes(db: Database.Database): Entrada[] {
  const filas = db
    .prepare(
      `SELECT p.id, l.source_id fuente, l.url_aviso url FROM properties p
       JOIN listings l ON l.property_id = p.id AND l.active = 1
       WHERE (p.direccion_publicada IS NULL OR p.direccion_publicada LIKE '%no informad%')
         AND p.resultado_criterios IN ('Cumple según el aviso', 'Falta verificar') AND p.descartada = 0
       GROUP BY p.id ORDER BY p.id`,
    )
    .all() as { id: number; fuente: string | null; url: string | null }[];
  return filas.map(({ id, fuente, url }) => ({
    clave: `casa:${id}:direccion`,
    fuente,
    casa: id,
    url,
    motivo: "No publica la dirección: buscarla en la descripción o en las fotos",
    prioridad: 2,
  }));
}

export function leerCola(db: Database.Database): PendienteIA[] {
  const filas = db
    .prepare(
      `SELECT q.id, q.source_id fuenteId, s.nombre fuente, q.property_id casaId, q.url, q.motivo, q.prioridad, q.estado,
              q.resultado_propuesto propuesta, q.aceptado_por quien, q.updated_at actualizada
       FROM ai_queue q LEFT JOIN sources s ON s.id = q.source_id
       ORDER BY CASE q.estado WHEN 'propuesta' THEN 0 WHEN 'en_curso' THEN 1 WHEN 'pendiente' THEN 2 ELSE 3 END, q.prioridad, s.nombre COLLATE NOCASE, q.property_id`,
    )
    .all() as (Omit<PendienteIA, "resultado"> & { propuesta: string | null })[];
  return filas.map(({ propuesta, ...fila }) => ({ ...fila, resultado: propuesta === null ? null : JSON.parse(propuesta) }));
}
