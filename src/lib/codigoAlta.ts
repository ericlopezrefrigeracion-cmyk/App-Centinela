// Código de alta de la tarjeta que viene en la caja del equipo (firmware 2, onboarding D17 de la API).
// Formato XXXX-XXXX-XXXX en base32 de Crockford. Se normaliza igual que la API: sin espacios ni guiones,
// en mayúsculas y con las letras que se confunden pasadas a número (O→0, I/L→1).

const ALFABETO = /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{12}$/;

export function normalizarCodigoAlta(texto: string): string {
  return texto.replace(/[\s-]/g, '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
}

/** Si lo escrito es un código de alta (y no el código del equipo, que tiene 8 caracteres). */
export function esCodigoAlta(texto: string): boolean {
  return ALFABETO.test(normalizarCodigoAlta(texto));
}

/** `9c8bk7xqm2pd` → `9C8B-K7XQ-M2PD`, para mostrarlo. */
export function formatearCodigoAlta(texto: string): string {
  return normalizarCodigoAlta(texto).match(/.{1,4}/g)?.join('-') ?? '';
}
