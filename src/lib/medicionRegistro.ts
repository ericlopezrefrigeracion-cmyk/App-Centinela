// Medición de los registros (servidor propio de Centinela, /api en este mismo dominio; no es la API de Telemet).
// La cuenta la sigue creando la API de Telemet como siempre; esto solo le avisa al servidor de Centinela:
//   1. avisarRegistro: después de que Telemet creó la cuenta, guarda el registro con la atribución de la visita
//      (la cookie ak_atrib que dejó la landing /martin la lee el servidor) para seguirlo en el superadmin.
//   2. confirmarRegistro: después de verificar el email e ingresar, manda el token de acceso UNA vez para que el
//      servidor compruebe con Telemet (GET /app/perfil) que la cuenta es de verdad y cuente el registro como resultado
//      (aviso a Web-redes y Google Analytics). El servidor no guarda ni loguea el token.
// Nunca frenan ni rompen el registro: si fallan, se ignoran.
import { capturarEnEsteNavegador } from '../../servidor/src/lib/altoqueads/navegador';
import { ES_DEMO } from './modo';

// En la app de demostración no se mide nada: no hay registros ni visitas reales.

/** Al abrir la app: si la URL trae utm_* o gclid (alguien entró directo a /registro desde un enlace), se guardan. */
export function capturarAtribucion(): void {
  if (ES_DEMO) return;
  try {
    capturarEnEsteNavegador();
  } catch {
    // sin cookies ni almacenamiento: no pasa nada
  }
}

export function avisarRegistro(datos: { mail: string; nombre: string; apellido: string; telefono?: string }): void {
  if (ES_DEMO) return;
  void fetch('/api/registro', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos), keepalive: true,
  }).catch(() => {});
}

export async function confirmarRegistro(tokenAcceso: string | null): Promise<void> {
  if (!tokenAcceso || ES_DEMO) return;
  try {
    await fetch('/api/registro/confirmar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tokenAcceso }), keepalive: true,
    });
  } catch {
    // si falla, el registro queda sin confirmar en el superadmin; la cuenta anda igual
  }
}
