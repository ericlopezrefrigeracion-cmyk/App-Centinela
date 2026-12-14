// Cuentas de los gráficos del panel (sin librería: el VPS y el paquete son chicos). Ejes con marcas redondas.

/** El tope del eje redondeado hacia arriba a un valor prolijo (1, 2, 2,5 o 5 por potencia de 10): nada de "1,98" o "22". */
export function topeProlijo(v: number): number {
  if (!(v > 0)) return 1
  const potencia = 10 ** Math.floor(Math.log10(v))
  return ([1, 2, 2.5, 5, 10].find(m => m * potencia >= v - 1e-9) ?? 10) * potencia
}

/** Tope del eje (con un 10 % de aire sobre el máximo) y unas 5 marcas redondas hasta él. */
export function marcasEje(maximo: number): { tope: number; marcas: number[] } {
  const paso = topeProlijo(topeProlijo(maximo * 1.1) / 5)
  const tope = Math.max(paso, Math.ceil((maximo * 1.1) / paso) * paso)
  return { tope, marcas: Array.from({ length: Math.round(tope / paso) + 1 }, (_, i) => Math.round(i * paso * 1e6) / 1e6) }
}

/** Qué marcas del eje horizontal se escriben: como mucho `cuantas`, repartidas, siempre la primera y la última. */
export function indicesEtiquetas(total: number, cuantas: number): number[] {
  if (total <= 0) return []
  if (total <= cuantas) return Array.from({ length: total }, (_, i) => i)
  const paso = (total - 1) / (cuantas - 1)
  return [...new Set(Array.from({ length: cuantas }, (_, i) => Math.round(i * paso)))]
}
