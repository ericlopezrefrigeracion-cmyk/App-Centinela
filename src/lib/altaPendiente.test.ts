// Código del QR guardado mientras el cliente se registra. Los valores esperados salen de la regla escrita (24 horas,
// solo códigos de alta válidos, normalizados como la API), no de correr el código.
import { beforeEach, describe, expect, it } from 'vitest';
import { altaPendiente, altaPendienteSegun, CLAVE_ALTA_PENDIENTE, guardarAltaPendiente, olvidarAltaPendiente } from './altaPendiente';

const T = 1_800_000_000_000;
const HORA = 3600_000;

describe('qué se guarda decide si hay un alta pendiente', () => {
  it('un código válido guardado hace menos de 24 horas', () => {
    expect(altaPendienteSegun(`9C8BK7XQM2PD|${T}`, T + 23 * HORA)).toBe('9C8BK7XQM2PD');
  });
  it('vencido, roto, con fecha futura o sin nada: no hay', () => {
    expect(altaPendienteSegun(`9C8BK7XQM2PD|${T}`, T + 25 * HORA)).toBeNull();
    expect(altaPendienteSegun(`9C8BK7XQM2PD|${T + 2 * HORA}`, T)).toBeNull();
    expect(altaPendienteSegun('9C8BK7XQM2PD|nada', T)).toBeNull();
    expect(altaPendienteSegun(`00b20198|${T}`, T)).toBeNull();
    expect(altaPendienteSegun('', T)).toBeNull();
    expect(altaPendienteSegun(null, T)).toBeNull();
  });
});

describe('guardar, leer y olvidar', () => {
  beforeEach(() => localStorage.clear());

  it('guarda el código normalizado y lo devuelve', () => {
    guardarAltaPendiente('9c8b-k7xq-m2pd', T);
    expect(localStorage.getItem(CLAVE_ALTA_PENDIENTE)).toBe(`9C8BK7XQM2PD|${T}`);
    expect(altaPendiente(T + HORA)).toBe('9C8BK7XQM2PD');
  });
  it('lo que no es un código de alta no se guarda', () => {
    guardarAltaPendiente('00b20198', T);
    guardarAltaPendiente('<script>', T);
    expect(localStorage.getItem(CLAVE_ALTA_PENDIENTE)).toBeNull();
  });
  it('olvidar lo borra', () => {
    guardarAltaPendiente('9C8B-K7XQ-M2PD', T);
    olvidarAltaPendiente();
    expect(altaPendiente(T)).toBeNull();
  });
});
