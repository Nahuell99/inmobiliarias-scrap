import fs from "node:fs";
import path from "node:path";
import { openDatabase, ROOT_DIR } from "../src/db/client.js";
import { leerDirectorio } from "../src/db/directorio.js";
import { FAMILIAS, SITUACIONES, type Situacion } from "../src/domain/directorio.js";

/** Escribe INMOBILIARIAS.md: qué inmobiliarias están mapeadas, con qué sistema y cómo quedó cada una. */
const db = openDatabase();
const fuentes = leerDirectorio(db);
db.close();

const celda = (texto: string) => texto.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
const tabla = (titulos: string[], filas: string[][]) =>
  [titulos, titulos.map(() => "---"), ...filas].map((fila) => `| ${fila.map(celda).join(" | ")} |`).join("\n");
const cuantas = (situacion: Situacion) => fuentes.filter((fuente) => fuente.situacion === situacion).length;
const situaciones = (Object.keys(SITUACIONES) as Situacion[]).filter((situacion) => cuantas(situacion) > 0);
const familias = [...new Set(fuentes.map(({ familia }) => familia))]
  .map((familia) => ({ familia, suyas: fuentes.filter((fuente) => fuente.familia === familia) }))
  .sort((a, b) => b.suyas.length - a.suyas.length);

const bloques = situaciones.map((situacion) => {
  const suyas = fuentes.filter((fuente) => fuente.situacion === situacion);
  const conMotivo = situacion !== "al_dia";
  return `## ${SITUACIONES[situacion]} (${suyas.length})\n\n${tabla(
    ["Inmobiliaria", "Partido", "Sistema", ...(conMotivo ? ["Motivo"] : [])],
    suyas.map(({ nombre, web, partido, familia, motivo }) => [
      web ? `[${nombre}](${web})` : nombre, partido, FAMILIAS[familia] ?? familia, ...(conMotivo ? [motivo] : []),
    ]),
  )}`;
});

fs.writeFileSync(
  path.join(ROOT_DIR, "INMOBILIARIAS.md"),
  `# Inmobiliarias mapeadas

${fuentes.length} fuentes al ${new Date().toLocaleDateString("es-AR")}. Lo genera \`npm run directorio\`: no lo edites a mano. Para sumar una, mirá [Sumar una inmobiliaria](README.md#sumar-una-inmobiliaria).

${tabla(["Situación", "Fuentes"], situaciones.map((situacion) => [SITUACIONES[situacion], String(cuantas(situacion))]))}

${tabla(["Sistema", "Fuentes", "Al día"], familias.map(({ familia, suyas }) => [
    FAMILIAS[familia] ?? familia, String(suyas.length), String(suyas.filter(({ situacion }) => situacion === "al_dia").length),
  ]))}

${bloques.join("\n\n")}
`,
  "utf8",
);
console.log(`INMOBILIARIAS.md: ${fuentes.length} fuentes, ${cuantas("al_dia")} al día`);
