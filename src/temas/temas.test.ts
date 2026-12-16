import { afterEach, describe, expect, it, vi } from 'vitest';
import { hoyEnPanama, msHastaMedianoche } from './fechas.ts';
import { esAniversario, esNavidad, temaEfectivo } from './registro.ts';

/** Un instante dado en hora de Panamá (UTC-5, sin horario de verano). */
const panama = (anio: number, mes: number, dia: number, h = 12, m = 0, s = 0) =>
  new Date(Date.UTC(anio, mes - 1, dia, h + 5, m, s));
const f = (...a: Parameters<typeof panama>) => hoyEnPanama(panama(...a));

afterEach(() => { vi.unstubAllEnvs(); });

describe('fecha de Panamá', () => {
  it('no depende de la zona del proceso', () => {
    // 2026-12-24 02:00 UTC todavía es 23 de diciembre en Panamá.
    const g = hoyEnPanama(new Date(Date.UTC(2026, 11, 24, 2, 0)));
    expect([g.mes, g.dia, g.hora]).toEqual([12, 23, 21]);
  });
  it('cuenta lo que falta para la medianoche de Panamá', () => {
    expect(msHastaMedianoche(panama(2026, 12, 23, 23, 59, 0))).toBe(60_000);
  });
});

describe('navideño', () => {
  it('entra a las 00:00 del 24 y sale a las 00:00 del 1 de enero', () => {
    expect(esNavidad(f(2026, 12, 23, 23, 59))).toBe(false);
    expect(esNavidad(f(2026, 12, 24, 0, 0))).toBe(true);
    expect(esNavidad(f(2026, 12, 31, 23, 59))).toBe(true);
    expect(esNavidad(f(2027, 1, 1, 0, 0))).toBe(false);
  });
});

describe('aniversario', () => {
  it('es todo el día 23 de cualquier mes', () => {
    expect(esAniversario(f(2027, 3, 23, 0, 0))).toBe(true);
    expect(esAniversario(f(2027, 3, 23, 23, 59, 59))).toBe(true);
    expect(esAniversario(f(2027, 3, 22, 23, 59))).toBe(false);
    expect(esAniversario(f(2027, 3, 24, 0, 0))).toBe(false);
  });
});

describe('prioridad', () => {
  it('aniversario > navideño > lo elegido', () => {
    expect(temaEfectivo('oscuro', f(2026, 12, 23))).toEqual({ tema: 'aniversario', motivo: 'temporada' });
    expect(temaEfectivo('oscuro', f(2026, 12, 24))).toEqual({ tema: 'navidad', motivo: 'temporada' });
    expect(temaEfectivo('oscuro', f(2026, 12, 16))).toEqual({ tema: 'oscuro', motivo: 'elegido' });
    // Nadie puede elegir el aniversario: fuera del 23 no se ve.
    expect(temaEfectivo('aniversario', f(2026, 6, 2))).toEqual({ tema: 'auto', motivo: 'elegido' });
  });
  it('el 22 y el 24 de un mes cualquiera no son aniversario', () => {
    expect(temaEfectivo('claro', f(2027, 5, 22)).tema).toBe('claro');
    expect(temaEfectivo('claro', f(2027, 5, 24)).tema).toBe('claro');
  });
});
