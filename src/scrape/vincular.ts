import { brecha, comparar, cuadra, fichaDe, type Comparable, type Ficha } from "../domain/duplicados.js";

export type { Comparable };

/**
 * Vínculo entre un aviso nuevo y una casa conocida. Une solo cuando la comparación está
 * segura; si duda, el aviso arma otra casa y el par queda para la revisión de duplicados.
 */
export class Indice {
  private readonly porCuadra = new Map<string, (Ficha & { id: number })[]>();

  agregar(id: number, casa: Comparable): void {
    const ficha = fichaDe(casa);
    if (!ficha) return;
    const clave = cuadra(ficha);
    this.porCuadra.set(clave, [...(this.porCuadra.get(clave) ?? []), { ...ficha, id }]);
  }

  buscar(aviso: Comparable): number | null {
    const ficha = fichaDe(aviso);
    if (!ficha) return null;
    let mejor: { id: number; diferencia: number } | null = null;
    for (const casa of this.porCuadra.get(cuadra(ficha)) ?? []) {
      if (comparar(ficha, casa)?.veredicto !== "misma") continue;
      const diferencia = brecha(ficha.precio, casa.precio) ?? 1;
      if (!mejor || diferencia < mejor.diferencia) mejor = { id: casa.id, diferencia };
    }
    return mejor?.id ?? null;
  }
}
