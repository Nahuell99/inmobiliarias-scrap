import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./client.js";

const ARCHIVO = path.join(DATA_DIR, "en-uso.lock");

/**
 * Un solo proceso a la vez agrega casas. Dos corridas juntas numerarían casas
 * distintas con el mismo id y ninguna vería las que encontró la otra.
 */
export function tomarTurno(tarea: string, archivo = ARCHIVO): () => void {
  try {
    fs.writeFileSync(archivo, JSON.stringify({ pid: process.pid, tarea }), { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const otro = leer(archivo);
    if (otro && sigueVivo(otro.pid)) {
      throw new Error(`Ya hay un proceso usando la base: ${otro.tarea} (pid ${otro.pid}). Esperá a que termine. Si no existe más, borrá ${archivo}`);
    }
    // Quedó de un proceso que se cerró de golpe.
    fs.rmSync(archivo, { force: true });
    return tomarTurno(tarea, archivo);
  }
  const soltar = () => {
    process.off("exit", soltar);
    if (leer(archivo)?.pid === process.pid) fs.rmSync(archivo, { force: true });
  };
  process.once("exit", soltar);
  return soltar;
}

/** La tarea que tiene el turno ahora. Null si nadie está escribiendo. */
export function quienEscribe(archivo = ARCHIVO): string | null {
  const otro = leer(archivo);
  return otro && sigueVivo(otro.pid) ? otro.tarea : null;
}

function leer(archivo: string): { pid: number; tarea: string } | null {
  try {
    return JSON.parse(fs.readFileSync(archivo, "utf8"));
  } catch {
    return null;
  }
}

function sigueVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
