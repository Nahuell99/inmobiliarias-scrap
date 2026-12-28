/** Motor de criterios. Es código puro: lo usan la API, los comandos y la vista previa. */

import { claveDeRasgo, type Rasgo } from "./rasgos.js";

export type Criterios = {
  /** Null: sin tope. */
  precioMaximo: number | null;
  libresPatioConfirmado: number;
  libresSinPatio: number;
  libresAmpliacion: number;
  /** Proporción del precio: 0,085 es 8,5%. */
  gastosCompraPct: number;
  /** Cuáles de los cuatro requisitos deciden el resultado. Los demás solo se muestran. */
  obligatorios: Requisito[];
  /** Menos que esto no cumple. Si el aviso no lo dice, queda a verificar. */
  minimos: Partial<Record<Minimo, number>>;
  /** Lo que cada uno quiera buscar en el texto del aviso. */
  rasgos: Rasgo[];
};

export const REQUISITOS = {
  independiente: "Independiente, no PH",
  habitable: "Habitable",
  patio: "Patio",
  ampliable: "Se puede ampliar",
} as const;
export type Requisito = keyof typeof REQUISITOS;
export const TODOS_LOS_REQUISITOS = Object.keys(REQUISITOS) as Requisito[];

export const MINIMOS = {
  ambientes: "Ambientes",
  dormitorios: "Dormitorios",
  banos: "Baños",
  m2Cubiertos: "m² cubiertos",
  m2Terreno: "m² de terreno",
} as const;
export type Minimo = keyof typeof MINIMOS;
export const CAMPOS_MINIMOS = Object.keys(MINIMOS) as Minimo[];

export type CampoNumerico = "precioMaximo" | "libresPatioConfirmado" | "libresSinPatio" | "libresAmpliacion" | "gastosCompraPct";

/** Clave de cada número en la tabla `criteria`. */
export const CRITERIO_KEY: Record<CampoNumerico, string> = {
  precioMaximo: "precio_maximo_usd",
  libresPatioConfirmado: "metros_libres_patio_confirmado",
  libresSinPatio: "metros_libres_sin_patio",
  libresAmpliacion: "metros_libres_ampliacion",
  gastosCompraPct: "gastos_compra_pct",
};
export const CRITERIO_CAMPOS = Object.keys(CRITERIO_KEY) as CampoNumerico[];

/** Con qué arranca quien todavía no eligió nada: ninguna casa queda afuera. */
export const CRITERIOS_EN_BLANCO: Criterios = {
  precioMaximo: null,
  libresPatioConfirmado: 40,
  libresSinPatio: 15,
  libresAmpliacion: 80,
  gastosCompraPct: 0.085,
  obligatorios: [],
  minimos: {},
  rasgos: [],
};

/** Si los criterios no descartan nada, todas las casas cumplen y conviene avisarlo. */
export function sinConfigurar({ precioMaximo, obligatorios, minimos, rasgos }: Criterios): boolean {
  return precioMaximo === null && obligatorios.length === 0 && Object.keys(minimos).length === 0 && !rasgos.some((rasgo) => rasgo.obligatorio);
}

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
  /** Lo que se encontró de cada característica propia, por clave. */
  rasgos?: Record<string, string>;
} & Partial<Record<Minimo, number | null>>;

export type Evaluacion = {
  entraEnPresupuesto: "Sí" | "No" | "Sin precio" | "Sin tope";
  patio: string;
  ampliable: string;
  requisitosConfirmados: number;
  resultado: Resultado;
};

export function evaluar(datos: DatosEvaluables, criterios: Criterios): Evaluacion {
  const patio = datos.patioSegunAviso ?? patioPorMetros(datos.m2Libres, criterios);
  const ampliable = datos.ampliableSegunAviso ?? ampliablePorMetros(datos.m2Libres, criterios);
  const valores = condiciones(datos, { patio, ampliable }, criterios);
  const requisitosConfirmados = valores.filter((valor) => valor === "Sí").length;

  let resultado: Resultado;
  // Mismo orden que la planilla: un "No" pesa más que el precio, porque bajar
  // el precio no convierte un PH en una casa independiente.
  if (valores.includes("No")) resultado = "No cumple";
  else if (datos.precio === null) resultado = "Sin precio";
  else if (criterios.precioMaximo !== null && datos.precio > criterios.precioMaximo) resultado = "Fuera de presupuesto";
  else if (requisitosConfirmados === valores.length) resultado = "Cumple según el aviso";
  else resultado = "Falta verificar";

  return {
    entraEnPresupuesto:
      datos.precio === null ? "Sin precio"
      : criterios.precioMaximo === null ? "Sin tope"
      : datos.precio <= criterios.precioMaximo ? "Sí" : "No",
    patio,
    ampliable,
    requisitosConfirmados,
    resultado,
  };
}

/** El valor de cada condición obligatoria, en el orden en que se muestran. */
function condiciones(datos: DatosEvaluables, medidos: { patio: string; ampliable: string }, criterios: Criterios): (string | null)[] {
  const { independiente, habitable } = datos;
  const requisitos = { independiente, habitable, ...medidos };
  return [
    ...criterios.obligatorios.map((requisito) => requisitos[requisito]),
    ...CAMPOS_MINIMOS.filter((campo) => criterios.minimos[campo] !== undefined).map((campo) => llegaAlMinimo(datos[campo], criterios.minimos[campo]!)),
    ...criterios.rasgos.filter((rasgo) => rasgo.obligatorio).map((rasgo) => datos.rasgos?.[claveDeRasgo(rasgo)] ?? null),
  ];
}

export function llegaAlMinimo(valor: number | null | undefined, minimo: number): "Sí" | "No" | "A verificar" {
  return valor === null || valor === undefined ? "A verificar" : valor >= minimo ? "Sí" : "No";
}

/** Cuántas condiciones hacen falta para cumplir. */
export function cuantasCondiciones({ obligatorios, minimos, rasgos }: Criterios): number {
  return obligatorios.length + Object.keys(minimos).length + rasgos.filter((rasgo) => rasgo.obligatorio).length;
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

export type ErroresCriterios = Partial<Record<keyof Criterios | Minimo, string>>;

export const MAX_RASGOS = 20;

export function validarCriterios(criterios: Criterios): ErroresCriterios {
  const errores: ErroresCriterios = {};
  const rango = (campo: CampoNumerico, min: number, max: number, mensaje: string) => {
    const valor = criterios[campo];
    if (campo === "precioMaximo" && valor === null) return;
    if (!Number.isFinite(valor) || valor! < min || valor! > max) errores[campo] = mensaje;
  };
  rango("precioMaximo", 1, 100_000_000, "Poné un precio mayor que cero, o dejalo vacío para no tener tope");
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
  for (const campo of CAMPOS_MINIMOS) {
    const valor = criterios.minimos[campo];
    if (valor !== undefined && (!Number.isFinite(valor) || valor <= 0 || valor > 100_000)) errores[campo] = "Poné un número mayor que cero, o dejalo vacío";
  }
  const claves = criterios.rasgos.map(claveDeRasgo);
  if (claves.some((clave) => clave === "")) errores.rasgos = "Falta el nombre de una característica";
  else if (new Set(claves).size < claves.length) errores.rasgos = "Hay dos características con el mismo nombre";
  else if (criterios.rasgos.some(({ palabras }) => palabras.length === 0)) errores.rasgos = "Falta qué palabras buscar en una característica";
  else if (claves.length > MAX_RASGOS) errores.rasgos = `Hasta ${MAX_RASGOS} características`;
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
