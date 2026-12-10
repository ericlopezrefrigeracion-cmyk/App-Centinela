// Código de alta que llegó por el QR de la tarjeta (/setup?c=…) cuando todavía no había sesión. El paso por el
// registro y la verificación del mail pierde la dirección de origen; con esto, al entrar se abre "Agregar equipo"
// con el código cargado y el cliente no tiene que volver a escanear. Vale 24 horas y se borra al abrir esa pantalla
// o al cerrar sesión. Es el mismo código que está impreso en la tarjeta (sirve una vez, solo con el equipo sin dueño).
import { borrar, guardar, leer } from './almacenamiento';
import { esCodigoAlta, normalizarCodigoAlta } from './codigoAlta';
import { PREFIJO_SESION } from './modo';

export const CLAVE_ALTA_PENDIENTE = `${PREFIJO_SESION}alta_pendiente`;
export const VIGENCIA_MS = 24 * 3600_000;

/** Lo guardado ("<código>|<milisegundos>") → el código si es válido y no venció; null si no. */
export function altaPendienteSegun(guardado: string | null, ahoraMs: number): string | null {
  if (!guardado) return null;
  const [codigo, cuando] = guardado.split('|');
  const ms = Number(cuando);
  if (!esCodigoAlta(codigo ?? '') || !Number.isFinite(ms) || ahoraMs - ms > VIGENCIA_MS || ms > ahoraMs + 60_000) return null;
  return codigo ?? null;
}

/** Guarda el código del QR si es un código de alta válido (si no, no hace nada). */
export function guardarAltaPendiente(texto: string, ahoraMs: number = Date.now()): void {
  if (esCodigoAlta(texto)) guardar(CLAVE_ALTA_PENDIENTE, `${normalizarCodigoAlta(texto)}|${ahoraMs}`);
}

export function altaPendiente(ahoraMs: number = Date.now()): string | null {
  return altaPendienteSegun(leer(CLAVE_ALTA_PENDIENTE), ahoraMs);
}

export function olvidarAltaPendiente(): void {
  borrar(CLAVE_ALTA_PENDIENTE);
}
