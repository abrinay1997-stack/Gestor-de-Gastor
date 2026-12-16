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

import { useMemo } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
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

/** La tarjeta de Estadísticas: el cambio, por qué, de quién, y la evolución. */
export function TarjetaPatrimonio({ periodo }: { periodo: Periodo }) {
  const { household, members } = useStore();
  const moneda = household?.currency ?? 'USD';
  const c = useCambioPatrimonio(periodo);

  if (!c) return null;

  const nombreDe = (owner: string) =>
    owner === 'compartida' ? 'Compartidas' : members.find((m) => m.id === owner)?.displayName ?? 'Sin dueño';

  // Las personas en el orden de siempre, después las compartidas.
  const filas = [
    ...members.map((m) => c.porDueno.find((d) => d.owner === m.id)).filter(Boolean),
    ...c.porDueno.filter((d) => !members.some((m) => m.id === d.owner)),
  ] as CambioPatrimonio['porDueno'];

  const desglose = [
    { etiqueta: 'Ingresos − gastos', minor: c.flujoMinor },
    { etiqueta: 'Correcciones de saldo', minor: c.conciliacionMinor },
    ...(c.otrosMinor !== 0 ? [{ etiqueta: 'Cuentas archivadas', minor: c.otrosMinor }] : []),
  ];

  return (
    <Tarjeta>
      <p className="t-nota txt-2 mb-1">Cuánto creció la plata {enElPeriodo(periodo)}</p>
      <p className={cn(
        't-cifra font-bold tabular tracking-tight',
        c.cambioMinor < 0 ? 'text-red-500' : 'text-marca-600 dark:text-marca-500',
      )}>
        {conSigno(c.cambioMinor, moneda)}
      </p>
      <p className="t-nota txt-3 tabular mt-0.5">
        De <MontoAnimado minor={c.inicioMinor} moneda={moneda} /> a <MontoAnimado minor={c.finMinor} moneda={moneda} />, entre los dos
      </p>

      {/* Por qué no es igual al balance del mes. */}
      <div className="mt-4 rounded-2xl superficie-2 px-3.5 py-1 divide-y divide-[var(--borde)]">
        {desglose.map((d) => (
          <div key={d.etiqueta} className="flex items-center justify-between gap-3 py-2.5">
            <span className="t-nota txt-2">{d.etiqueta}</span>
            <span className={cn('t-fila font-medium tabular', d.minor < 0 ? 'text-red-500' : 'txt')}>
              {conSigno(d.minor, moneda)}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 py-2.5">
          <span className="t-nota txt-3">Transferencias entre ustedes</span>
          <span className="t-nota txt-3">no cambian el total</span>
        </div>
      </div>

      {/* De quién. */}
      <div className="mt-4 space-y-3">
        {filas.map((d) => {
          const m = members.find((x) => x.id === d.owner);
          const cambio = d.finMinor - d.inicioMinor;
          return (
            <div key={d.owner} className="flex items-center gap-3">
              {m ? (
                <Avatar nombre={m.displayName} color={m.color} emoji={m.emoji} foto={m.photo} size={34} />
              ) : (
                <span className="w-[34px] h-[34px] rounded-full superficie-2" />
              )}
              <div className="flex-1 min-w-0">
                <p className="t-fila font-medium txt truncate">{nombreDe(d.owner)}</p>
                <p className="t-nota txt-3 tabular truncate">
                  {formatMonto(d.inicioMinor, moneda)} → {formatMonto(d.finMinor, moneda)}
                </p>
              </div>
              <p className={cn(
                't-fila font-semibold tabular shrink-0',
                cambio < 0 ? 'text-red-500' : 'text-marca-600 dark:text-marca-500',
              )}>
                {conSigno(cambio, moneda)}
              </p>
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
  return (
    <Tarjeta>
      <>
          <h2 className="t-seccion font-semibold txt mb-3">Patrimonio al cierre de cada mes</h2>
          <div className="h-36">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={evolucion} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="relleno-patrimonio" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="mes" axisLine={false} tickLine={false}
                  tick={{ fontSize: 11, fill: 'var(--texto-3)' }} />
                <YAxis axisLine={false} tickLine={false} width={48}
                  tick={{ fontSize: 10, fill: 'var(--texto-3)' }}
                  tickFormatter={(v: number) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(v)} />
                <Tooltip
                  formatter={(v) => formatMonto(Math.round(Number(v) * 10 ** decimales), moneda)}
                  contentStyle={{
                    background: 'var(--superficie)', border: '1px solid var(--borde)',
                    borderRadius: 12, color: 'var(--texto)',
                  }}
                />
                <Area type="monotone" dataKey="Patrimonio" stroke="#10b981" strokeWidth={2}
                  fill="url(#relleno-patrimonio)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
    </Tarjeta>
  );
}
