import { afterEach, describe, expect, it } from 'vitest';
import { guardarRegistroPendiente, olvidarRegistroPendiente, passwordPendiente } from './registroPendiente';

describe('registro pendiente', () => {
  afterEach(() => olvidarRegistroPendiente());

  it('devuelve la contraseña solo para el mail del registro', () => {
    guardarRegistroPendiente('ana@ejemplo.com', 'Clave2026');
    expect(passwordPendiente('ana@ejemplo.com')).toBe('Clave2026');
    expect(passwordPendiente('otro@ejemplo.com')).toBeNull();
  });

  it('sin registro previo (por ejemplo, después de recargar) no hay contraseña', () => {
    expect(passwordPendiente('ana@ejemplo.com')).toBeNull();
  });

  it('se olvida al verificar', () => {
    guardarRegistroPendiente('ana@ejemplo.com', 'Clave2026');
    olvidarRegistroPendiente();
    expect(passwordPendiente('ana@ejemplo.com')).toBeNull();
  });
});
