import { describe, expect, it } from 'vitest';
import { estadoPresupuestos, gastadoEnEvento } from './domain.ts';
import { TxType, type Budget, type Transaction } from './types.ts';

const en = (a: number, m: number, d: number) => new Date(a, m - 1, d, 12).getTime();

const tx = (p: Partial<Transaction>): Transaction => ({
  id: crypto.randomUUID(), code: '', householdId: 'h', type: TxType.GASTO, amountMinor: 0,
  accountId: 'a1', destAccountId: null, destAmountMinor: null, categoryId: 'c1',
  jarId: null, distributeToJars: false, description: '', notes: null, bankConfirmedAt: null,
  date: en(2026, 11, 10), createdBy: 'u1', paidBy: null, recurringId: null, budgetId: null,
  entityId: null, createdAt: 0, updatedAt: 0, ...p,
});

const presupuesto = (p: Partial<Budget>): Budget => ({
  id: 'b1', householdId: 'h', name: null, entityId: null, categoryId: 'c1', amountMinor: 10_000,
  period: '2026-11', closedAt: null, icon: null, duracion: 'mes', desde: null, hasta: null,
  createdAt: 0, updatedAt: 0, ...p,
});

const movs = [
  tx({ amountMinor: 1000, date: en(2026, 10, 5) }),
  tx({ amountMinor: 2000, date: en(2026, 11, 10) }),
  tx({ amountMinor: 4000, date: en(2026, 12, 2) }),
  tx({ amountMinor: 8000, date: en(2027, 1, 3) }),
];

describe('presupuestos según cuánto duran', () => {
  it('un año cuenta solo el año de su período', () => {
    const b = presupuesto({ duracion: 'anual', period: '2026-11' });
    const [e] = estadoPresupuestos([b], movs, '2026-12');
    expect(e.gastadoMinor).toBe(7000);
    expect(estadoPresupuestos([b], movs, '2027-01')).toHaveLength(0);
  });

  it('uno personalizado mide entre sus dos fechas y aparece en los meses que toca', () => {
    const b = presupuesto({ duracion: 'personalizado', desde: en(2026, 11, 1), hasta: en(2026, 12, 31) });
    expect(gastadoEnEvento(b, movs)).toBe(6000);
    expect(estadoPresupuestos([b], movs, '2026-12')[0].gastadoMinor).toBe(6000);
    expect(estadoPresupuestos([b], movs, '2027-01')).toHaveLength(0);
    expect(estadoPresupuestos([b], movs, '2026-10')).toHaveLength(0);
  });

  it('un mes cuenta solo ese mes', () => {
    const b = presupuesto({ duracion: 'mes', period: '2026-11' });
    expect(estadoPresupuestos([b], movs, '2026-11')[0].gastadoMinor).toBe(2000);
    expect(estadoPresupuestos([b], movs, '2026-12')).toHaveLength(0);
  });
});
