// Sesión guardada en localStorage, con las mismas claves de siempre (centinela_token,
// centinela_refresh_token, centinela_usuario) para que nadie tenga que volver a entrar.
//
// Deuda aceptada: localStorage es más vulnerable a robo de token por XSS que una cookie httpOnly,
// pero cambiarlo requiere tocar api.telemet.com.ar, que es infraestructura externa.
import { PREFIJO_SESION } from './modo';

// En la app de demostración (/demo) van con otro prefijo: una sesión de la demo nunca se manda a Telemet ni la de un
// cliente a la API simulada.
export const CLAVES = {
  token: `${PREFIJO_SESION}token`,
  refresh: `${PREFIJO_SESION}refresh_token`,
  usuario: `${PREFIJO_SESION}usuario`,
} as const;

export function leer(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

export function guardar(clave: string, valor: string): void {
  try {
    localStorage.setItem(clave, valor);
  } catch {
    // En modo privado con la cuota agotada puede fallar: la sesión no persiste, pero no es fatal.
  }
}

export function borrar(clave: string): void {
  try {
    localStorage.removeItem(clave);
  } catch {
    // ver guardar()
  }
}

export function borrarSesion(): void {
  borrar(`${PREFIJO_SESION}alta_pendiente`); // código de alta del QR (lib/altaPendiente.ts): no pasa a otra cuenta
  borrar(CLAVES.token);
  borrar(CLAVES.refresh);
  borrar(CLAVES.usuario);
}
