/**
 * Los números de un contador, para dos personas que no lo son.
 *
 * Cuatro piezas, todas calculadas con lo que ya se registra (ver
 * shared/contable.ts): cómo va el mes contra lo normal, el resultado de cada
 * economía, lo que tienen y lo que deben, y el cierre del mes que junta todo.
 *
 * Regla de esta pantalla: cada etiqueta tiene que entenderse sola. Sin
 * párrafos que expliquen, sin palabras de contador.
 */

import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.ts';
import { useStore } from '../../store/store.tsx';
import {
  balanceGeneral, indicadoresDelMes, primerMes, resultadosPorEconomia,
  type ResultadoEconomia,
} from '@shared/contable';
import { cambioPatrimonio, claveMes, porCategoria, rangoMes, resumir } from '@shared/domain';
import { formatMonto } from '@shared/money';
import { TxType, type Transaction } from '@shared/types';
import { Ficha, Hoja, Icono, Tarjeta } from '../ui/base.tsx';
import { cn } from '../../lib/utils.ts';
import { MontoAnimado } from '../ui/numero.tsx';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const conSigno = (minor: number, moneda: string) =>
  `${minor > 0 ? '+' : minor < 0 ? '−' : ''}${formatMonto(Math.abs(minor), moneda)}`;
const colorDe = (minor: number) =>
  minor < 0 ? 'text-red-500' : minor > 0 ? 'text-marca-600 dark:text-marca-500' : 'txt';

/** «noviembre» */
export function nombreMes(mes: string): string {
  const [y, m] = mes.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('es', { month: 'long' });
}

const esMesActual = (mes: string) => mes === claveMes(Date.now());

/** Una fila etiqueta → valor, el ladrillo de todas las tarjetas de acá. */
function Fila({ etiqueta, valor, detalle, color, fuerte }: {
  etiqueta: string; valor: React.ReactNode; detalle?: string; color?: string; fuerte?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2.5">
      <span className={cn('t-fila min-w-0', fuerte ? 'font-semibold txt' : 'txt-2')}>{etiqueta}</span>
      <span className="text-right shrink-0">
        <span className={cn('t-fila tabular', fuerte ? 'font-semibold' : 'font-medium', color ?? 'txt')}>
          {valor}
        </span>
        {detalle && <span className="block t-nota txt-3 tabular">{detalle}</span>}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. Cómo va el mes
// ---------------------------------------------------------------------------

export function TarjetaIndicadores({ mes, movs }: { mes: string; movs: Transaction[] }) {
  const { transactions, accounts, adjustments, household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const i = useMemo(
    () => indicadoresDelMes(movs, transactions, accounts, adjustments ?? [], mes),
    [movs, transactions, accounts, adjustments, mes],
  );

  const filas: { etiqueta: string; valor: string; detalle?: string; color?: string }[] = [];
  if (i.variacionGasto !== null && i.gastoNormalMinor !== null) {
    filas.push({
      etiqueta: 'Gasto contra un mes normal',
      valor: `${i.variacionGasto > 0 ? '+' : ''}${pct(i.variacionGasto)}`,
      detalle: `lo normal ${formatMonto(i.gastoNormalMinor, moneda, { compacto: true })}`,
      color: i.variacionGasto > 0.1 ? 'text-red-500' : i.variacionGasto < -0.1 ? 'text-marca-600 dark:text-marca-500' : undefined,
    });
  }
  if (i.tasaAhorro !== null) {
    filas.push({
      etiqueta: 'Se quedaron con',
      valor: `${pct(i.tasaAhorro)} de lo que entró`,
      color: i.tasaAhorro < 0 ? 'text-red-500' : undefined,
    });
  }
  if (i.ingresoFijo !== null) filas.push({ etiqueta: 'Ingresos fijos', valor: `${pct(i.ingresoFijo)} de lo que entró` });
  if (i.mayorIngreso) filas.push({ etiqueta: 'Mayor ingreso', valor: `${i.mayorIngreso.nombre} · ${pct(i.mayorIngreso.parte)}` });
  if (i.gastoFijoSobreIngreso !== null) {
    filas.push({ etiqueta: 'Gastos fijos', valor: `${pct(i.gastoFijoSobreIngreso)} de lo que entró` });
  }
  if (i.mesesDeColchon !== null) {
    const m = Math.max(0, i.mesesDeColchon);
    filas.push({
      etiqueta: 'La plata alcanza para',
      valor: `${m.toLocaleString('es', { maximumFractionDigits: 1 })} ${m === 1 ? 'mes' : 'meses'}`,
      color: m < 1 ? 'text-red-500' : undefined,
    });
  }
  filas.push({
    etiqueta: 'Correcciones de saldo',
    valor: conSigno(i.diferenciasBancoMinor, moneda),
    color: i.diferenciasBancoMinor !== 0 ? 'text-amber-600 dark:text-amber-500' : undefined,
  });

  return (
    <Tarjeta>
      <h2 className="t-seccion font-semibold txt mb-1">
        {esMesActual(mes) ? 'Cómo va el mes' : `Cómo fue ${nombreMes(mes)}`}
      </h2>
      <div className="divide-y divide-[var(--borde)]">
        {filas.map((f) => <Fila key={f.etiqueta} {...f} />)}
      </div>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------------------
// 2 y 3. El resultado de cada economía
// ---------------------------------------------------------------------------

/** Barritas de los últimos meses: arriba en verde lo que quedó, abajo en rojo. */
function Historial({ historial }: { historial: ResultadoEconomia['historial'] }) {
  const max = Math.max(1, ...historial.map((h) => Math.abs(h.resultadoMinor)));
  return (
    <div className="flex items-end gap-1.5 mt-3">
      {historial.map((h) => {
        const alto = Math.max(2, Math.round((Math.abs(h.resultadoMinor) / max) * 22));
        return (
          <div key={h.mes} className="flex-1 flex flex-col items-center gap-1">
            <div className="h-[46px] w-full flex flex-col justify-center">
              <div className="h-[23px] flex items-end">
                {h.resultadoMinor > 0 && (
                  <div className="w-full rounded-t bg-marca-600 dark:bg-marca-500" style={{ height: alto }} />
                )}
              </div>
              <div className="h-px superficie-2" />
              <div className="h-[22px] flex items-start">
                {h.resultadoMinor < 0 && (
                  <div className="w-full rounded-b bg-red-500" style={{ height: alto }} />
                )}
              </div>
            </div>
            <span className="text-[10px] txt-3 capitalize">{nombreMes(h.mes).slice(0, 3)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function TarjetaResultados({ mes, movs }: { mes: string; movs: Transaction[] }) {
  const { categoriasTodas, entities, accounts, household } = useStore();
  const moneda = household?.currency ?? 'USD';

  const resultados = useMemo(() => {
    const orden = new Map(entities.map((e) => [e.id, e.displayOrder]));
    return resultadosPorEconomia(movs, categoriasTodas, mes, 6, primerMes(accounts))
      .filter((r) => r.ingresoMinor > 0 || r.gastoFijoMinor > 0 || r.gastoVariableMinor > 0
        || r.historial.some((h) => h.resultadoMinor !== 0))
      .sort((a, b) => (orden.get(a.entityId ?? '') ?? 99) - (orden.get(b.entityId ?? '') ?? 99));
  }, [movs, categoriasTodas, entities, accounts, mes]);

  if (resultados.length === 0) return null;
  const total = resultados.reduce((s, r) => s + r.resultadoMinor, 0);

  return (
    <Tarjeta>
      <h2 className="t-seccion font-semibold txt mb-3.5">Resultado de cada economía</h2>
      <div className="space-y-3">
        {resultados.map((r) => {
          const e = entities.find((x) => x.id === r.entityId);
          const negocio = e?.kind === 'negocio';
          return (
            <div key={r.entityId ?? 'sin'} className="rounded-2xl superficie-2 p-3.5">
              <div className="flex items-center gap-3">
                <Ficha color={e?.color ?? '#64748b'} icono={e?.icon ?? 'circle-help'} size={36} />
                <p className="flex-1 min-w-0 t-fila font-semibold txt truncate">{e?.name ?? 'Sin economía'}</p>
                <p className={cn('t-fila font-semibold tabular shrink-0', colorDe(r.resultadoMinor))}>
                  {conSigno(r.resultadoMinor, moneda)}
                </p>
              </div>

              <div className="mt-2 divide-y divide-[var(--borde)]">
                <Fila etiqueta="Entró" valor={<MontoAnimado minor={r.ingresoMinor} moneda={moneda} />} />
                <Fila etiqueta="Gastos fijos" valor={<MontoAnimado minor={r.gastoFijoMinor} moneda={moneda} />} />
                <Fila etiqueta="Gastos variables" valor={<MontoAnimado minor={r.gastoVariableMinor} moneda={moneda} />} />
                <Fila
                  etiqueta="Quedó"
                  valor={conSigno(r.resultadoMinor, moneda)}
                  color={colorDe(r.resultadoMinor)}
                  fuerte
                />
                <Fila etiqueta="Margen" valor={r.margen === null ? '—' : pct(r.margen)} />
                {/* Las cuentas son de los dos: lo que un negocio pierde lo
                    pone la casa, y lo que gana se lo da. */}
                {negocio && r.resultadoMinor < 0 && (
                  <Fila etiqueta="La casa le puso" valor={<MontoAnimado minor={-r.resultadoMinor} moneda={moneda} />} />
                )}
                {negocio && r.resultadoMinor > 0 && (
                  <Fila etiqueta="Le dio a la casa" valor={<MontoAnimado minor={r.resultadoMinor} moneda={moneda} />} />
                )}
              </div>

              {r.historial.length > 1 && <Historial historial={r.historial} />}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3 px-1">
        <span className="t-fila font-semibold txt">Total</span>
        <span className={cn('t-fila font-semibold tabular', colorDe(total))}>{conSigno(total, moneda)}</span>
      </div>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------------------
// 4. Lo que tienen y lo que deben
// ---------------------------------------------------------------------------

export function TarjetaBalance({ fecha }: { fecha: number }) {
  const { accounts, transactions, adjustments, household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const b = useMemo(
    () => balanceGeneral(accounts, transactions, adjustments ?? [], Math.min(fecha, Date.now())),
    [accounts, transactions, adjustments, fecha],
  );

  return (
    <Tarjeta>
      <h2 className="t-seccion font-semibold txt mb-1">Lo que tienen y lo que deben</h2>
      <div className="divide-y divide-[var(--borde)]">
        <Fila etiqueta="Efectivo y bancos" valor={<MontoAnimado minor={b.disponibleMinor} moneda={moneda} />} />
        <Fila etiqueta="Ahorros" valor={<MontoAnimado minor={b.ahorroMinor} moneda={moneda} />} />
        <Fila etiqueta="Les deben" valor={<MontoAnimado minor={b.lesDebenMinor} moneda={moneda} />} />
        {b.lesDeben.map((x) => (
          <Fila key={x.account.id} etiqueta={`· ${x.account.name}`} valor={formatMonto(x.saldoMinor, moneda)} />
        ))}
        <Fila
          etiqueta="Deben"
          valor={b.debenMinor > 0 ? `−${formatMonto(b.debenMinor, moneda)}` : formatMonto(0, moneda)}
          color={b.debenMinor > 0 ? 'text-red-500' : undefined}
        />
        {b.deben.map((x) => (
          <Fila key={x.account.id} etiqueta={`· ${x.account.name}`} valor={formatMonto(x.saldoMinor, moneda)} />
        ))}
        <Fila etiqueta="Patrimonio" valor={<MontoAnimado minor={b.patrimonioMinor} moneda={moneda} />} fuerte />
      </div>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------------------
// 5. El cierre del mes
// ---------------------------------------------------------------------------

/** La fila que abre el cierre. Solo para un mes que ya empezó. */
export function BotonCierre({ mes }: { mes: string }) {
  const [abierto, setAbierto] = useState(false);
  const titulo = `Cierre de ${nombreMes(mes)}`;
  return (
    <>
      <button
        onClick={() => setAbierto(true)}
        className="w-full superficie borde border rounded-3xl px-5 min-h-14 flex items-center gap-3 shadow-[var(--shadow-tarjeta)] active:opacity-70"
      >
        <Icono nombre="book-open" size={19} className="txt-2" />
        <span className="flex-1 text-left t-fila font-semibold txt">{titulo}</span>
        <Icono nombre="chevron-right" size={18} className="txt-3" />
      </button>
      <Hoja abierta={abierto} alCerrar={() => setAbierto(false)} titulo={titulo}>
        {abierto && <Cierre mes={mes} />}
      </Hoja>
    </>
  );
}

function Cierre({ mes }: { mes: string }) {
  const { transactions, accounts, adjustments, categoriasTodas, entities, household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const [ini, fin] = rangoMes(mes);

  const delMes = useMemo(
    () => transactions.filter((t) => t.date >= ini && t.date <= fin),
    [transactions, ini, fin],
  );
  const r = resumir(delMes);
  const c = useMemo(
    () => cambioPatrimonio(accounts, transactions, adjustments ?? [], ini, fin),
    [accounts, transactions, adjustments, ini, fin],
  );
  const categorias = useMemo(() => porCategoria(delMes, categoriasTodas, 'gasto'), [delMes, categoriasTodas]);
  const mayores = useMemo(
    () => delMes.filter((t) => t.type === TxType.GASTO).sort((a, b) => b.amountMinor - a.amountMinor).slice(0, 5),
    [delMes],
  );

  return (
    <div className="space-y-3 pb-6">
      <ComentarioCierre mes={mes} />
      <Tarjeta>
        <h2 className="t-seccion font-semibold txt mb-1">Resumen</h2>
        <div className="divide-y divide-[var(--borde)]">
          <Fila etiqueta="Empezaron con" valor={<MontoAnimado minor={c.inicioMinor} moneda={moneda} />} />
          <Fila etiqueta="Entró" valor={`+${formatMonto(r.ingresoMinor, moneda)}`} color="text-marca-600 dark:text-marca-500" />
          <Fila etiqueta="Salió" valor={`−${formatMonto(r.gastoMinor, moneda)}`} />
          <Fila etiqueta="Correcciones de saldo" valor={conSigno(c.conciliacionMinor, moneda)} />
          {c.otrosMinor !== 0 && <Fila etiqueta="Cuentas archivadas" valor={conSigno(c.otrosMinor, moneda)} />}
          <Fila etiqueta="Terminaron con" valor={<MontoAnimado minor={c.finMinor} moneda={moneda} />} fuerte />
          <Fila etiqueta="Creció" valor={conSigno(c.cambioMinor, moneda)} color={colorDe(c.cambioMinor)} fuerte />
        </div>
      </Tarjeta>

      <TarjetaResultados mes={mes} movs={transactions} />
      <TarjetaBalance fecha={fin} />
      <TarjetaIndicadores mes={mes} movs={transactions} />

      {categorias.length > 0 && (
        <Tarjeta>
          <h2 className="t-seccion font-semibold txt mb-1">En qué se fue</h2>
          <div className="divide-y divide-[var(--borde)]">
            {categorias.map((x) => (
              <Fila
                key={x.category?.id ?? 'sin'}
                etiqueta={x.category
                  ? (categorias.filter((y) => y.category?.name === x.category?.name).length > 1
                    ? `${x.category.name} · ${entities.find((e) => e.id === x.category?.entityId)?.name ?? ''}`
                    : x.category.name)
                  : 'Sin categoría'}
                valor={<MontoAnimado minor={x.totalMinor} moneda={moneda} />}
                detalle={r.gastoMinor > 0 ? pct(x.totalMinor / r.gastoMinor) : undefined}
              />
            ))}
          </div>
        </Tarjeta>
      )}

      {mayores.length > 0 && (
        <Tarjeta>
          <h2 className="t-seccion font-semibold txt mb-1">Los gastos más grandes</h2>
          <div className="divide-y divide-[var(--borde)]">
            {mayores.map((t) => (
              <Fila
                key={t.id}
                etiqueta={t.description}
                valor={formatMonto(t.amountMinor, moneda)}
                detalle={new Date(t.date).toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', '')}
              />
            ))}
          </div>
        </Tarjeta>
      )}
    </div>
  );
}

/** Lo que dice el consejero del mes. Se escribe una vez y queda guardado. */
function ComentarioCierre({ mes }: { mes: string }) {
  const [texto, setTexto] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let vigente = true;
    api.consejoCierre(mes)
      .then((r) => { if (vigente) setTexto(r.texto); })
      .catch(() => { if (vigente) setTexto(null); });
    return () => { vigente = false; };
  }, [mes]);
  if (texto === null) return null;
  return (
    <Tarjeta>
      <h2 className="t-seccion font-semibold txt mb-2">Lo que dice el consejero</h2>
      {texto === undefined ? (
        <div className="space-y-2 py-1">
          <div className="h-3.5 rounded superficie-2 w-full animate-pulse" />
          <div className="h-3.5 rounded superficie-2 w-4/5 animate-pulse" />
        </div>
      ) : (
        <p className="t-fila txt leading-relaxed">{texto}</p>
      )}
    </Tarjeta>
  );
}
