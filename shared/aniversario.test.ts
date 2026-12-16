import { describe, expect, it } from 'vitest';
import { MENSAJE_RESPALDO, apodoDelMes, vistaMensaje } from './aniversario.ts';

describe('apodo del mes', () => {
  const apodos = ['uno', 'dos', 'tres', 'cuatro'];
  it('rota uno por mes desde diciembre de 2026', () => {
    expect(apodoDelMes(apodos, '2026-12').apodo).toBe('uno');
    expect(apodoDelMes(apodos, '2027-01').apodo).toBe('dos');
    expect(apodoDelMes(apodos, '2027-04').apodo).toBe('uno');
    expect(apodoDelMes(apodos, '2027-01').otros).toEqual(['uno', 'tres', 'cuatro']);
  });
  it('sin apodos no inventa ninguno', () => {
    expect(apodoDelMes([], '2027-01')).toEqual({ apodo: null, otros: [] });
  });
});

describe('mensaje del mes', () => {
  const borrador = { mes: '2027-01', texto: 'borrador', estado: 'borrador' as const };
  const aprobado = { mes: '2027-01', texto: 'te amo', estado: 'aprobado' as const };

  it('un borrador no se muestra el 23: sale el de respaldo', () => {
    const v = vistaMensaje(borrador, false, 23);
    expect(v.mensaje).toBe(MENSAJE_RESPALDO);
    expect(v.respaldo).toBe(true);
    expect(v.borrador).toBeNull();
  });
  it('un aprobado sí se muestra el 23', () => {
    expect(vistaMensaje(aprobado, false, 23)).toMatchObject({ mensaje: 'te amo', respaldo: false });
  });
  it('sin nada, el 23 sale el de respaldo', () => {
    expect(vistaMensaje(null, false, 23).mensaje).toBe(MENSAJE_RESPALDO);
  });
  it('antes del 23, el otro no ve ni el borrador ni el aprobado', () => {
    expect(vistaMensaje(borrador, false, 20)).toEqual({ mensaje: null, respaldo: false, borrador: null });
    expect(vistaMensaje(aprobado, false, 20).mensaje).toBeNull();
  });
  it('quien aprueba ve el borrador para revisarlo', () => {
    expect(vistaMensaje(borrador, true, 20).borrador).toEqual({ texto: 'borrador' });
  });
});
