import { describe, expect, it } from 'vitest';
import { calcularAvisos } from './avisos.ts';
import { AccountCategory, TxType, type Account, type Category, type Recurring, type Transaction } from './types.ts';

const AHORA = new Date(2026, 10, 30, 12).getTime();
const DIA = 86_400_000;

const tx = (p: Partial<Transaction>): Transaction => ({
  id: crypto.randomUUID(), code: 'AAAAA', householdId: 'h', type: TxType.GASTO, amountMinor: 1000,
  accountId: 'a1', destAccountId: null, destAmountMinor: null, categoryId: null,
  jarId: null, distributeToJars: false, description: 'Algo', notes: null, bankConfirmedAt: null,
  date: AHORA - DIA, createdBy: 'u1', paidBy: null, recurringId: null, budgetId: null,
  entityId: null, createdAt: AHORA - DIA, updatedAt: 0, ...p,
});

const cuenta: Account = {
  id: 'a1', householdId: 'h', name: 'Banco', category: AccountCategory.CUENTA_CORRIENTE,
  currency: 'USD', initialBalanceMinor: 0, balanceMinor: 100000, color: '#000', icon: 'wallet',
  owner: 'u1', archived: false, trashedAt: null, trashedBy: null, displayOrder: 0,
  createdAt: new Date(2026, 8, 1).getTime(), updatedAt: 0, entityId: null,
};

const cat = (id: string, entityId: string, type: 'ingreso' | 'gasto'): Category => ({
  id, householdId: 'h', name: id, type, parentId: null, icon: 'tag', color: '#000',
  displayOrder: 0, createdAt: 0, entityId, archived: false, trashedAt: null, trashedBy: null,
});

const base = {
  accounts: [cuenta], adjustments: [], jars: [], recurring: [] as Recurring[],
  categorias: [cat('casa-i', 'casa', 'ingreso'), cat('neg-g', 'neg', 'gasto')],
  entidades: [], moneda: 'USD', ahora: AHORA,
};

describe('calcularAvisos', () => {
  it('encuentra el duplicado sin importar el orden de los ids, y respeta la descripción', () => {
    const viejo = tx({ id: '1', code: 'OLD01', description: 'Meta Pay', amountMinor: 330, createdAt: AHORA - DIA - 60_000 });
    const nuevo = tx({ id: 'f', code: 'NEW01', description: 'meta pay ', amountMinor: 330 });
    expect(calcularAvisos({ ...base, transactions: [viejo, nuevo] }).some((x) => x.clave.startsWith('duplicado:'))).toBe(true);
    const otro = tx({ id: 'g', code: 'NEW02', description: 'Claude - Vivi', amountMinor: 330 });
    expect(calcularAvisos({ ...base, transactions: [viejo, otro] }).some((x) => x.clave.startsWith('duplicado:'))).toBe(false);
  });

  it('detecta un posible duplicado y se calla si lo descartan', () => {
    const movs = [
      tx({ id: 'x1', code: 'DUP01', description: 'Meta Pay', amountMinor: 330 }),
      tx({ id: 'x2', code: 'DUP02', description: 'Meta Pay', amountMinor: 330 }),
    ];
    const a = calcularAvisos({ ...base, transactions: movs });
    const dup = a.find((x) => x.clave.startsWith('duplicado:'));
    expect(dup?.codigos.sort()).toEqual(['DUP01', 'DUP02']);
    const b = calcularAvisos({ ...base, transactions: movs, descartados: new Set([dup!.clave]) });
    expect(b.some((x) => x.clave === dup!.clave)).toBe(false);
  });

  it('marca la plata cruzada entre economías el mismo día', () => {
    const a = calcularAvisos({ ...base, transactions: [
      tx({ id: 'i', code: 'CRU01', type: TxType.INGRESO, categoryId: 'casa-i', amountMinor: 10000, description: 'PayPal' }),
      tx({ id: 'g', code: 'CRU02', type: TxType.GASTO, categoryId: 'neg-g', amountMinor: 10000, description: 'PayPal', accountId: 'a2' }),
    ] });
    expect(a.some((x) => x.clave.startsWith('cruce:'))).toBe(true);
  });

  it('avisa una fecha de otro año cargada hace poco', () => {
    const a = calcularAvisos({ ...base, transactions: [
      tx({ code: 'VIE01', date: new Date(2025, 7, 13, 12).getTime() }),
    ] });
    expect(a.some((x) => x.clave.startsWith('fecha-rara:'))).toBe(true);
  });

  it('avisa un pago habitual pendiente', () => {
    const r = { id: 'r1', name: 'Spotify', active: true, esperandoDesde: AHORA - 2 * DIA } as Recurring;
    const a = calcularAvisos({ ...base, transactions: [], recurring: [r] });
    expect(a[0].texto).toContain('Spotify quedó pendiente');
  });
});

describe('calcularAvisos: sin ruido', () => {
  it('dos pasajes del mismo precio cargados con horas de diferencia no son un duplicado', () => {
    const a = calcularAvisos({ ...base, transactions: [
      tx({ id: 'p1', code: 'BUS01', description: 'Chiva', amountMinor: 500, createdAt: AHORA - DIA }),
      tx({ id: 'p2', code: 'BUS02', description: 'Chiva', amountMinor: 500, createdAt: AHORA - DIA + 4 * 3_600_000 }),
    ] });
    expect(a.some((x) => x.clave.startsWith('duplicado:'))).toBe(false);
  });
});
