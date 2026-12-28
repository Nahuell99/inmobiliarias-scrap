import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../src/db/client.js";

/**
 * Sube a GitHub lo que se puede ver, y nada más. `main` queda en la máquina, con la planilla, las marcas
 * y su historial. La rama `publico` tiene el último commit sin esos archivos, y es la que se sube.
 */
const RAMA = "publico";
const esPublico = (archivo: string) =>
  archivo === "data/fuentes.json" || !/^(data|docs|\.cursor|\.claude)\//.test(archivo);
const DELATA = /docs\.google\.com\/spreadsheets|[a-z]:[\\/]+users[\\/]/i;
const IGNORAR = "\n# Datos de cada uno: no se publican\ndata/*\n!data/fuentes.json\n";

const indice = path.join(ROOT_DIR, ".git", "indice-publico");
const git = (args: string[], input?: string) =>
  execFileSync("git", args, { cwd: ROOT_DIR, encoding: "utf8", input, env: { ...process.env, GIT_INDEX_FILE: indice }, maxBuffer: 1 << 28 }).trim();
const existe = (ref: string) => {
  try {
    return git(["rev-parse", "--verify", "--quiet", ref]);
  } catch {
    return null;
  }
};

try {
  git(["read-tree", "HEAD"]);
  const todos = git(["ls-files", "-z"]).split("\0").filter(Boolean);
  git(["update-index", "--force-remove", "-z", "--stdin"], todos.filter((archivo) => !esPublico(archivo)).join("\0"));
  const ignorados = git(["hash-object", "-w", "--stdin"], `${git(["show", "HEAD:.gitignore"])}\n${IGNORAR}`);
  git(["update-index", "--cacheinfo", `100644,${ignorados},.gitignore`]);

  const publicos = git(["ls-files", "-z"]).split("\0").filter(Boolean);
  const delatores = publicos.filter((archivo) => archivo !== "scripts/publicar.ts" && DELATA.test(git(["show", `:${archivo}`])));
  if (delatores.length > 0) throw new Error(`No se publicó nada. Hay datos personales en: ${delatores.join(", ")}`);

  const arbol = git(["write-tree"]);
  const anterior = existe(`refs/heads/${RAMA}`);
  if (anterior && git(["rev-parse", `${anterior}^{tree}`]) === arbol) console.log("No cambió nada de lo público");
  else {
    const commit = git(["commit-tree", arbol, ...(anterior ? ["-p", anterior] : [])], git(["log", "-1", "--format=%B"]));
    git(["update-ref", `refs/heads/${RAMA}`, commit]);
    console.log(`Versión pública lista: ${publicos.length} archivos (${commit.slice(0, 7)})`);
  }
  if (process.argv.includes("--sin-subir")) console.log("No se subió. Para verla: git show --stat publico");
  else {
    execFileSync("git", ["push", "origin", `${RAMA}:main`], { cwd: ROOT_DIR, stdio: "inherit" });
    console.log("Subido a GitHub");
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  fs.rmSync(indice, { force: true });
}
