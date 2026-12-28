import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { leerActualizaciones } from "../db/actualizaciones.js";
import { openDatabase, ROOT_DIR } from "../db/client.js";
import { ColaInvalida, moverCola } from "../db/cola.js";
import { backupCriteria, recalculate, saveCriteria, sincronizarCriterios } from "../db/criteria.js";
import { actualizarCola, leerCola, leerDirectorio } from "../db/directorio.js";
import { decidirPar, DecisionInvalida, guardarDecisiones } from "../db/duplicados.js";
import { patchProperty, saveMarks } from "../db/marks.js";
import { saveSources } from "../db/sources.js";
import { tomarTurno } from "../db/turno.js";
import type { AccionCola } from "../domain/cola.js";
import { validarCriterios } from "../domain/criteria.js";
import { colaSchema, criteriosSchema, decisionSchema, propertyPatchSchema } from "../domain/schema.js";
import { leerDescripciones } from "../db/descripciones.js";
import { empezarSinPlanilla } from "../import/sin-planilla.js";
import { exportCatalog, loadCatalog, loadDetails, loadProperty } from "../export/catalog.js";

const PORT = Number(process.env.CASA_API_PORT ?? 8787);
const MAX_BODY = 1_000_000;
const MAX_DETALLES = 50;
/** La app compilada con `npm run build`. Con `npm run dev` la sirve Vite. */
const DIST = path.join(ROOT_DIR, "dist");
const db = openDatabase();
if (db.prepare("SELECT 1 FROM sources LIMIT 1").get() === undefined) empezarSinPlanilla(db);
try {
  if (sincronizarCriterios(db)) console.log("Se aplicaron los cambios de data/user/criterios.json");
} catch (error) {
  // Un error en el archivo no impide usar la app: siguen los criterios anteriores.
  console.error((error as Error).message);
}
exportCatalog(db);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
    if ((req.method === "GET" || req.method === "HEAD") && url.pathname in GRANDES) {
      return sendCacheable(req, res, url.pathname as keyof typeof GRANDES);
    }
    if (req.method === "GET" && url.pathname === "/api/properties") {
      const ids = (url.searchParams.get("ids") ?? "").split(",").map(Number);
      if (ids.length > MAX_DETALLES || !ids.every((id) => Number.isInteger(id) && id > 0)) throw new HttpError(400, "Los ids no son válidos");
      return send(res, 200, loadDetails(db, ids));
    }
    if (req.method === "GET" && url.pathname === "/api/updates") {
      return send(res, 200, leerActualizaciones(db));
    }
    const colaMatch = url.pathname.match(/^\/api\/queue\/(\d+)$/);
    if (req.method === "POST" && colaMatch) {
      const pedido = colaSchema.safeParse(await readJson(req));
      if (!pedido.success) throw new HttpError(400, "La acción no es válida");
      resolverCola(Number(colaMatch[1]), pedido.data.accion, pedido.data.resultado);
      return send(res, 200, { fuentes: leerDirectorio(db), cola: leerCola(db) });
    }
    const patchMatch = url.pathname.match(/^\/api\/properties\/(\d+)$/);
    if (req.method === "PATCH" && patchMatch) {
      const id = Number(patchMatch[1]);
      const patch = propertyPatchSchema.safeParse(await readJson(req));
      if (!patch.success) throw new HttpError(400, "El cambio tiene un formato inválido");
      if (!patchProperty(db, id, patch.data)) throw new HttpError(404, "No está esa propiedad");
      saveMarks(db);
      scheduleExport();
      return send(res, 200, loadProperty(db, id));
    }
    if (req.method === "GET" && url.pathname === "/api/directory") {
      return send(res, 200, { fuentes: leerDirectorio(db), cola: leerCola(db) });
    }
    if (req.method === "PUT" && url.pathname === "/api/duplicates") {
      const pedido = decisionSchema.safeParse(await readJson(req));
      if (!pedido.success) throw new HttpError(400, "La decisión tiene un formato inválido");
      try {
        decidirPar(db, pedido.data.a, pedido.data.b, pedido.data.decision);
      } catch (error) {
        throw error instanceof DecisionInvalida ? new HttpError(409, error.message) : error;
      }
      guardarDecisiones(db);
      scheduleExport();
      return sendCacheable(req, res, "/api/catalog");
    }
    if (req.method === "PUT" && url.pathname === "/api/criteria") {
      const criterios = criteriosSchema.safeParse(await readJson(req));
      if (!criterios.success) throw new HttpError(400, "Los criterios tienen un formato inválido");
      const [error] = Object.values(validarCriterios(criterios.data));
      if (error) throw new HttpError(400, error);
      // Todo o nada: no quedan criterios nuevos con resultados viejos.
      const summary = db.transaction(() => {
        saveCriteria(db, criterios.data);
        return recalculate(db);
      })();
      backupCriteria(db);
      actualizarCola(db);
      scheduleExport();
      return send(res, 200, summary);
    }
    if (req.method === "GET" && !url.pathname.startsWith("/api/") && sendApp(res, url.pathname)) return;
    throw new HttpError(404, "No encontrado");
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    send(res, error instanceof HttpError ? error.status : 500, {
      error: error instanceof Error ? error.message : "Error interno",
    });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`API de Comprar Casa en http://127.0.0.1:${PORT}`);
});

// El export completo pesa varios MB: se rehace cuando paran los cambios, no en cada uno.
let exportTimer: NodeJS.Timeout | undefined;
function scheduleExport(): void {
  clearTimeout(exportTimer);
  exportTimer = setTimeout(() => {
    try {
      exportCatalog(db);
    } catch (error) {
      console.error("No se pudo rehacer el export", error);
    }
  }, 2000);
}

/** Aceptar un resultado puede agregar casas: no puede coincidir con una actualización en curso. */
function resolverCola(id: number, accion: AccionCola, resultado: unknown): void {
  let soltar: (() => void) | undefined;
  try {
    soltar = tomarTurno("cola");
    moverCola(db, id, accion, resultado);
  } catch (error) {
    throw error instanceof ColaInvalida || !soltar ? new HttpError(409, (error as Error).message) : error;
  } finally {
    soltar?.();
  }
  if (accion === "aceptar") saveSources(db);
  scheduleExport();
}

/** Lo que pesa varios MB se arma una sola vez y se manda solo si el navegador no lo tiene. */
const GRANDES = {
  "/api/catalog": () => loadCatalog(db),
  "/api/descriptions": () => [...leerDescripciones(db)],
};
const armados = new Map<string, { version: string; cuerpo: Buffer; etag: string }>();

function sendCacheable(req: http.IncomingMessage, res: http.ServerResponse, ruta: keyof typeof GRANDES): void {
  // Cambia si escribe esta conexión o cualquier otro proceso, como una actualización.
  const version = `${db.pragma("data_version", { simple: true })}:${db.prepare("SELECT total_changes()").pluck().get()}`;
  let armado = armados.get(ruta);
  if (armado?.version !== version) {
    const cuerpo = Buffer.from(JSON.stringify(GRANDES[ruta]()));
    armado = { version, cuerpo, etag: `"${createHash("sha1").update(cuerpo).digest("base64url")}"` };
    armados.set(ruta, armado);
  }
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache", ETag: armado.etag };
  if (req.headers["if-none-match"] === armado.etag) {
    res.writeHead(304, headers).end();
    return;
  }
  res.writeHead(200, { ...headers, "Content-Length": armado.cuerpo.length });
  res.end(req.method === "HEAD" ? undefined : armado.cuerpo);
}

const TIPOS: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Sirve la app compilada. Una ruta que no es un archivo es una vista: va el index. */
function sendApp(res: http.ServerResponse, ruta: string): boolean {
  let archivo = path.join(DIST, path.normalize(decodeURIComponent(ruta)));
  if (!archivo.startsWith(DIST + path.sep) || !fs.statSync(archivo, { throwIfNoEntry: false })?.isFile()) {
    if (path.extname(ruta)) return false;
    archivo = path.join(DIST, "index.html");
    if (!fs.existsSync(archivo)) return false;
  }
  res.writeHead(200, {
    "Content-Type": TIPOS[path.extname(archivo)] ?? "application/octet-stream",
    // Los nombres de assets llevan un hash: si cambian, cambia la dirección.
    "Cache-Control": archivo.startsWith(path.join(DIST, "assets")) ? "public, max-age=31536000, immutable" : "no-cache",
  });
  res.end(fs.readFileSync(archivo));
  return true;
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "El cambio es demasiado largo");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "El cambio no es JSON válido");
  }
}
