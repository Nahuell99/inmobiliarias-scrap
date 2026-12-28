/** Reglas de robots.txt para `*`. Gana la regla más larga y, si empatan, la que permite. */
export type Robots = { permite: (url: string) => boolean; esperaMs: number };

export const SIN_REGLAS: Robots = { permite: () => true, esperaMs: 0 };

export function leerRobots(texto: string, agente: string): Robots {
  const grupos: { agentes: string[]; reglas: { permite: boolean; patron: string }[]; espera: number }[] = [];
  let actual: (typeof grupos)[number] | null = null;
  let leyendoAgentes = false;
  for (const linea of texto.split(/\r?\n/)) {
    const match = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/i.exec(linea);
    if (!match) continue;
    const [campo, valor] = [match[1].toLowerCase(), match[2]];
    if (campo === "user-agent") {
      if (!leyendoAgentes || !actual) grupos.push((actual = { agentes: [], reglas: [], espera: 0 }));
      actual.agentes.push(valor.toLowerCase());
      leyendoAgentes = true;
      continue;
    }
    if (campo === "sitemap") continue;
    leyendoAgentes = false;
    if (!actual) continue;
    if ((campo === "allow" || campo === "disallow") && valor) {
      actual.reglas.push({ permite: campo === "allow", patron: valor });
    }
    if (campo === "crawl-delay") actual.espera = Number(valor) * 1000 || 0;
  }

  const propio = agente.toLowerCase();
  const propios = grupos.filter((g) => g.agentes.some((a) => a !== "*" && propio.includes(a)));
  const elegidos = propios.length > 0 ? propios : grupos.filter((g) => g.agentes.includes("*"));
  const reglas = elegidos
    .flatMap((g) => g.reglas)
    .map((regla) => ({ ...regla, largo: regla.patron.length, regex: aRegex(regla.patron) }));
  return {
    esperaMs: Math.max(0, ...elegidos.map((g) => g.espera)),
    permite: (url) => {
      const { pathname, search } = new URL(url);
      const ruta = pathname + search;
      const mejor = reglas
        .filter((regla) => regla.regex.test(ruta))
        .sort((a, b) => b.largo - a.largo || Number(b.permite) - Number(a.permite))[0];
      return mejor?.permite ?? true;
    },
  };
}

function aRegex(patron: string): RegExp {
  const fin = patron.endsWith("$");
  const cuerpo = (fin ? patron.slice(0, -1) : patron)
    .split("*")
    .map((parte) => parte.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${cuerpo}${fin ? "$" : ""}`);
}
