import { describe, expect, it } from 'vitest';
import { balanceGeneral, indicadoresDelMes, moverClaveMes, resultadosPorEconomia } from './contable.ts';
import { AccountCategory, TxType, type Account, type Category, type Transaction } from './types.ts';

const en = (a: number, m: number, d: number) => new Date(a, m - 1, d, 12).getTime();

const tx = (p: Partial<Transaction>): Transaction => ({
  id: crypto.randomUUID(), code: '', householdId: 'h', type: TxType.GASTO, amountMinor: 0,
  accountId: 'a1', destAccountId: null, destAmountMinor: null, categoryId: null,
  jarId: null, distributeToJars: false, description: '', notes: null, bankConfirmedAt: null,
  date: en(2026, 11, 10), createdBy: 'u1', paidBy: null, recurringId: null, budgetId: null,
  entityId: null, createdAt: 0, updatedAt: 0, ...p,
});

const cuenta = (p: Partial<Account>): Account => ({
  id: 'a1', householdId: 'h', name: 'Cuenta', category: AccountCategory.CUENTA_CORRIENTE,
  currency: 'USD', initialBalanceMinor: 0, balanceMinor: 0, color: '#000',
  icon: 'wallet', owner: 'compartida', archived: false, trashedAt: null,
  trashedBy: null, displayOrder: 0, createdAt: en(2026, 9, 1), updatedAt: 0, entityId: null, ...p,
});

const cat = (id: string, entityId: string, type: 'ingreso' | 'gasto'): Category => ({
  id, householdId: 'h', name: id, type, parentId: null, icon: 'tag', color: '#000',
  displayOrder: 0, createdAt: 0, entityId, archived: false, trashedAt: null, trashedBy: null,
});

describe('moverClaveMes', () => {
  it('cruza el año', () => {
    expect(moverClaveMes('2026-01', -1)).toBe('2025-12');
    expect(moverClaveMes('2026-11', 2)).toBe('2027-01');
  });
});

describe('indicadoresDelMes', () => {
  const movs = [
    tx({ type: TxType.GASTO, amountMinor: 1000, date: en(2026, 9, 10) }),
    tx({ type: TxType.GASTO, amountMinor: 2000, date: en(2026, 10, 10) }),
    tx({ type: TxType.GASTO, amountMinor: 3000, date: en(2026, 11, 10) }),
    tx({ type: TxType.GASTO, amountMinor: 300, date: en(2026, 11, 3), recurringId: 'r' }),
    tx({ type: TxType.INGRESO, amountMinor: 4000, description: 'Salario', date: en(2026, 11, 1), recurringId: 's' }),
    tx({ type: TxType.INGRESO, amountMinor: 4000, description: 'salario ', date: en(2026, 11, 15), recurringId: 's' }),
    tx({ type: TxType.INGRESO, amountMinor: 2000, description: 'Trabajo', date: en(2026, 11, 20) }),
  ];
  const i = indicadoresDelMes(movs, movs, [cuenta({ balanceMinor: 6600 })], [], '2026-11', en(2026, 11, 30));

  it('compara el gasto con el promedio de los meses anteriores', () => {
    expect(i.gastoMinor).toBe(3300);
    expect(i.gastoNormalMinor).toBe(1500);
    expect(i.variacionGasto).toBeCloseTo(1.2);
  });

  it('cuánto se quedaron, cuánto es fijo y de dónde vino', () => {
    expect(i.tasaAhorro).toBeCloseTo(0.67);
    expect(i.ingresoFijo).toBeCloseTo(0.8);
    expect(i.mayorIngreso).toEqual({ nombre: 'Salario', parte: 0.8 });
    expect(i.gastoFijoSobreIngreso).toBeCloseTo(0.03);
  });

  it('el colchón es el patrimonio sobre el gasto promedio', () => {
    // Promedio de nov, oct y sep: (3300 + 2000 + 1000) / 3 = 2100.
    expect(i.mesesDeColchon).toBeCloseTo(6600 / 2100);
  });

  it('no inventa meses antes de que existieran las cuentas', () => {
    const j = indicadoresDelMes(movs, movs, [cuenta({ createdAt: en(2026, 11, 1) })], [], '2026-11');
    expect(j.gastoNormalMinor).toBeNull();
    expect(j.variacionGasto).toBeNull();
  });
});

describe('resultadosPorEconomia', () => {
  const cats = [cat('casa-g', 'casa', 'gasto'), cat('casa-i', 'casa', 'ingreso'), cat('neg-g', 'neg', 'gasto')];
  const movs = [
    tx({ type: TxType.INGRESO, amountMinor: 1000, categoryId: 'casa-i' }),
    tx({ type: TxType.GASTO, amountMinor: 100, categoryId: 'casa-g', recurringId: 'r' }),
    tx({ type: TxType.GASTO, amountMinor: 300, categoryId: 'casa-g' }),
    tx({ type: TxType.GASTO, amountMinor: 250, categoryId: 'neg-g' }),
    tx({ type: TxType.GASTO, amountMinor: 50, categoryId: 'neg-g', date: en(2026, 10, 5) }),
    tx({ type: TxType.TRANSFERENCIA, amountMinor: 999, destAccountId: 'a2' }),
  ];
  const r = resultadosPorEconomia(movs, cats, '2026-11', 3);
  const casa = r.find((x) => x.entityId === 'casa')!;
  const neg = r.find((x) => x.entityId === 'neg')!;

  it('separa fijos de variables y calcula el margen', () => {
    expect(casa).toMatchObject({ ingresoMinor: 1000, gastoFijoMinor: 100, gastoVariableMinor: 300, resultadoMinor: 600 });
    expect(casa.margen).toBeCloseTo(0.6);
  });

  it('un negocio sin ingresos no tiene margen, y lleva su historial', () => {
    expect(neg.resultadoMinor).toBe(-250);
    expect(neg.margen).toBeNull();
    expect(neg.historial.map((h) => h.resultadoMinor)).toEqual([0, -50, -250]);
  });
});

describe('balanceGeneral', () => {
  it('separa lo disponible, el ahorro, lo que les deben y lo que deben', () => {
    const b = balanceGeneral([
      cuenta({ id: 'banco', balanceMinor: 1000 }),
      cuenta({ id: 'ahorro', category: AccountCategory.AHORRO, balanceMinor: 500 }),
      cuenta({ id: 'juan', category: AccountCategory.POR_COBRAR, balanceMinor: 200 }),
      cuenta({ id: 'visa', category: AccountCategory.TARJETA_CREDITO, balanceMinor: -300 }),
      cuenta({ id: 'vieja', archived: true, balanceMinor: 9999 }),
    ], [], [], Date.now());
    expect(b).toMatchObject({
      disponibleMinor: 1000, ahorroMinor: 500, lesDebenMinor: 200, debenMinor: 300, patrimonioMinor: 1400,
    });
    expect(b.lesDeben.map((x) => x.account.id)).toEqual(['juan']);
    expect(b.deben[0].saldoMinor).toBe(300);
  });
});
