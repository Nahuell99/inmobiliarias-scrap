import fs from "node:fs";
import path from "node:path";
import { openDatabase, ROOT_DIR } from "../src/db/client.js";
import { compareWithPlanilla, loadCriteria } from "../src/db/criteria.js";
import { evaluar, otrosMotivos, RESULTADOS, type DatosEvaluables } from "../src/domain/criteria.js";

const REPORT = path.join(ROOT_DIR, "docs", "fase-3-diferencias.md");

type Row = {
  planilla_json: string;
  id: number;
  direccion_publicada: string | null;
  estado_aviso: string | null;
  alquilada_reservada: string | null;
  motivos_no_cumple: string | null;
  extras_json: string;
};

const db = openDatabase();
try {
  const diferencias = compareWithPlanilla(db);
  const { planilla } = loadCriteria(db);
  // Con los datos de la planilla, no con los que haya actualizado un scrape.
  const casas = db.prepare("SELECT * FROM properties WHERE origen = 'planilla' ORDER BY id").all() as Row[];
  const rows = casas.map((row) => {
    const { datos } = JSON.parse(row.planilla_json) as { datos: DatosEvaluables };
    return { row, datos, evaluacion: evaluar(datos, planilla) };
  });
  type Item = (typeof rows)[number];

  const conteo = RESULTADOS.map(
    (nombre) => `| ${nombre} | ${rows.filter((r) => r.evaluacion.resultado === nombre).length} |`,
  );
  const incumplen = rows.filter((r) => r.evaluacion.resultado === "No cumple");
  const caras = incumplen.filter((r) => r.evaluacion.entraEnPresupuesto === "No").length;
  const sinPrecio = incumplen.filter((r) => r.datos.precio === null).length;
  const enCarrera = ({ evaluacion }: Item) =>
    evaluacion.resultado === "Cumple según el aviso" || evaluacion.resultado === "Falta verificar";
  const casos = (titulo: string, explicacion: string, test: (item: Item) => boolean) => {
    const found = rows.filter(test);
    const fichas = found.map(({ row }) => `${row.id} (${row.direccion_publicada})`).join(", ");
    return `### ${titulo}: ${found.length}\n\n${explicacion}\n\nFichas: ${fichas || "ninguna"}.\n`;
  };

  const report = `# Fase 3: motor de criterios frente a la planilla

Este archivo lo genera \`npm run criteria:report\`. Usa siempre los criterios de la planilla, aunque en la app hayas elegido otros.

## Resultado

Se compararon ${rows.length} casas en cinco valores: resultado, requisitos confirmados, presupuesto, patio y ampliación.

**Diferencias: ${diferencias.length}.**

${diferencias
  .slice(0, 200)
  .map((d) => `- Ficha ${d.id}, ${d.campo}: la planilla da ${d.planilla} y el motor ${d.motor}`)
  .join("\n")}

| Resultado | Casas |
|---|---|
${conteo.join("\n")}

## Reglas, según las fórmulas de la planilla

1. Si independiente, habitable, patio o ampliable es "No": **No cumple**.
2. Si no hay precio: **Sin precio**.
3. Si el precio supera el tope: **Fuera de presupuesto**.
4. Si los cuatro requisitos son "Sí": **Cumple según el aviso**.
5. En cualquier otro caso: **Falta verificar**.

- **Independiente y habitable** son lecturas del aviso. No cambian con los criterios.
- **Patio** es "Sí" si el aviso lo nombra. Si no, desde ${planilla.libresPatioConfirmado} m² libres es "Sí", con menos de ${planilla.libresSinPatio} es "No" y en el medio queda "A verificar".
- **Ampliable** es "Sí" si el aviso lo dice o si hay ${planilla.libresAmpliacion} m² libres o más. Si no, queda "A verificar". Nunca es "No".

## Diferencia con el orden del plan

La sección 10 del plan proponía mirar primero el precio y después los requisitos, y decía estar alineada con la planilla. La planilla hace lo contrario. Con el orden del plan, ${caras + sinPrecio} casas cambiarían de resultado: ${caras} de "No cumple" a "Fuera de presupuesto" y ${sinPrecio} de "No cumple" a "Sin precio".

El motor sigue a la planilla. Un PH de USD 200.000 aparece como "No cumple", no como "Fuera de presupuesto": aunque subas el tope, sigue sin servir.

## Datos de la planilla para revisar

El motor los reproduce tal como están. No se corrigieron, porque dependen de leer el aviso.

${casos(
  "Vendidas que siguen en carrera",
  'La planilla las anota como vendidas, pero esa columna no entra en el resultado. La app las marca en la lista y en la ficha.',
  (item) => enCarrera(item) && otrosMotivos(item.row.motivos_no_cumple).includes("Vendido"),
)}
${casos(
  "Alquiladas o reservadas que siguen en carrera",
  "Tampoco influye en el resultado. La app también las marca.",
  (item) => enCarrera(item) && item.row.alquilada_reservada !== null,
)}
${casos(
  'Estado "Regular" con habitable en "Sí"',
  'La regla escrita dice que un estado regular es "No".',
  ({ row, datos }) => /^regular$/i.test(row.estado_aviso ?? "") && datos.habitable === "Sí",
)}
${casos(
  'Muy buen estado con habitable en "No"',
  "El campo de estado y el texto del aviso se contradicen.",
  ({ row, datos }) =>
    /muy bueno|impecable|excelente/i.test(row.estado_aviso ?? "") && datos.habitable === "No",
)}
${casos(
  '"Cumple" con menos de 15 m² libres',
  "El aviso nombra un patio y dice que se puede ampliar, pero las medidas casi no dejan terreno. Puede tener dos plantas.",
  ({ evaluacion, datos }) =>
    evaluacion.resultado === "Cumple según el aviso" && datos.m2Libres !== null && datos.m2Libres < 15,
)}
${casos(
  "Ampliables según la descripción, sin confirmar en la columna",
  'Una columna de la planilla dice "Sí, según aviso o una planta" y la que se usa para el resultado dice "A verificar".',
  ({ row, evaluacion }) =>
    evaluacion.ampliable !== "Sí" &&
    String(
      (JSON.parse(row.extras_json) as Record<string, unknown>)[
        "Posibilidad de ampliar según descripción"
      ] ?? "",
    ).startsWith("Sí"),
)}`;

  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, `${report.replace(/\n{3,}/g, "\n\n").trimEnd()}\n`, "utf8");
  console.log(`Casas comparadas: ${rows.length}. Diferencias con la planilla: ${diferencias.length}`);
  console.log(REPORT);
  if (diferencias.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  db.close();
}
