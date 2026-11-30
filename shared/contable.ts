/**
 * Los números que mira un contador, calculados con lo que ya se registra.
 *
 * Nada de esto pide cargar algo distinto: sale de los movimientos, las cuentas
 * (que ya saben si son efectivo, ahorro, tarjeta, deuda o «por cobrar») y las
 * conciliaciones con el banco.
 *
 *   indicadoresDelMes     cómo viene el mes contra lo normal
 *   resultadosPorEconomia el estado de resultados de cada economía, mes a mes
 *   balanceGeneral        lo que tienen, lo que les deben y lo que deben
 */

import { cambioPatrimonio, entidadDe, indexarCategorias, rangoMes, saldosEn } from './domain.ts';
import {
  AccountCategory, TxType, type Account, type Adjustment, type Category, type Transaction,
} from './types.ts';

/** «2026-11» movido n meses. */
export function moverClaveMes(mes: string, n: number): string {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const delMes = (txs: Transaction[], mes: string) => {
  const [ini, fin] = rangoMes(mes);
  return txs.filter((t) => t.date >= ini && t.date <= fin);
};

const sumar = (txs: Transaction[], tipo: TxType) =>
  txs.reduce((s, t) => (t.type === tipo ? s + t.amountMinor : s), 0);

/** El primer mes con cuentas: antes de eso no hay nada que comparar. */
export function primerMes(accounts: Account[]): string | null {
  if (accounts.length === 0) return null;
  const d = new Date(Math.min(...accounts.map((a) => a.createdAt)));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Indicadores
// ---------------------------------------------------------------------------

export interface Indicadores {
  gastoMinor: number;
  /** Promedio de gasto de hasta tres meses anteriores. null si no hay. */
  gastoNormalMinor: number | null;
  /** (gasto − normal) / normal. 0,46 = 46% más. */
  variacionGasto: number | null;
  /** Lo que quedó sobre lo que entró. null sin ingresos. */
  tasaAhorro: number | null;
  /** Parte de lo que entró que vino de un pago habitual. */
  ingresoFijo: number | null;
  /** De dónde vino la mayor parte de lo que entró. */
  mayorIngreso: { nombre: string; parte: number } | null;
  /** Pagos habituales (gastos) sobre lo que entró. */
  gastoFijoSobreIngreso: number | null;
  /** Patrimonio al cierre / gasto promedio por mes. */
  mesesDeColchon: number | null;
  /** Lo que movieron las conciliaciones con el banco en el mes. */
  diferenciasBancoMinor: number;
}

/**
 * @param movs        los movimientos que se están mirando (puede ser una sola economía)
 * @param todos       todos los movimientos: el patrimonio es de todo
 */
export function indicadoresDelMes(
  movs: Transaction[],
  todos: Transaction[],
  accounts: Account[],
  adjustments: Adjustment[],
  mes: string,
  ahora = Date.now(),
): Indicadores {
  const este = delMes(movs, mes);
  const gastoMinor = sumar(este, TxType.GASTO);
  const ingresoMinor = sumar(este, TxType.INGRESO);

  // Lo normal: el promedio de los meses anteriores que existen, hasta tres.
  const desde = primerMes(accounts);
  const anteriores: number[] = [];
  for (let i = 1; i <= 3; i++) {
    const m = moverClaveMes(mes, -i);
    if (desde && m < desde) break;
    anteriores.push(sumar(delMes(movs, m), TxType.GASTO));
  }
  const gastoNormalMinor = anteriores.length
    ? Math.round(anteriores.reduce((a, b) => a + b, 0) / anteriores.length)
    : null;

  const fijo = sumar(este.filter((t) => t.recurringId), TxType.INGRESO);
  const gastoFijo = sumar(este.filter((t) => t.recurringId), TxType.GASTO);

  // Por descripción y sin distinguir mayúsculas: tres «Salario» son una fuente.
  const fuentes = new Map<string, { nombre: string; total: number }>();
  for (const t of este) {
    if (t.type !== TxType.INGRESO) continue;
    const clave = t.description.trim().toLowerCase();
    const f = fuentes.get(clave) ?? { nombre: t.description.trim(), total: 0 };
    f.total += t.amountMinor;
    fuentes.set(clave, f);
  }
  const mayor = [...fuentes.values()].sort((a, b) => b.total - a.total)[0];

  // El colchón: con cuánto se cerró el mes, contra lo que se gasta en uno.
  const [ini, fin] = rangoMes(mes);
  const cambio = cambioPatrimonio(accounts, todos, adjustments, ini, fin, ahora);
  const promedioGasto = [sumar(delMes(todos, mes), TxType.GASTO),
    ...anteriores.map((_, i) => sumar(delMes(todos, moverClaveMes(mes, -(i + 1))), TxType.GASTO))];
  const gastoMes = promedioGasto.reduce((a, b) => a + b, 0) / promedioGasto.length;

  return {
    gastoMinor,
    gastoNormalMinor,
    variacionGasto: gastoNormalMinor ? (gastoMinor - gastoNormalMinor) / gastoNormalMinor : null,
    tasaAhorro: ingresoMinor > 0 ? (ingresoMinor - gastoMinor) / ingresoMinor : null,
    ingresoFijo: ingresoMinor > 0 ? fijo / ingresoMinor : null,
    mayorIngreso: mayor && ingresoMinor > 0 ? { nombre: mayor.nombre, parte: mayor.total / ingresoMinor } : null,
    gastoFijoSobreIngreso: ingresoMinor > 0 ? gastoFijo / ingresoMinor : null,
    mesesDeColchon: gastoMes > 0 ? cambio.finMinor / gastoMes : null,
    diferenciasBancoMinor: cambio.conciliacionMinor,
  };
}

// ---------------------------------------------------------------------------
// Resultado de cada economía
// ---------------------------------------------------------------------------

export interface ResultadoEconomia {
  entityId: string | null;
  ingresoMinor: number;
  /** Gastos que vienen de un pago habitual. */
  gastoFijoMinor: number;
  gastoVariableMinor: number;
  resultadoMinor: number;
  /** Lo que quedó sobre lo que entró. null sin ingresos. */
  margen: number | null;
  /** El resultado de los últimos meses, del más viejo al de `mes`. */
  historial: { mes: string; resultadoMinor: number }[];
}

/**
 * El estado de resultados de cada economía.
 *
 * Las cuentas son de los dos y no de un negocio, así que la plata es una
 * sola: si un negocio cierra el mes en rojo, esa diferencia la puso la casa;
 * si cierra en verde, se la dio. `resultadoMinor` ya dice eso, y la pantalla
 * lo nombra así para los negocios.
 */
export function resultadosPorEconomia(
  movs: Transaction[],
  categorias: Category[],
  mes: string,
  meses = 6,
  desde: string | null = null,
): ResultadoEconomia[] {
  const indice = indexarCategorias(categorias);
  const claves: string[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const m = moverClaveMes(mes, -i);
    if (!desde || m >= desde) claves.push(m);
  }

  const porEco = new Map<string | null, ResultadoEconomia>();
  const nuevo = (entityId: string | null): ResultadoEconomia => ({
    entityId, ingresoMinor: 0, gastoFijoMinor: 0, gastoVariableMinor: 0,
    resultadoMinor: 0, margen: null,
    historial: claves.map((m) => ({ mes: m, resultadoMinor: 0 })),
  });

  for (const m of claves) {
    for (const t of delMes(movs, m)) {
      if (t.type !== TxType.INGRESO && t.type !== TxType.GASTO) continue;
      const e = entidadDe(t, indice);
      const r = porEco.get(e) ?? nuevo(e);
      porEco.set(e, r);
      const signo = t.type === TxType.INGRESO ? 1 : -1;
      r.historial.find((h) => h.mes === m)!.resultadoMinor += signo * t.amountMinor;
      if (m !== mes) continue;
      if (t.type === TxType.INGRESO) r.ingresoMinor += t.amountMinor;
      else if (t.recurringId) r.gastoFijoMinor += t.amountMinor;
      else r.gastoVariableMinor += t.amountMinor;
    }
  }

  return [...porEco.values()].map((r) => {
    const resultadoMinor = r.ingresoMinor - r.gastoFijoMinor - r.gastoVariableMinor;
    return { ...r, resultadoMinor, margen: r.ingresoMinor > 0 ? resultadoMinor / r.ingresoMinor : null };
  });
}

// ---------------------------------------------------------------------------
// Lo que tienen y lo que deben
// ---------------------------------------------------------------------------

export interface BalanceGeneral {
  /** Efectivo y cuentas del banco. */
  disponibleMinor: number;
  ahorroMinor: number;
  /** Cuentas «por cobrar»: plata que les deben. */
  lesDebenMinor: number;
  /** Tarjetas y deudas, en positivo: cuánto deben. */
  debenMinor: number;
  patrimonioMinor: number;
  lesDeben: { account: Account; saldoMinor: number }[];
  deben: { account: Account; saldoMinor: number }[];
}

export function balanceGeneral(
  accounts: Account[],
  transactions: Transaction[],
  adjustments: Adjustment[],
  fecha: number,
): BalanceGeneral {
  const vivas = accounts.filter((a) => !a.archived);
  const saldos = saldosEn(vivas, transactions, adjustments, fecha);
  const b: BalanceGeneral = {
    disponibleMinor: 0, ahorroMinor: 0, lesDebenMinor: 0, debenMinor: 0,
    patrimonioMinor: 0, lesDeben: [], deben: [],
  };
  for (const a of vivas) {
    const s = saldos.get(a.id) ?? 0;
    b.patrimonioMinor += s;
    switch (a.category) {
      case AccountCategory.AHORRO:
      case AccountCategory.INVERSION:
        b.ahorroMinor += s; break;
      case AccountCategory.POR_COBRAR:
        b.lesDebenMinor += s;
        if (s !== 0) b.lesDeben.push({ account: a, saldoMinor: s });
        break;
      case AccountCategory.TARJETA_CREDITO:
      case AccountCategory.DEUDA:
        // Una deuda vive en negativo: −450 son 450 que se deben.
        b.debenMinor += -s;
        if (s !== 0) b.deben.push({ account: a, saldoMinor: -s });
        break;
      default:
        b.disponibleMinor += s;
    }
  }
  return b;
}
