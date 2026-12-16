import { describe, expect, it } from 'vitest';
import { esNavidad, temaEfectivo } from './tema.ts';

const dia = (m: number, d: number, h = 12) => new Date(2026, m - 1, d, h);

describe('tema navideño', () => {
  it('entra el 24 de diciembre a medianoche y sale el 1 de enero', () => {
    expect(esNavidad(dia(12, 23, 23))).toBe(false);
    expect(esNavidad(dia(12, 24, 0))).toBe(true);
    expect(esNavidad(dia(12, 31, 23))).toBe(true);
    expect(esNavidad(new Date(2027, 0, 1, 0))).toBe(false);
  });

  it('en temporada se pone encima de lo elegido; fuera, se respeta', () => {
    expect(temaEfectivo('claro', dia(12, 25))).toBe('navidad');
    expect(temaEfectivo('claro', dia(12, 16))).toBe('claro');
    expect(temaEfectivo('navidad', dia(6, 1))).toBe('navidad');
  });
});
