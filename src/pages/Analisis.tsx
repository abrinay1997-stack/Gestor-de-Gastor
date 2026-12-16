/**
 * Graficos y tendencias.
 *
 * Recharts se carga aparte (ver manualChunks en vite.config.ts): es la
 * dependencia mas pesada y no tiene sentido descargarla al abrir la app si
 * esta pantalla se visita de vez en cuando.
 */

import { useMemo, useState } from 'react';
import {
  Area, AreaChart, Bar, BarChart, Cell, Pie, PieChart,
  ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { useStore } from '../store/store.tsx';
import { formatMonto } from '@shared/money';
import {
  balancePorMes, claveMes, filtrarPorEntidad, porCategoria, porPersona,
  resumir, transaccionesDelMes,
} from '@shared/domain';
import { dentroDe, periodoMes, type Periodo } from '@shared/periodo';
import { cn, moverMes } from '../lib/utils.ts';
import { Tarjeta, Vacio } from '../components/ui/base.tsx';
import { SelectorPeriodo } from '../components/ui/periodo.tsx';
import { GraficoPatrimonio, TarjetaCadaUno } from '../components/patrimonio/CambioPatrimonio.tsx';
import { BotonCierre, TarjetaComoVa, TarjetaEconomias } from '../components/estadisticas/Contable.tsx';
import { decimalesDe } from '@shared/money';
import { TarjetaCategoriasContraAnterior, TarjetaJarrasEstadistica } from '../components/estadisticas/Comparar.tsx';
import { MontoAnimado } from '../components/ui/numero.tsx';

/**
 * Recharts entrega el valor como number | string | array, asi que se
 * normaliza antes de formatear en vez de asumir que siempre es un numero.
 */
const formatearEje = (v: unknown, moneda: string, decimales: number): string => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? formatMonto(Math.round(n * 10 ** decimales), moneda) : '';
};

export function Analisis() {
  const {
    transactions: todos, categories, categoriasTodas, entidadActiva, members,
    household,
  } = useStore();
  const moneda = household?.currency ?? 'USD';
  const decimales = decimalesDe(moneda);

  const [periodo, setPeriodo] = useState<Periodo>(() => periodoMes(Date.now()));

  // Los dos graficos de abajo son mes a mes por definicion: no siguen al rango,
  // siguen al mes donde termina. Cortar una barra mensual por la mitad de un
  // rango daria una tendencia que no existe.
  const mes = claveMes(Math.min(periodo.hasta, Date.now()));

  // Todo lo de abajo respeta la entidad elegida. En "Todo" no filtra nada,
  // que es la vista consolidada.
  const transactions = useMemo(
    () => filtrarPorEntidad(todos, categoriasTodas, entidadActiva),
    [todos, categoriasTodas, entidadActiva],
  );

  const delMes = useMemo(
    () => transactions.filter((t) => dentroDe(t.date, periodo)),
    [transactions, periodo],
  );
  const resumen = useMemo(() => resumir(delMes), [delMes]);

  /*
   * La torta, con cada categoria en su porcion y su color.
   *
   * Antes juntaba todo lo que pasaba de cinco en «Otros»; ellos quieren ver en
   * que se fue cada dolar, asi que ya no se agrupa nada. La leyenda de abajo
   * lista todas, en el mismo orden que la torta.
   */
  const torta = useMemo(() => {
    const todas = porCategoria(delMes, categories, 'gasto')
      .filter((x) => x.totalMinor > 0)
      .map((x) => ({
        nombre: x.category?.name ?? 'Sin categoría',
        valor: x.totalMinor / 10 ** decimales,
        minor: x.totalMinor,
        color: x.category?.color ?? '#64748b',
      }));

    return todas;
  }, [delMes, categories, decimales]);

  /** Ultimos 6 meses de ingresos contra gastos. */
  const tendencia = useMemo(() => {
    const meses: string[] = [];
    for (let i = 5; i >= 0; i--) meses.push(moverMes(mes, -i));

    return meses.map((m) => {
      const r = resumir(transaccionesDelMes(transactions, m));
      return {
        mes: new Date(`${m}-02`).toLocaleDateString('es', { month: 'short' }),
        Ingresos: r.ingresoMinor / 10 ** decimales,
        Gastos: r.gastoMinor / 10 ** decimales,
      };
    });
  }, [transactions, mes, decimales]);

  /**
   * Balance mes a mes del ultimo año, con su acumulado.
   *
   * El balance de un mes dice si ese mes se cerro en positivo; el acumulado
   * dice a donde va la cosa. Un mes malo suelto no significa nada, una linea
   * acumulada que baja sostenido si.
   */
  const balances = useMemo(() => {
    const meses: string[] = [];
    for (let i = 11; i >= 0; i--) meses.push(moverMes(mes, -i));

    const filas = balancePorMes(transactions, meses).map(({ periodo, resumen: r, acumuladoMinor }) => ({
      mes: new Date(`${periodo}-02`).toLocaleDateString('es', { month: 'short' }),
      periodo,
      Balance: r.flujoMinor / 10 ** decimales,
      Acumulado: acumuladoMinor / 10 ** decimales,
    }));
    // Los meses de antes de empezar a registrar son ceros que solo ocupan lugar.
    const desde = filas.findIndex((f) => f.Balance !== 0);
    return desde > 0 ? filas.slice(desde) : filas;
  }, [transactions, mes, decimales]);

  const mesesConDatos = balances.filter((b) => b.Balance !== 0).length;
  const mejor = balances.reduce((a, b) => (b.Balance > a.Balance ? b : a), balances[0]);
  const peor = balances.reduce((a, b) => (b.Balance < a.Balance ? b : a), balances[0]);

  const personas = useMemo(() => porPersona(delMes, members), [delMes, members]);

  const hayDatos = delMes.length > 0;

  // Las economías se comparan entre sí, así que van sin filtrar por la elegida.
  const delMesTodas = useMemo(() => todos.filter((t) => dentroDe(t.date, periodo)), [todos, periodo]);

  const tarjetaCategorias = torta.length > 0 && (
    <Tarjeta borde={5}>
      <h2 className="t-seccion font-semibold txt mb-3.5">Gastos por categoría</h2>
      <div className="h-56 relative">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={torta}
              dataKey="valor"
              nameKey="nombre"
              innerRadius="58%"
              outerRadius="82%"
              paddingAngle={2}
              strokeWidth={0}
            >
              {torta.map((d) => <Cell key={d.nombre} fill={d.color} />)}
            </Pie>
            <Tooltip formatter={(v) => formatearEje(v, moneda, decimales)} contentStyle={estiloTooltip} />
          </PieChart>
        </ResponsiveContainer>
        {/* El total en el hueco: la torta se lee sola sin bajar a la lista. */}
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="t-nota txt-3">Salió</span>
          <span className="t-fila font-semibold tabular txt">
            {formatMonto(resumen.gastoMinor, moneda, { compacto: true })}
          </span>
        </div>
      </div>

      <div className="space-y-2 mt-2">
        {torta.map((d) => (
          <div key={d.nombre} className="flex items-center gap-2.5 t-fila">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.color }} />
            <span className="flex-1 txt-2 truncate">{d.nombre}</span>
            <span className="tabular txt shrink-0"><MontoAnimado minor={d.minor} moneda={moneda} /></span>
            <span className="tabular txt-3 t-nota w-10 text-right shrink-0">
              {resumen.gastoMinor > 0 ? Math.round((d.minor / resumen.gastoMinor) * 100) : 0}%
            </span>
          </div>
        ))}
      </div>
    </Tarjeta>
  );

  // Promedios de los meses con movimientos, para leer el gráfico de seis meses.
  const conMovs = tendencia.filter((t) => t.Ingresos > 0 || t.Gastos > 0);
  const promedio = (k: 'Ingresos' | 'Gastos') =>
    conMovs.length ? Math.round((conMovs.reduce((a, t) => a + t[k], 0) / conMovs.length) * 10 ** decimales) : 0;

  /*
   * Una sola página, ordenada por importancia: lo que entró y salió, en qué se
   * fue, quién, cómo vienen los meses; después el detalle. El consejero y el
   * objetivo del mes viven en la pantalla del consejero, no acá.
   */
  return (
    <div className="space-y-3">
      <SelectorPeriodo periodo={periodo} alCambiar={setPeriodo} />

      {!hayDatos ? (
        <Tarjeta>
          <Vacio
            icono="chart-pie"
            titulo="Sin datos en este período"
            texto="Cuando registren movimientos vas a ver acá en qué se va la plata y cómo evoluciona mes a mes."
          />
        </Tarjeta>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Tarjeta principal borde={4} emoji={4} className="p-4">
              <p className="t-nota txt-2 mb-1">Entró</p>
              <p className="t-monto font-semibold tabular text-marca-600 dark:text-marca-500">
                <MontoAnimado minor={resumen.ingresoMinor} moneda={moneda} compacto />
              </p>
            </Tarjeta>
            <Tarjeta borde={0} className="p-4">
              <p className="t-nota txt-2 mb-1">Salió</p>
              {/* Neutro, no rojo. Gastar no es un problema: es para lo que esta
                  la plata. El rojo se guarda para lo que si lo es. */}
              <p className="t-monto font-semibold tabular txt">
                <MontoAnimado minor={resumen.gastoMinor} moneda={moneda} compacto />
              </p>
            </Tarjeta>
          </div>

          {tarjetaCategorias}

          {members.length > 1 && (
            <Tarjeta borde={null}>
              <h2 className="t-seccion font-semibold txt mb-3.5">Comparativa</h2>
              <div className="space-y-3">
                {personas.map(({ member, resumen: r }) => (
                  <div key={member.id} className="flex items-center justify-between t-fila">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: member.color }} />
                      <span className="txt truncate">{member.displayName}</span>
                    </div>
                    <div className="flex gap-4 shrink-0 tabular">
                      <span className="text-marca-600 dark:text-marca-500">
                        +{formatMonto(r.ingresoMinor, moneda, { compacto: true })}
                      </span>
                      <span className="txt-2">
                        -{formatMonto(r.gastoMinor, moneda, { compacto: true })}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </Tarjeta>
          )}
        </>
      )}

      {/* Balance mensual: barras que cruzan el cero, verde arriba y rojo
          abajo, con la linea del acumulado encima. */}
      {mesesConDatos > 1 && (
        <Tarjeta borde={3}>
          <h2 className="t-seccion font-semibold txt mb-1">Balance mes a mes</h2>
          <p className="t-nota txt-3 mb-3">Lo que quedó cada mes. La línea azul es el acumulado.</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={balances} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradAcum" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="mes" axisLine={false} tickLine={false}
                  tick={{ fontSize: 10, fill: 'var(--texto-3)' }} interval={0} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--texto-3)' }}
                  tickFormatter={compactoEje} />
                {/* El cero es la referencia que separa un mes bueno de uno malo. */}
                <ReferenceLine y={0} stroke="var(--texto-3)" strokeWidth={1} />
                <Tooltip
                  formatter={(v, n) => [formatearEje(v, moneda, decimales), String(n)]}
                  contentStyle={estiloTooltip}
                  cursor={{ stroke: 'var(--borde)' }}
                />
                <Bar dataKey="Balance" radius={[4, 4, 0, 0]} maxBarSize={22}>
                  {balances.map((b) => (
                    <Cell key={b.periodo} fill={b.Balance >= 0 ? '#10b981' : '#ef4444'} />
                  ))}
                </Bar>
                <Area type="monotone" dataKey="Acumulado" stroke="#3b82f6" strokeWidth={2}
                  fill="url(#gradAcum)" dot={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-2 gap-3 mt-3">
            <div className="superficie-2 rounded-2xl p-3">
              <p className="t-nota txt-3 mb-0.5">Mejor mes</p>
              <p className="t-fila font-semibold tabular text-marca-600 dark:text-marca-500 capitalize">
                {mejor?.mes} · {formatMonto(Math.round((mejor?.Balance ?? 0) * 10 ** decimales), moneda, { compacto: true })}
              </p>
            </div>
            <div className="superficie-2 rounded-2xl p-3">
              <p className="t-nota txt-3 mb-0.5">Peor mes</p>
              {/* El peor mes puede haber cerrado en positivo. Se pinta de
                  rojo solo si de verdad se gasto mas de lo que entro. */}
              <p className={cn(
                't-fila font-semibold tabular capitalize',
                (peor?.Balance ?? 0) < 0 ? 'text-red-500' : 'txt',
              )}>
                {peor?.mes} · {formatMonto(Math.round((peor?.Balance ?? 0) * 10 ** decimales), moneda, { compacto: true })}
              </p>
            </div>
          </div>
        </Tarjeta>
      )}

      {hayDatos && periodo.tipo === 'mes' && <TarjetaComoVa mes={mes} movs={transactions} />}

      {hayDatos && periodo.tipo === 'mes' && <TarjetaCategoriasContraAnterior mes={mes} movs={transactions} />}

      <TarjetaCadaUno periodo={periodo} />

      {entidadActiva === null && <TarjetaEconomias movs={delMesTodas} />}

      <TarjetaJarrasEstadistica />

      <GraficoPatrimonio />

      {conMovs.length > 1 && (
        <Tarjeta borde={null}>
          <div className="flex items-baseline justify-between gap-3 mb-3.5">
            <h2 className="t-seccion font-semibold txt">Últimos 6 meses</h2>
            <div className="flex items-center gap-3 t-nota txt-3 shrink-0">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[#10b981]" />Entró</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[#94a3b8]" />Salió</span>
            </div>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tendencia} margin={{ top: 4, right: 4, left: -18, bottom: 0 }} barGap={3}>
                <XAxis dataKey="mes" axisLine={false} tickLine={false}
                  tick={{ fontSize: 11, fill: 'var(--texto-3)' }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--texto-3)' }}
                  tickFormatter={compactoEje} />
                <Tooltip
                  formatter={(v) => formatearEje(v, moneda, decimales)}
                  contentStyle={estiloTooltip}
                  cursor={{ fill: 'var(--superficie-2)' }}
                />
                <Bar dataKey="Ingresos" name="Entró" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={14} />
                <Bar dataKey="Gastos" name="Salió" fill="#94a3b8" radius={[4, 4, 0, 0]} maxBarSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="t-nota txt-3 tabular mt-3 text-center">
            En promedio entran {formatMonto(promedio('Ingresos'), moneda, { compacto: true })} y
            salen {formatMonto(promedio('Gastos'), moneda, { compacto: true })}
          </p>
        </Tarjeta>
      )}

      {periodo.tipo === 'mes' && <BotonCierre mes={mes} />}
    </div>
  );
}

const estiloTooltip = {
  background: 'var(--superficie)',
  border: '1px solid var(--borde)',
  borderRadius: 12,
  color: 'var(--texto)',
};

const compactoEje = (v: number) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(v);
