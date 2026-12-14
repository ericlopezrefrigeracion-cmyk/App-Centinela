import { describe, expect, it } from 'vitest';
import { esCodigoAlta, formatearCodigoAlta, normalizarCodigoAlta } from './codigoAlta';

describe('código de alta de la tarjeta', () => {
  it('se normaliza como en la API', () => {
    expect(normalizarCodigoAlta('9C8B-K7XQ-M2PD')).toBe('9C8BK7XQM2PD');
    expect(normalizarCodigoAlta(' 9c8b k7xq m2pd ')).toBe('9C8BK7XQM2PD');
    expect(normalizarCodigoAlta('9C8B-K7XO-M2PI')).toBe('9C8BK7X0M2P1');
    expect(normalizarCodigoAlta('9c8b-k7xq-m2pl')).toBe('9C8BK7XQM2P1');
  });

  it('reconoce el código de alta con o sin guiones', () => {
    expect(esCodigoAlta('9C8B-K7XQ-M2PD')).toBe(true);
    expect(esCodigoAlta('9c8bk7xqm2pd')).toBe(true);
  });

  it('el código del equipo (8 caracteres) y otros textos no son códigos de alta', () => {
    expect(esCodigoAlta('00b20198')).toBe(false);
    expect(esCodigoAlta('EQUIPO_001')).toBe(false);
    expect(esCodigoAlta('9C8B-K7XQ-M2PU')).toBe(false); // la U no está en el alfabeto
    expect(esCodigoAlta('9C8B-K7XQ-M2P')).toBe(false);
    expect(esCodigoAlta('')).toBe(false);
  });

  it('se formatea en grupos de 4', () => {
    expect(formatearCodigoAlta('9c8bk7xqm2pd')).toBe('9C8B-K7XQ-M2PD');
  });
});
