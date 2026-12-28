/** Motor de criterios. Es código puro: lo usan la API, los comandos y la vista previa. */

export type Criterios = {
  precioMaximo: number;
  libresPatioConfirmado: number;
  libresSinPatio: number;
  libresAmpliacion: number;
  /** Proporción del precio: 0,085 es 8,5%. */
  gastosCompraPct: number;
};

/** Clave de cada criterio en la tabla `criteria`. */
export const CRITERIO_KEY: Record<keyof Criterios, string> = {
  precioMaximo: "precio_maximo_usd",
  libresPatioConfirmado: "metros_libres_patio_confirmado",
  libresSinPatio: "metros_libres_sin_patio",
  libresAmpliacion: "metros_libres_ampliacion",
  gastosCompraPct: "gastos_compra_pct",
};
export const CRITERIO_CAMPOS = Object.keys(CRITERIO_KEY) as (keyof Criterios)[];

export const RESULTADOS = [
  "Cumple según el aviso",
  "Falta verificar",
  "Sin precio",
  "Fuera de presupuesto",
  "No cumple",
] as const;
export type Resultado = (typeof RESULTADOS)[number];

/** Lo que se sabe de la casa. Nada de esto cambia al mover un criterio. */
export type DatosEvaluables = {
  precio: number | null;
  m2Libres: number | null;
  independiente: string | null;
  habitable: string | null;
  /** Valor leído en el aviso. Si es null, se decide por los metros libres. */
  patioSegunAviso: string | null;
  ampliableSegunAviso: string | null;
};

export type Evaluacion = {
  entraEnPresupuesto: "Sí" | "No" | "Sin precio";
  patio: string;
  ampliable: string;
  requisitosConfirmados: number;
  resultado: Resultado;
};

export function evaluar(datos: DatosEvaluables, criterios: Criterios): Evaluacion {
  const patio = datos.patioSegunAviso ?? patioPorMetros(datos.m2Libres, criterios);
  const ampliable = datos.ampliableSegunAviso ?? ampliablePorMetros(datos.m2Libres, criterios);
  const requisitos = [datos.independiente, datos.habitable, patio, ampliable];
  const requisitosConfirmados = requisitos.filter((valor) => valor === "Sí").length;

  let resultado: Resultado;
  // Mismo orden que la planilla: un "No" pesa más que el precio, porque bajar
  // el precio no convierte un PH en una casa independiente.
  if (requisitos.includes("No")) resultado = "No cumple";
  else if (datos.precio === null) resultado = "Sin precio";
  else if (datos.precio > criterios.precioMaximo) resultado = "Fuera de presupuesto";
  else if (requisitosConfirmados === 4) resultado = "Cumple según el aviso";
  else resultado = "Falta verificar";

  return {
    entraEnPresupuesto:
      datos.precio === null ? "Sin precio" : datos.precio <= criterios.precioMaximo ? "Sí" : "No",
    patio,
    ampliable,
    requisitosConfirmados,
    resultado,
  };
}

function patioPorMetros(libres: number | null, criterios: Criterios): string {
  if (libres === null) return "A verificar";
  if (libres >= criterios.libresPatioConfirmado) return "Sí";
  return libres < criterios.libresSinPatio ? "No" : "A verificar";
}

/** Nunca da "No": con poco terreno todavía se puede ampliar hacia arriba. */
function ampliablePorMetros(libres: number | null, criterios: Criterios): string {
  return libres !== null && libres >= criterios.libresAmpliacion ? "Sí" : "A verificar";
}

export function costoConGastos(precio: number | null, criterios: Criterios): number | null {
  return precio === null ? null : Math.round(precio * (1 + criterios.gastosCompraPct));
}

export type ErroresCriterios = Partial<Record<keyof Criterios, string>>;

export function validarCriterios(criterios: Criterios): ErroresCriterios {
  const errores: ErroresCriterios = {};
  const rango = (campo: keyof Criterios, min: number, max: number, mensaje: string) => {
    const valor = criterios[campo];
    if (!Number.isFinite(valor) || valor < min || valor > max) errores[campo] = mensaje;
  };
  rango("precioMaximo", 1, 100_000_000, "Poné un precio mayor que cero");
  rango("libresPatioConfirmado", 0, 10_000, "Poné metros entre 0 y 10.000");
  rango("libresSinPatio", 0, 10_000, "Poné metros entre 0 y 10.000");
  rango("libresAmpliacion", 0, 10_000, "Poné metros entre 0 y 10.000");
  rango("gastosCompraPct", 0, 0.5, "Poné un porcentaje entre 0 y 50");
  if (
    !errores.libresSinPatio &&
    !errores.libresPatioConfirmado &&
    criterios.libresSinPatio > criterios.libresPatioConfirmado
  ) {
    errores.libresSinPatio = "No puede superar los metros que confirman el patio";
  }
  return errores;
}

export function contarResultados(resultados: Iterable<string | null>): Record<Resultado, number> {
  const conteo = Object.fromEntries(RESULTADOS.map((nombre) => [nombre, 0])) as Record<
    Resultado,
    number
  >;
  for (const resultado of resultados) {
    if (resultado !== null && resultado in conteo) conteo[resultado as Resultado] += 1;
  }
  return conteo;
}

// Textos fijos de la planilla que el motor ya calcula con los criterios vigentes.
const MOTIVO_DEL_MOTOR =
  /^(no es una casa independiente|es ph o comparte el terreno|necesita refacci[oó]n o no es habitable|sin patio suficiente|supera usd.*)$/i;
const DATO_DEL_MOTOR = /^(lote propio|habitabilidad|patio|ampliaci[oó]n|precio)$/i;

/** Motivos de la planilla que el motor no mira, como la zona preferida o una casa vendida. */
export function otrosMotivos(motivos: string | null): string[] {
  return separar(motivos, ";").filter((motivo) => !MOTIVO_DEL_MOTOR.test(motivo));
}

export function otrosDatosAVerificar(datos: string | null): string[] {
  return separar(datos, ",").filter((dato) => !DATO_DEL_MOTOR.test(dato));
}

function separar(texto: string | null, separador: string): string[] {
  return (texto ?? "").split(separador).map((parte) => parte.trim()).filter(Boolean);
}

/** Candidata: ningún incumplimiento detectado, ni del motor ni de los otros motivos. */
export function esCandidata(resultado: Resultado, motivos: string[]): boolean {
  return resultado !== "No cumple" && resultado !== "Fuera de presupuesto" && motivos.length === 0;
}
