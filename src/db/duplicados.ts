import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { ParDudoso } from "../domain/catalog.js";
import { agrupar, comparar, conTexto, cuadra, fichaDe, frases, medir, parecido, puntaje, type Comparable, type Ficha, type Par } from "../domain/duplicados.js";
import { esZonaprop } from "../domain/mercados.js";
import { DATA_DIR } from "./client.js";

/** Lo que el usuario decidió sobre cada par. Alcanza para rehacer los grupos desde cero. */
export const DUPLICADOS_JSON = path.join(DATA_DIR, "user", "duplicados.json");

export type Decision = "misma" | "distinta";
type Decidido = { a: number; b: number; decision: Decision; fecha: string };
type Casa = Comparable & {
  id: number;
  posibles: string | null;
  fuentes: string | null;
};
type Candidato = Par & { origen: "planilla" | "comparacion" | "usuario"; aFavor: string[]; enContra: string[] };

/**
 * Busca casas repetidas y arma los grupos. No fusiona filas: cada casa conserva su número,
 * sus notas y sus avisos, y el grupo se puede deshacer. Se puede repetir.
 */
export function agruparDuplicados(db: Database.Database): { grupos: number; dudosas: number } {
  const casas = new Map(leerCasas(db).map((casa) => [casa.id, casa]));
  const candidatos = new Map<string, Candidato>();
  for (const candidato of [...deLaPlanilla(casas), ...porComparacion(casas)]) {
    const clave = `${candidato.a}-${candidato.b}`;
    const previo = candidatos.get(clave);
    // La comparación sabe más que la planilla, pero se conserva de dónde salió.
    candidatos.set(clave, previo ? { ...candidato, origen: previo.origen } : candidato);
  }
  leerTextos(db, casas, candidatos);
  for (const { a, b, estado } of leerDecididos(db)) {
    const [una, otra] = [casas.get(a), casas.get(b)];
    if (!una || !otra) continue;
    const previo = candidatos.get(`${a}-${b}`);
    const { aFavor, enContra } = previo ?? medir(una, otra);
    candidatos.set(`${a}-${b}`, { a, b, estado, puntaje: previo?.puntaje ?? 0, origen: previo?.origen ?? "usuario", aFavor, enContra });
  }

  const { grupos, conflictos } = agrupar([...candidatos.values()]);
  for (const par of conflictos) {
    if (par.estado !== "automatica") continue;
    par.estado = "dudosa";
    par.enContra = [...par.enContra, "Se contradice con otra decisión tuya"];
  }
  db.transaction(() => {
    guardarPares(db, [...candidatos.values()]);
    db.exec("UPDATE properties SET duplicate_group_id = NULL WHERE duplicate_group_id IS NOT NULL");
    const asignar = db.prepare("UPDATE properties SET duplicate_group_id = ? WHERE id = ?");
    for (const grupo of grupos) {
      for (const id of grupo) asignar.run(`grupo-${grupo[0]}`, id);
    }
  })();
  return { grupos: grupos.length, dudosas: paresDudosos(db).length };
}

function leerCasas(db: Database.Database): Casa[] {
  return db
    .prepare(
      `SELECT p.id, p.direccion_publicada direccion, p.zona, p.partido, p.tipo, p.precio_referencia precio, p.ambientes,
              p.m2_cubiertos m2Cubiertos, p.m2_terreno m2Terreno, p.lat, p.lng,
              CAST(json_extract(p.extras_json, '$."Posibles coincidencias a revisar"') AS TEXT) posibles,
              (SELECT GROUP_CONCAT(DISTINCT source_id) FROM listings WHERE property_id = p.id AND active = 1) fuentes
       FROM properties p ORDER BY p.id`,
    )
    .all() as Casa[];
}

/** La planilla marcó coincidencias por calle y cuadra. Se descartan las que los datos desmienten. */
function deLaPlanilla(casas: Map<number, Casa>): Candidato[] {
  return [...casas.values()].flatMap((casa) =>
    (casa.posibles?.match(/\d+/g) ?? []).map(Number).flatMap((otro) => {
      const par = casas.get(otro);
      if (!par || otro === casa.id) return [];
      const { aFavor, enContra } = medir(casa, par);
      if (enContra.length >= 2 || aFavor.length === 0) return [];
      return [candidato(casa.id, otro, "dudosa", aFavor.length * 10 - enContra.length * 10, "planilla", aFavor, enContra)];
    }),
  );
}

function porComparacion(casas: Map<number, Casa>): Candidato[] {
  const cuadras = new Map<string, (Ficha & { id: number })[]>();
  for (const casa of casas.values()) {
    const ficha = fichaDe(casa);
    if (!ficha) continue;
    const clave = cuadra(ficha);
    const grupo = cuadras.get(clave);
    if (grupo) grupo.push({ ...ficha, id: casa.id });
    else cuadras.set(clave, [{ ...ficha, id: casa.id }]);
  }
  const candidatos: Candidato[] = [];
  for (const grupo of cuadras.values()) {
    for (let i = 0; i < grupo.length; i += 1) {
      for (let j = i + 1; j < grupo.length; j += 1) {
        const resultado = comparar(grupo[i], grupo[j]);
        if (!resultado) continue;
        const [uno, otro] = [grupo[i].id, grupo[j].id];
        // Una inmobiliaria no suele publicar dos veces la misma casa: pueden ser dos unidades.
        const repetida = compartenFuente(casas.get(uno)!, casas.get(otro)!);
        const enContra = repetida ? [...resultado.enContra, MISMA_INMOBILIARIA] : resultado.enContra;
        const estado = resultado.veredicto === "misma" && !repetida ? "automatica" : "dudosa";
        candidatos.push(candidato(uno, otro, estado, resultado.puntaje, "comparacion", resultado.aFavor, enContra));
      }
    }
  }
  return candidatos;
}

function candidato(
  uno: number, otro: number, estado: Par["estado"], puntaje: number,
  origen: Candidato["origen"], aFavor: string[], enContra: string[],
): Candidato {
  return { a: Math.min(uno, otro), b: Math.max(uno, otro), estado, puntaje, origen, aFavor, enContra };
}

/** Compara el texto de los avisos en los pares que quedaron en duda. */
function leerTextos(db: Database.Database, casas: Map<number, Casa>, candidatos: Map<string, Candidato>): void {
  const leer = db.prepare("SELECT descripcion FROM listings WHERE property_id = ? AND descripcion IS NOT NULL").pluck();
  const textos = new Map<number, Set<string>[]>();
  const de = (id: number) => {
    if (!textos.has(id)) textos.set(id, (leer.all(id) as string[]).map(frases));
    return textos.get(id)!;
  };
  for (const [clave, par] of candidatos) {
    if (par.estado !== "dudosa") continue;
    const [una, otra] = [casas.get(par.a)!, casas.get(par.b)!];
    const valores = de(par.a).flatMap((x) => de(par.b).map((y) => parecido(x, y))).filter((valor) => valor !== null);
    const enContra = par.enContra.filter((motivo) => motivo !== MISMA_INMOBILIARIA);
    const { veredicto, aFavor } = conTexto(una, otra, { ...par, enContra }, valores.length > 0 ? Math.max(...valores) : null, compartenFuente(una, otra));
    if (veredicto === "nada") candidatos.delete(clave);
    else Object.assign(par, { aFavor, puntaje: puntaje(aFavor), estado: veredicto === "misma" ? "automatica" : "dudosa" });
  }
}

const MISMA_INMOBILIARIA = "Las dos las publica la misma inmobiliaria";

function compartenFuente(a: Casa, b: Casa): boolean {
  const deB = new Set(b.fuentes?.split(",") ?? []);
  return a.fuentes?.split(",").some((fuente) => !esZonaprop(fuente) && deB.has(fuente)) ?? false;
}

function guardarPares(db: Database.Database, pares: Candidato[]): void {
  db.exec("DELETE FROM duplicate_pairs WHERE decidido_at IS NULL");
  const guardar = db.prepare(
    `INSERT INTO duplicate_pairs (a, b, origen, estado, puntaje, a_favor, en_contra)
     VALUES (@a, @b, @origen, @estado, @puntaje, @aFavor, @enContra)
     ON CONFLICT(a, b) DO UPDATE SET puntaje = excluded.puntaje, a_favor = excluded.a_favor, en_contra = excluded.en_contra`,
  );
  for (const par of pares) guardar.run({ ...par, aFavor: JSON.stringify(par.aFavor), enContra: JSON.stringify(par.enContra) });
}

function leerDecididos(db: Database.Database): { a: number; b: number; estado: "confirmada" | "rechazada"; decidido_at: string }[] {
  return db
    .prepare("SELECT a, b, estado, decidido_at FROM duplicate_pairs WHERE decidido_at IS NOT NULL ORDER BY a, b")
    .all() as ReturnType<typeof leerDecididos>;
}

export class DecisionInvalida extends Error {}

/** Guarda lo que dijo el usuario de un par. Con null vuelve a decidirlo la comparación. */
export function decidirPar(db: Database.Database, uno: number, otro: number, decision: Decision | null): void {
  const [a, b] = [Math.min(uno, otro), Math.max(uno, otro)];
  const existe = db.prepare("SELECT COUNT(*) FROM properties WHERE id IN (?, ?)").pluck().get(a, b) as number;
  if (a === b || existe !== 2) throw new DecisionInvalida("No están esas dos casas");
  db.transaction(() => {
    if (decision === null) {
      db.prepare("DELETE FROM duplicate_pairs WHERE a = ? AND b = ?").run(a, b);
    } else {
      anotar(db, { a, b, decision, fecha: new Date().toISOString() });
    }
    agruparDuplicados(db);
    const grupo = db.prepare("SELECT duplicate_group_id FROM properties WHERE id = ?").pluck();
    const juntas = grupo.get(a) !== null && grupo.get(a) === grupo.get(b);
    if (decision === "misma" && !juntas) {
      throw new DecisionInvalida("Se contradice con otra decisión: alguna casa de esos grupos está marcada como distinta");
    }
    if (decision === "distinta" && juntas) {
      throw new DecisionInvalida("Siguen unidas a través de otra casa del grupo. Separá primero esa");
    }
  })();
}

function anotar(db: Database.Database, { a, b, decision, fecha }: Decidido): void {
  db.prepare(
    `INSERT INTO duplicate_pairs (a, b, origen, estado, puntaje, a_favor, en_contra, decidido_at)
     VALUES (@a, @b, 'usuario', @estado, 0, '[]', '[]', @fecha)
     ON CONFLICT(a, b) DO UPDATE SET estado = excluded.estado, decidido_at = excluded.decidido_at`,
  ).run({ a, b, fecha, estado: decision === "misma" ? "confirmada" : "rechazada" });
}

export function guardarDecisiones(db: Database.Database, archivo = DUPLICADOS_JSON): void {
  const actuales: Decidido[] = leerDecididos(db).map(({ a, b, estado, decidido_at }) => ({
    a, b, decision: estado === "confirmada" ? "misma" : "distinta", fecha: decidido_at,
  }));
  // Las de casas que esta base todavía no volvió a leer se conservan.
  const existe = db.prepare("SELECT COUNT(*) FROM properties WHERE id IN (?, ?)").pluck();
  const pendientes = leerArchivo(archivo).filter(({ a, b }) => existe.get(a, b) !== 2);
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const temporal = `${archivo}.tmp`;
  fs.writeFileSync(temporal, `${JSON.stringify([...actuales, ...pendientes], null, 1)}\n`, "utf8");
  fs.renameSync(temporal, archivo);
}

/** Recupera las decisiones al rehacer la base. No pisa las que ya están. */
export function restaurarDecisiones(db: Database.Database, archivo = DUPLICADOS_JSON): void {
  const existe = db.prepare("SELECT COUNT(*) FROM properties WHERE id IN (?, ?)").pluck();
  const decidido = db.prepare("SELECT 1 FROM duplicate_pairs WHERE a = ? AND b = ? AND decidido_at IS NOT NULL");
  for (const fila of leerArchivo(archivo)) {
    if (existe.get(fila.a, fila.b) === 2 && !decidido.get(fila.a, fila.b)) anotar(db, fila);
  }
}

function leerArchivo(archivo: string): Decidido[] {
  return fs.existsSync(archivo) ? (JSON.parse(fs.readFileSync(archivo, "utf8")) as Decidido[]) : [];
}

export function paresResueltos(db: Database.Database): { a: number; b: number; decision: Decision }[] {
  return leerDecididos(db).map(({ a, b, estado }) => ({ a, b, decision: estado === "confirmada" ? "misma" : "distinta" }));
}

/** Los pares que esperan una decisión, primero los más parecidos. */
export function paresDudosos(db: Database.Database): ParDudoso[] {
  const filas = db
    .prepare(
      `SELECT d.a, d.b, d.puntaje, d.a_favor, d.en_contra FROM duplicate_pairs d
       JOIN properties pa ON pa.id = d.a JOIN properties pb ON pb.id = d.b
       WHERE d.estado = 'dudosa' AND (pa.duplicate_group_id IS NULL OR pa.duplicate_group_id IS NOT pb.duplicate_group_id)
       ORDER BY d.puntaje DESC, d.a, d.b`,
    )
    .all() as { a: number; b: number; puntaje: number; a_favor: string; en_contra: string }[];
  return filas.map(({ a, b, puntaje, a_favor, en_contra }) => ({
    a, b, puntaje, aFavor: JSON.parse(a_favor) as string[], enContra: JSON.parse(en_contra) as string[],
  }));
}
