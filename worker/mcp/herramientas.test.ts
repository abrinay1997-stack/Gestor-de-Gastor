import { describe, expect, it } from 'vitest';
import { aCentavos, aFecha, fechaTexto, montoTexto, ErrorHerramienta } from './herramientas.ts';

describe('montos que manda una IA', () => {
  it('lee las formas claras', () => {
    expect(aCentavos('12.50')).toBe(1250);
    expect(aCentavos('12,5')).toBe(1250);
    expect(aCentavos('$ 1,250.00')).toBe(125_000);
    expect(aCentavos('1.250,75')).toBe(125_075);
    expect(aCentavos(12.5)).toBe(1250);
    expect(aCentavos(0.1 + 0.2)).toBe(30);
    expect(aCentavos('7')).toBe(700);
  });
  it('no adivina lo ambiguo ni lo raro', () => {
    for (const v of ['12.505', '1,250', '1.250', '', 'abc', '1e3', '0', '-5', 12.345, null, Infinity]) {
      expect(() => aCentavos(v), String(v)).toThrow(ErrorHerramienta);
    }
  });
  it('negativos y cero solo donde se permiten', () => {
    expect(aCentavos('-14.95', 'saldo', true)).toBe(-1495);
    expect(aCentavos('0', 'saldo', true)).toBe(0);
  });
  it('se muestran sin pasar por float', () => {
    expect(montoTexto(125_075)).toBe('1250.75');
    expect(montoTexto(-5)).toBe('-0.05');
  });
});

describe('fechas', () => {
  it('el mediodía del día pedido, y vuelve al mismo día', () => {
    const e = aFecha('2026-12-31');
    expect(fechaTexto(e)).toBe('2026-12-31');
    expect(new Date(e).toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });
  it('rechaza fechas que no existen', () => {
    for (const v of ['2026-02-30', '16/12/2026', '2026-13-01', '1999-01-01']) {
      expect(() => aFecha(v), v).toThrow(ErrorHerramienta);
    }
  });
  it('sin fecha es hoy', () => {
    expect(fechaTexto(aFecha(undefined))).toBe(fechaTexto(Date.now()));
  });
});
