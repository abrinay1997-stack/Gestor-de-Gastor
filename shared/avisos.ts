/**
 * Lo que conviene mirar, sin que nadie lo pregunte.
 *
 * Son reglas fijas, no inteligencia artificial: no cuestan nada, no se
 * equivocan de número, y el teléfono y el consejero ven exactamente los
 * mismos. La IA después los comenta; acá solo se detectan.
 *
 * Cada aviso tiene una `clave` estable: si alguno lo marca como «está bien
 * así», esa clave queda guardada y el aviso no vuelve, en ningún teléfono.
 */

import { indicadoresDelMes, moverClaveMes } from './contable.ts';
import { claveMes, entidadDe, indexarCategorias, rangoMes } from './domain.ts';
import { formatMonto } from './money.ts';
import {
  TxType, type Account, type Adjustment, type Category, type Entity, type Jar,
  type Recurring, type Transaction,
} from './types.ts';

export interface Aviso {
  clave: string;
  nivel: 'rojo' | 'ambar' | 'info';
  texto: string;
  /** Códigos de los movimientos involucrados, para poder abrirlos. */
  codigos: string[];
}

const DIA = 86_400_000;
/** Los avisos sobre movimientos miran solo lo reciente: lo viejo ya se revisó. */
const RECIENTE = 45 * DIA;

const fechaCorta = (epoch: number) =>
  new Date(epoch).toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', '');

export function calcularAvisos(d: {
  transactions: Transaction[];
  accounts: Account[];
  adjustments: Adjustment[];
  jars: Jar[];
  recurring: Recurring[];
  categorias: Category[];
  entidades: Entity[];
  moneda: string;
  descartados?: Set<string>;
  ahora?: number;
}): Aviso[] {
  const ahora = d.ahora ?? Date.now();
  const $ = (minor: number) => formatMonto(Math.abs(minor), d.moneda);
  const out: Aviso[] = [];
  const mes = claveMes(ahora);

  // 1. Jarras en rojo: salió más de lo que entró.
  for (const j of d.jars) {
    if (j.balanceMinor < 0) {
      out.push({
        // Por mes: descartar un rojo de noviembre no puede callar uno de enero.
        clave: `jarra-roja:${j.id}:${mes}`, nivel: 'rojo', codigos: [],
        texto: `La jarra ${j.name} está en −${$(j.balanceMinor)}.`,
      });
    }
  }

  // 2. Pagos habituales que quedaron pendientes.
  for (const r of d.recurring) {
    if (!r.active || r.esperandoDesde === null) continue;
    out.push({
      clave: `pendiente:${r.id}:${r.esperandoDesde}`, nivel: 'ambar', codigos: [],
      texto: `${r.name} quedó pendiente desde el ${fechaCorta(r.esperandoDesde)}.`,
    });
  }

  // 3. El mes contra lo normal, en total y por categoría.
  const ind = indicadoresDelMes(d.transactions, d.transactions, d.accounts, d.adjustments, mes, ahora);
  if (ind.variacionGasto !== null && ind.variacionGasto > 0.25 && ind.gastoNormalMinor) {
    out.push({
      clave: `gasto-alto:${mes}`, nivel: 'ambar', codigos: [],
      texto: `Este mes van gastando ${Math.round(ind.variacionGasto * 100)}% más que lo normal (${$(ind.gastoMinor)} contra ${$(ind.gastoNormalMinor)}).`,
    });
  }
  const [ini, fin] = rangoMes(mes);
  const porCat = new Map<string, { ahora: number; antes: number[] }>();
  for (const t of d.transactions) {
    if (t.type !== TxType.GASTO || !t.categoryId) continue;
    const k = claveMes(t.date);
    const c = porCat.get(t.categoryId) ?? { ahora: 0, antes: [0, 0, 0] };
    if (t.date >= ini && t.date <= fin) c.ahora += t.amountMinor;
    for (let i = 1; i <= 3; i++) if (k === moverClaveMes(mes, -i)) c.antes[i - 1] += t.amountMinor;
    porCat.set(t.categoryId, c);
  }
  // Solo las dos que más se pasaron, y con al menos $100 en el mes: seis
  // avisos de categorías tapaban a los que importan.
  [...porCat]
    .map(([id, c]) => ({ id, ahora: c.ahora, normal: c.antes.reduce((x, y) => x + y, 0) / 3 }))
    .filter((c) => c.ahora >= 10_000 && c.ahora > 2 * c.normal)
    .sort((x, y) => (y.ahora - y.normal) - (x.ahora - x.normal))
    .slice(0, 2)
    .forEach((c) => {
      const nombre = d.categorias.find((x) => x.id === c.id)?.name ?? 'Una categoría';
      out.push({
        clave: `categoria-alta:${c.id}:${mes}`, nivel: 'info', codigos: [],
        texto: `${nombre}: ${$(c.ahora)} este mes, lo normal es ${$(Math.round(c.normal))}.`,
      });
    });

  // 4. Posibles duplicados: mismo monto, misma cuenta, mismo tipo, mismo día.
  const recientes = d.transactions.filter((t) => ahora - t.createdAt <= RECIENTE);
  const vistos = new Set<string>();
  for (const a of recientes) {
    for (const b of d.transactions) {
      // Sin depender del orden de los ids: el par se arma desde el reciente,
      // y el `vistos` de abajo evita contarlo dos veces si los dos lo son.
      if (a.id === b.id || a.type !== b.type || a.amountMinor !== b.amountMinor) continue;
      if (a.accountId !== b.accountId || Math.abs(a.date - b.date) > DIA) continue;
      // Misma descripción: dos suscripciones distintas del mismo precio el
      // mismo día no son un duplicado.
      if (a.description.trim().toLowerCase() !== b.description.trim().toLowerCase()) continue;
      // Cargado dos veces seguidas: el doble toque. Dos pasajes del mismo
      // precio o dos cobros diarios de publicidad, cargados con horas de
      // diferencia, son gastos de verdad. Y por menos de $3 no vale avisar.
      if (a.amountMinor < 300 || Math.abs(a.createdAt - b.createdAt) > 15 * 60_000) continue;
      if (a.type === TxType.TRANSFERENCIA && a.destAccountId !== b.destAccountId) continue;
      const clave = `duplicado:${[a.id, b.id].sort().join(':')}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      out.push({
        clave, nivel: 'ambar', codigos: [a.code, b.code].filter(Boolean),
        texto: `«${a.description}» por ${$(a.amountMinor)} aparece dos veces el ${fechaCorta(a.date)}.`,
      });
    }
  }

  // 5. Fechas raras: cargado hace poco con fecha de otro año o muy vieja.
  for (const t of recientes) {
    const otroAnio = new Date(t.date).getFullYear() !== new Date(t.createdAt).getFullYear();
    if (otroAnio || t.createdAt - t.date > 90 * DIA || t.date - t.createdAt > 7 * DIA) {
      out.push({
        clave: `fecha-rara:${t.id}`, nivel: 'ambar', codigos: t.code ? [t.code] : [],
        texto: `«${t.description}» tiene fecha ${new Date(t.date).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })}.`,
      });
    }
  }

  // 6. Plata que parece haber pasado de una economía a otra cargada como
  //    ingreso en una y gasto en otra: infla los dos lados del mes.
  const indice = indexarCategorias(d.categorias);
  const nombreEco = (id: string | null) => d.entidades.find((e) => e.id === id)?.name ?? 'sin economía';
  for (const a of recientes) {
    if (a.type !== TxType.INGRESO) continue;
    for (const b of d.transactions) {
      if (b.type !== TxType.GASTO || b.amountMinor !== a.amountMinor) continue;
      if (Math.abs(a.date - b.date) > DIA) continue;
      const ea = entidadDe(a, indice);
      const eb = entidadDe(b, indice);
      if (ea === eb) continue;
      out.push({
        clave: `cruce:${[a.id, b.id].sort().join(':')}`, nivel: 'info',
        codigos: [a.code, b.code].filter(Boolean),
        texto: `«${a.description}»: +${$(a.amountMinor)} en ${nombreEco(ea)} y −${$(b.amountMinor)} en ${nombreEco(eb)} el mismo día. Si fue la misma plata, infla lo que entró y lo que salió.`,
      });
    }
  }

  // 7. Correcciones de saldo este mes.
  if (ind.diferenciasBancoMinor !== 0) {
    out.push({
      clave: `banco:${mes}:${ind.diferenciasBancoMinor}`, nivel: 'info', codigos: [],
      texto: `Este mes las correcciones de saldo (cuentas igualadas a mano con el banco) suman ${ind.diferenciasBancoMinor < 0 ? '−' : '+'}${$(ind.diferenciasBancoMinor)}.`,
    });
  }

  const orden = { rojo: 0, ambar: 1, info: 2 };
  return out
    .filter((a) => !d.descartados?.has(a.clave))
    .sort((a, b) => orden[a.nivel] - orden[b.nivel]);
}
