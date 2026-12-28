import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { DATA_DIR } from "../db/client.js";

export const RAW_DIR = path.join(DATA_DIR, "raw");

type Entrada = { url: string; status: number; archivo: string; at: string };

/** Evidencia de una corrida: cada respuesta comprimida y un índice de qué URL es cada una. */
export class Raw {
  private readonly indice = new Map<string, Entrada>();

  constructor(
    readonly dir: string,
    private readonly raiz = RAW_DIR,
  ) {}

  /** Suma lo que bajó una corrida anterior, para no volver a pedirlo. */
  reusar(dir: string): number {
    const manifest = path.join(this.raiz, dir, "manifest.jsonl");
    if (!fs.existsSync(manifest)) return 0;
    for (const linea of fs.readFileSync(manifest, "utf8").split("\n")) {
      if (!linea) continue;
      let entrada: Entrada;
      try {
        entrada = JSON.parse(linea) as Entrada;
      } catch {
        continue; // Línea a medio escribir de una corrida interrumpida.
      }
      if (entrada.status === 200) this.indice.set(entrada.url, entrada);
    }
    return this.indice.size;
  }

  leer(url: string): { cuerpo: string; ref: string } | null {
    const entrada = this.indice.get(url);
    if (!entrada) return null;
    const archivo = path.join(this.raiz, entrada.archivo);
    if (!fs.existsSync(archivo)) return null;
    return { cuerpo: gunzipSync(fs.readFileSync(archivo)).toString("utf8"), ref: entrada.archivo };
  }

  guardar(url: string, status: number, cuerpo: string): string {
    const nombre = `${createHash("sha1").update(url).digest("hex").slice(0, 16)}.gz`;
    const archivo = path.posix.join(this.dir, nombre);
    fs.mkdirSync(path.join(this.raiz, this.dir), { recursive: true });
    fs.writeFileSync(path.join(this.raiz, archivo), gzipSync(cuerpo));
    const entrada: Entrada = { url, status, archivo, at: new Date().toISOString() };
    fs.appendFileSync(
      path.join(this.raiz, this.dir, "manifest.jsonl"),
      `${JSON.stringify(entrada)}\n`,
    );
    if (status === 200) this.indice.set(url, entrada);
    return archivo;
  }
}
