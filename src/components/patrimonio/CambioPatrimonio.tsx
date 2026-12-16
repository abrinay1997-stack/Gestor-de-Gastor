/**
 * Cuánto creció la plata que tienen: el patrimonio al terminar el período
 * menos el patrimonio al empezarlo.
 *
 * Es la otra mitad de «Balance del mes». Aquel dice cuánto entró y cuánto
 * salió; este dice cuánto más (o menos) tienen. No dan lo mismo porque las
 * conciliaciones con el banco mueven el saldo sin ser un ingreso ni un gasto,
 * y la tarjeta lo explica en vez de dejar dos números que no cierran.
 *
 * Es siempre de los dos y de todas las economías, igual que el patrimonio: las
 * cuentas están mezcladas, no hay una que sea de un negocio.
 */

import { useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../../store/store.tsx';
import { cambioPatrimonio, saldosEn, type CambioPatrimonio } from '@shared/domain';
import { decimalesDe, formatMonto } from '@shared/money';
import { describirPeriodo, periodoMes, type Periodo } from '@shared/periodo';
import { Avatar, Tarjeta } from '../ui/base.tsx';
import { cn } from '../../lib/utils.ts';
import { MontoAnimado } from '../ui/numero.tsx';

/** El cambio del período, o null si no tiene sentido (la vida entera). */
export function useCambioPatrimonio(periodo: Periodo): CambioPatrimonio | null {
  const { accounts, transactions, adjustments } = useStore();
  return useMemo(() => {
    if (periodo.tipo === 'todo' || periodo.desde > Date.now()) return null;
    return cambioPatrimonio(accounts, transactions, adjustments ?? [], periodo.desde, periodo.hasta);
  }, [accounts, transactions, adjustments, periodo]);
}

/** «en noviembre», «en el período». */
function enElPeriodo(periodo: Periodo): string {
  return periodo.tipo === 'mes'
    ? `en ${describirPeriodo(periodo).toLowerCase()}`
    : 'en el período';
}

function conSigno(minor: number, moneda: string): string {
  return `${minor > 0 ? '+' : minor < 0 ? '−' : ''}${formatMonto(Math.abs(minor), moneda)}`;
}

/** La línea de debajo del patrimonio en el Inicio. */
export function LineaCambioPatrimonio({ periodo }: { periodo: Periodo }) {
  const { household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const c = useCambioPatrimonio(periodo);
  if (!c) return null;

  return (
    <p className="t-nota txt-3 text-center mt-1.5 tabular">
      <span className={cn(
        'font-semibold',
        c.cambioMinor < 0 ? 'text-red-500' : 'text-marca-600 dark:text-marca-500',
      )}>
        {conSigno(c.cambioMinor, moneda)}
      </span>
      {' '}{enElPeriodo(periodo)} · desde <MontoAnimado minor={c.inicioMinor} moneda={moneda} />
    </p>
  );
}

/**
 * Cuánto tenía cada uno al empezar el período y cuánto tiene ahora: el
 * crecimiento (o la caída) de la plata personal. El total de los dos ya está
 * debajo del patrimonio en el Inicio.
 */
const CONTRA: Record<Periodo['tipo'], string> = {
  dia: 'contra ayer', semana: 'contra la semana pasada', mes: 'contra el mes pasado',
  anio: 'contra el año pasado', rango: 'desde el inicio', todo: 'desde el inicio',
};

export function TarjetaCadaUno({ periodo }: { periodo: Periodo }) {
  const { household, members } = useStore();
  const moneda = household?.currency ?? 'USD';
  const c = useCambioPatrimonio(periodo);
  if (!c) return null;

  const filas = [
    ...members.map((m) => c.porDueno.find((d) => d.owner === m.id)).filter(Boolean),
    ...c.porDueno.filter((d) => d.owner === 'compartida'),
  ] as CambioPatrimonio['porDueno'];
  if (filas.length === 0) return null;

  return (
    <Tarjeta borde={6}>
      <div className="flex items-baseline justify-between gap-2 mb-3.5">
        <h2 className="t-seccion font-semibold txt">Cada uno</h2>
        <span className="t-nota txt-3">{CONTRA[periodo.tipo]}</span>
      </div>
      <div className="space-y-3.5">
        {filas.map((d) => {
          const m = members.find((x) => x.id === d.owner);
          const cambio = d.finMinor - d.inicioMinor;
          const parte = d.inicioMinor > 0 ? cambio / d.inicioMinor : null;
          return (
            <div key={d.owner} className="flex items-center gap-3">
              {m ? (
                <Avatar nombre={m.displayName} color={m.color} emoji={m.emoji} foto={m.photo} size={34} />
              ) : (
                <span className="w-[34px] h-[34px] rounded-full superficie-2" />
              )}
              <div className="flex-1 min-w-0">
                <p className="t-fila font-medium txt truncate">{m?.displayName ?? 'Compartidas'}</p>
                <p className="t-nota txt-3 tabular truncate">
                  {formatMonto(d.inicioMinor, moneda)} → <MontoAnimado minor={d.finMinor} moneda={moneda} />
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className={cn(
                  't-fila font-semibold tabular',
                  cambio < 0 ? 'text-red-500' : 'text-marca-600 dark:text-marca-500',
                )}>
                  {conSigno(cambio, moneda)}
                </p>
                {parte !== null && (
                  <p className="t-nota txt-3 tabular">{parte > 0 ? '+' : ''}{Math.round(parte * 100)}%</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Tarjeta>
  );
}

/** El patrimonio al cierre de los últimos seis meses, en su propia tarjeta. */
export function GraficoPatrimonio() {
  const { household, accounts, transactions, adjustments } = useStore();
  const [barras, setBarras] = useState(() => {
    try { return localStorage.getItem('patrimonio-barras') === '1'; } catch { return false; }
  });
  const cambiar = (b: boolean) => {
    setBarras(b);
    try { localStorage.setItem('patrimonio-barras', b ? '1' : '0'); } catch { /* sin almacenamiento */ }
  };
  const moneda = household?.currency ?? 'USD';
  const decimales = decimalesDe(moneda);
  // El patrimonio al cierre de los últimos seis meses, sin ir más atrás que
  // la cuenta más vieja: antes de eso no había nada que medir.
  const evolucion = useMemo(() => {
    if (accounts.length === 0) return [];
    const primera = Math.min(...accounts.map((a) => a.createdAt));
    const hoy = Date.now();
    const out: { mes: string; Patrimonio: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(hoy);
      const p = periodoMes(new Date(d.getFullYear(), d.getMonth() - i, 15).getTime());
      if (p.hasta < primera) continue;
      const vivas = accounts.filter((a) => !a.archived);
      const saldos = saldosEn(vivas, transactions, adjustments ?? [], Math.min(p.hasta, hoy));
      const total = [...saldos.values()].reduce((x, y) => x + y, 0);
      out.push({
        mes: new Date(p.desde).toLocaleDateString('es', { month: 'short' }).replace('.', ''),
        Patrimonio: total / 10 ** decimales,
      });
    }
    return out;
  }, [accounts, transactions, adjustments, decimales]);

  if (evolucion.length <= 1) return null;
  const ultimo = evolucion[evolucion.length - 1].Patrimonio;
  // Recharts quiere los ejes como hijos directos del gráfico: van en lista.
  const ejes = [
      <XAxis key="x" dataKey="mes" axisLine={false} tickLine={false}
        tick={{ fontSize: 11, fill: 'var(--texto-3)' }} />,
      <YAxis key="y" axisLine={false} tickLine={false} width={48}
        tick={{ fontSize: 10, fill: 'var(--texto-3)' }}
        tickFormatter={(v: number) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(v)} />,
      <Tooltip
        key="t"
        formatter={(v) => formatMonto(Math.round(Number(v) * 10 ** decimales), moneda)}
        cursor={barras ? { fill: 'var(--superficie-2)' } : { stroke: 'var(--borde)' }}
        contentStyle={{
          background: 'var(--superficie)', border: '1px solid var(--borde)',
          borderRadius: 12, color: 'var(--texto)',
        }}
      />,
  ];
  return (
    <Tarjeta borde={4}>
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 className="t-seccion font-semibold txt">Patrimonio al cierre</h2>
        <p className="t-fila font-semibold tabular txt shrink-0">
          {formatMonto(Math.round(ultimo * 10 ** decimales), moneda, { compacto: true })}
        </p>
      </div>
      {/* Se toca el gráfico para pasar de línea a barras y volver: sin botón
          que haga ruido. */}
      <div
        className="h-36 cursor-pointer select-none"
        role="button"
        tabIndex={0}
        aria-label={barras ? 'Ver como línea' : 'Ver como barras'}
        onClick={() => cambiar(!barras)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cambiar(!barras); } }}
      >
        <ResponsiveContainer width="100%" height="100%">
          {barras ? (
            <BarChart data={evolucion} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
              {ejes}
              <Bar dataKey="Patrimonio" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={26} />
            </BarChart>
          ) : (
            <AreaChart data={evolucion} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id="relleno-patrimonio" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              {ejes}
              <Area type="monotone" dataKey="Patrimonio" stroke="#10b981" strokeWidth={2}
                fill="url(#relleno-patrimonio)" />
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>
    </Tarjeta>
  );
}
