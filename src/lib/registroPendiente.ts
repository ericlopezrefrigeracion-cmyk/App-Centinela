// Contraseña elegida en el registro, para mandarla al verificar el mail (la API la exige desde
// SEC-25: así nadie puede activar una cuenta registrada por otro con el mail de la víctima).
// Solo en memoria: no va a la URL, ni al historial, ni a localStorage. Si se recarga la
// pantalla se pierde y Verificar email la pide.
let pendiente: { mail: string; password: string } | null = null;

export function guardarRegistroPendiente(mail: string, password: string): void {
  pendiente = { mail, password };
}

/** La contraseña del registro si corresponde a ese mail; null si no hay o es de otro. */
export function passwordPendiente(mail: string): string | null {
  return pendiente && pendiente.mail === mail ? pendiente.password : null;
}

export function olvidarRegistroPendiente(): void {
  pendiente = null;
}
