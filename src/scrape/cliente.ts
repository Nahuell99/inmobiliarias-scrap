import { gunzipSync } from "node:zlib";
import type { Raw } from "./raw.js";
import { leerRobots, SIN_REGLAS, type Robots } from "./robots.js";

/** Se presenta como lo que es: ni navegador ni buscador. */
export const AGENTE = "Mozilla/5.0 (compatible; catalogo-personal/0.1)";
const ESPERA_MAXIMA_MS = 30_000;
const REINTENTOS = 3;

/** La web cortó el acceso. No se reintenta ni se busca la vuelta: se frena la fuente. */
export class Bloqueo extends Error {}
/** El sitio no contesta. No es un rechazo: se puede probar de nuevo más tarde. */
export class SinRespuesta extends Error {}
/** Se llegó al tope de pedidos de la corrida. Se sigue en la próxima. */
export class Limite extends Error {}
/** Corte pedido por el usuario. */
export class Interrumpido extends Error {}
export class NoPermitido extends Error {}
export class RespuestaInvalida extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`${url} respondió ${status}`);
  }
}

export type Pagina = { url: string; cuerpo: string; ref: string; deRaw: boolean };

type Opciones = {
  raw: Raw;
  pausaMs: number;
  maxPedidos?: number;
  /** Trabaja solo con lo ya bajado. */
  soloRaw?: boolean;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  dormir?: (ms: number) => Promise<void>;
};

const dormirDeVerdad = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Un pedido por vez, con pausa, robots.txt, reintentos y corte ante un bloqueo. */
export class Cliente {
  pedidos = 0;
  private ultimo = 0;
  private readonly robots = new Map<string, Robots>();

  constructor(private readonly opciones: Opciones) {}

  async get(url: string): Promise<Pagina> {
    const guardada = this.opciones.raw.leer(url);
    if (guardada) return { url, cuerpo: guardada.cuerpo, ref: guardada.ref, deRaw: true };
    if (this.opciones.soloRaw) throw new Limite(`No está guardada: ${url}`);

    const robots = await this.robotsDe(new URL(url).origin);
    if (!robots.permite(url)) throw new NoPermitido(`robots.txt no permite ${url}`);
    const { status, cuerpo } = await this.pedir(url, robots.esperaMs);
    const ref = this.opciones.raw.guardar(url, status, cuerpo);
    if (status !== 200) throw new RespuestaInvalida(status, url);
    return { url, cuerpo, ref, deRaw: false };
  }

  private async robotsDe(origen: string): Promise<Robots> {
    const conocidas = this.robots.get(origen);
    if (conocidas) return conocidas;
    const { status, cuerpo } = await this.pedir(`${origen}/robots.txt`, 0);
    const robots = status === 200 ? leerRobots(cuerpo, AGENTE) : SIN_REGLAS;
    this.robots.set(origen, robots);
    return robots;
  }

  private async pedir(url: string, esperaMs: number): Promise<{ status: number; cuerpo: string }> {
    const { signal, maxPedidos = Infinity } = this.opciones;
    const pedir = this.opciones.fetch ?? fetch;
    const dormir = this.opciones.dormir ?? dormirDeVerdad;
    let ultimoError = "";
    for (let intento = 0; intento < REINTENTOS; intento += 1) {
      if (this.pedidos >= maxPedidos) throw new Limite(`Se llegó al tope de ${maxPedidos} pedidos`);
      const pausa = Math.max(this.opciones.pausaMs, esperaMs) * (0.8 + Math.random() * 0.4);
      const falta = this.ultimo + pausa * 3 ** intento - Date.now();
      if (this.ultimo > 0 && falta > 0) await dormir(falta);
      if (signal?.aborted) throw new Interrumpido("Corrida interrumpida");
      this.pedidos += 1;
      try {
        const limite = AbortSignal.timeout(ESPERA_MAXIMA_MS);
        const respuesta = await pedir(url, {
          headers: { "User-Agent": AGENTE, "Accept-Language": "es-AR,es;q=0.9" },
          signal: signal ? AbortSignal.any([signal, limite]) : limite,
        });
        const cuerpo = leerCuerpo(Buffer.from(await respuesta.arrayBuffer()));
        const bloqueo = motivoDeBloqueo(respuesta.status, respuesta.headers, cuerpo);
        if (bloqueo) throw new Bloqueo(`${new URL(url).host}: ${bloqueo}`);
        if (mandadaALaPortada(url, respuesta.url)) return { status: 404, cuerpo };
        if (respuesta.status < 500) return { status: respuesta.status, cuerpo };
        ultimoError = `respondió ${respuesta.status}`;
      } catch (error) {
        if (error instanceof Bloqueo) throw error;
        if (signal?.aborted) throw new Interrumpido("Corrida interrumpida");
        ultimoError = error instanceof Error ? error.message : String(error);
      } finally {
        this.ultimo = Date.now();
      }
    }
    throw new SinRespuesta(`${new URL(url).host} no responde: ${ultimoError}`);
  }
}

/** Algunos mapas del sitio se sirven como archivo .gz y no como respuesta comprimida. */
function leerCuerpo(bytes: Buffer): string {
  return (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8");
}

/** Muchas webs responden a un aviso dado de baja con la portada en vez de un 404. */
function mandadaALaPortada(pedida: string, final: string): boolean {
  return final !== "" && new URL(final).pathname === "/" && new URL(pedida).pathname !== "/";
}

export function motivoDeBloqueo(status: number, headers: Headers, cuerpo: string): string | null {
  if (headers.get("cf-mitigated")) return "pide una verificación contra bots";
  if (status === 401 || status === 403) return `acceso rechazado (${status})`;
  if (status === 429) return "demasiadas consultas (429)";
  const titulo = /<title>([^<]*)/i.exec(cuerpo.slice(0, 5000))?.[1] ?? "";
  if (/just a moment|attention required|access denied|un momento|captcha/i.test(titulo)) {
    return `pide una verificación contra bots ("${titulo.trim()}")`;
  }
  return null;
}
