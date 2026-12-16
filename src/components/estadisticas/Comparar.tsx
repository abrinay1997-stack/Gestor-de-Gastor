/**
 * Dos tablas para mirar el mes de un vistazo, sin gráficos:
 *
 *   TarjetaCategoriasContraAnterior  cada categoría, el mes anterior y este
 *   TarjetaJarrasEstadistica         lo que se planeó para cada jarra contra
 *                                    lo que de verdad salió, y cuánto le dura
 */

import { useMemo } from 'react';
import { useStore } from '../../store/store.tsx';
import { moverClaveMes } from '@shared/contable';
import { rangoMes } from '@shared/domain';
import { formatMonto } from '@shared/money';
import { TxType, type Transaction } from '@shared/types';
import { Tarjeta } from '../ui/base.tsx';
import { cn } from '../../lib/utils.ts';
import { nombreMes } from './Contable.tsx';

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const COL = 'w-[4.75rem] shrink-0 text-right tabular';

function porCategoriaDelMes(movs: Transaction[], mes: string, tipo: TxType) {
  const [ini, fin] = rangoMes(mes);
  const out = new Map<string, number>();
  for (const t of movs) {
    if (t.type !== tipo || t.date < ini || t.date > fin) continue;
    const k = t.categoryId ?? '';
    out.set(k, (out.get(k) ?? 0) + t.amountMinor);
  }
  return out;
}

/** Categoría | mes anterior | este mes. Solo las que tienen algún monto. */
export function TarjetaCategoriasContraAnterior({ mes, movs }: { mes: string; movs: Transaction[] }) {
  const { categoriasTodas, household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const antes = moverClaveMes(mes, -1);
  const f = (minor: number) => (minor ? formatMonto(minor, moneda, { compacto: true }) : '—');

  const grupos = useMemo(() => ([
    { titulo: 'Salió', tipo: TxType.GASTO },
    { titulo: 'Entró', tipo: TxType.INGRESO },
  ]).map(({ titulo, tipo }) => {
    const a = porCategoriaDelMes(movs, antes, tipo);
    const b = porCategoriaDelMes(movs, mes, tipo);
    const filas = [...new Set([...a.keys(), ...b.keys()])]
      .map((id) => {
        const c = categoriasTodas.find((x) => x.id === id);
        return { id, nombre: c?.name ?? 'Sin categoría', color: c?.color ?? '#94a3b8', antes: a.get(id) ?? 0, ahora: b.get(id) ?? 0 };
      })
      .sort((x, y) => y.ahora - x.ahora || y.antes - x.antes);
    const total = (k: 'antes' | 'ahora') => filas.reduce((s, x) => s + x[k], 0);
    return { titulo, tipo, filas, totalAntes: total('antes'), totalAhora: total('ahora') };
  }).filter((g) => g.filas.length > 0), [movs, mes, antes, categoriasTodas]);

  if (grupos.length === 0) return null;

  return (
    <Tarjeta>
      <div className="flex items-baseline gap-2 mb-2">
        <h2 className="flex-1 min-w-0 t-seccion font-semibold txt truncate">Categorías</h2>
        <span className={cn(COL, 't-nota txt-3')}>{capital(nombreMes(antes))}</span>
        <span className={cn(COL, 't-nota txt-2 font-medium')}>{capital(nombreMes(mes))}</span>
      </div>
      {grupos.map((g) => (
        <div key={g.titulo} className="mt-2 first:mt-0">
          <div className="divide-y divide-[var(--borde)]">
            {g.filas.map((x) => {
              // Solo se marca lo que se gastó bastante más: subir $3 no es noticia.
              const subio = g.tipo === TxType.GASTO && x.antes > 0 && x.ahora > x.antes * 1.2;
              return (
                <div key={x.id} className="flex items-center gap-2 py-2 t-nota">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: x.color }} />
                  <span className="flex-1 min-w-0 truncate txt-2">{x.nombre}</span>
                  <span className={cn(COL, 'txt-3')}>{f(x.antes)}</span>
                  <span className={cn(COL, subio ? 'text-red-500' : 'txt')}>{f(x.ahora)}</span>
                </div>
              );
            })}
            <div className="flex items-center gap-2 py-2 t-nota font-semibold">
              <span className="flex-1 min-w-0 truncate txt">{g.titulo}</span>
              <span className={cn(COL, 'txt-3')}>{f(g.totalAntes)}</span>
              <span className={cn(COL, 'txt')}>{f(g.totalAhora)}</span>
            </div>
          </div>
        </div>
      ))}
    </Tarjeta>
  );
}

/**
 * Para cada jarra: qué parte de lo que entra se planeó darle, qué parte de
 * lo que salió de las jarras salió de ella este mes, y cuántos días le dura
 * lo que tiene al ritmo de los últimos 30.
 */
export function TarjetaJarrasEstadistica({ mes }: { mes: string }) {
  const { jars, imputaciones, transactions, entities, entidadActiva } = useStore();

  const grupos = useMemo(() => {
    const fecha = new Map(transactions.map((t) => [t.id, t.date]));
    const [ini, fin] = rangoMes(mes);
    const hace30 = Date.now() - 30 * 86_400_000;
    const salioMes = new Map<string, number>();
    const salio30 = new Map<string, number>();
    for (const i of imputaciones) {
      if (i.amountMinor >= 0) continue;
      const d = fecha.get(i.txId);
      if (d === undefined) continue;
      if (d >= ini && d <= fin) salioMes.set(i.jarId, (salioMes.get(i.jarId) ?? 0) - i.amountMinor);
      if (d >= hace30) salio30.set(i.jarId, (salio30.get(i.jarId) ?? 0) - i.amountMinor);
    }
    const lista = entidadActiva ? entities.filter((e) => e.id === entidadActiva) : entities;
    return lista.map((e) => {
      const deEsta = jars.filter((j) => j.entityId === e.id && (j.percentageBp > 0 || j.balanceMinor !== 0))
        .sort((a, b) => a.displayOrder - b.displayOrder);
      const totalSalio = deEsta.reduce((s, j) => s + (salioMes.get(j.id) ?? 0), 0);
      return {
        economia: e,
        filas: deEsta.map((j) => {
          const porDia = (salio30.get(j.id) ?? 0) / 30;
          return {
            jarra: j,
            plan: j.percentageBp / 10_000,
            real: totalSalio > 0 ? (salioMes.get(j.id) ?? 0) / totalSalio : 0,
            dias: porDia > 0 && j.balanceMinor > 0 ? Math.floor(j.balanceMinor / porDia) : null,
          };
        }),
      };
    }).filter((g) => g.filas.length > 0);
  }, [jars, imputaciones, transactions, entities, entidadActiva, mes]);

  if (grupos.length === 0) return null;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const C = 'w-[3.25rem] shrink-0 text-right tabular';

  return (
    <Tarjeta>
      <div className="flex items-baseline gap-2 mb-2">
        <h2 className="flex-1 min-w-0 t-seccion font-semibold txt truncate">Jarras</h2>
        <span className={cn(C, 't-nota txt-3')}>Plan</span>
        <span className={cn(C, 't-nota txt-3')}>Real</span>
        <span className={cn(C, 'w-[4rem] t-nota txt-3')}>Le dura</span>
      </div>
      {grupos.map((g) => (
        <div key={g.economia.id} className="mt-3 first:mt-0">
          {grupos.length > 1 && (
            <p className="t-nota txt-3 uppercase tracking-wide font-semibold mb-0.5">{g.economia.name}</p>
          )}
          <div className="divide-y divide-[var(--borde)]">
            {g.filas.map(({ jarra, plan, real, dias }) => (
              <div key={jarra.id} className="flex items-center gap-2 py-2 t-nota">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: jarra.color }} />
                <span className="flex-1 min-w-0 truncate txt-2">{jarra.name}</span>
                <span className={cn(C, 'txt-3')}>{plan ? pct(plan) : '—'}</span>
                {/* Rojo cuando se llevó bastante más de lo que se le dio. */}
                <span className={cn(C, real - plan > 0.1 ? 'text-red-500' : 'txt')}>{real ? pct(real) : '—'}</span>
                <span className={cn(C, 'w-[4rem]', dias !== null && dias < 7 ? 'text-red-500' : 'txt')}>
                  {dias === null ? '—' : dias > 365 ? '+1 año' : `${dias} ${dias === 1 ? 'día' : 'días'}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Tarjeta>
  );
}
