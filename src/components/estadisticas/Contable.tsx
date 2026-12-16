/**
 * Los números de un contador, para dos personas que no lo son.
 *
 * Tres piezas, todas calculadas con lo que ya se registra (ver
 * shared/contable.ts): cómo va el mes, lo que quedó en cada economía y el
 * cierre del mes, que es solo números.
 *
 * Regla de esta pantalla: cada etiqueta tiene que entenderse sola. Sin
 * párrafos que expliquen, sin palabras de contador.
 */

import { useMemo, useState } from 'react';
import { useStore } from '../../store/store.tsx';
import { indicadoresDelMes } from '@shared/contable';
import {
  cambioPatrimonio, claveMes, porCategoria, rangoMes, resultadoPorEntidad, resumir,
} from '@shared/domain';
import { formatMonto } from '@shared/money';
import {
  AccountCategory, TxType, type Account, type Category, type Recurring, type Transaction,
} from '@shared/types';
import { moverClaveMes } from '@shared/contable';
import { Ficha, Hoja, Icono, Tarjeta } from '../ui/base.tsx';
import { cn } from '../../lib/utils.ts';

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

// ---------------------------------------------------------------------------
// Cómo va el mes
// ---------------------------------------------------------------------------

/** Un dato suelto: la etiqueta chica arriba, el número grande abajo. */
function Dato({ etiqueta, valor, detalle, color }: {
  etiqueta: string; valor: React.ReactNode; detalle?: string; color?: string;
}) {
  return (
    <div className="superficie-2 rounded-2xl p-3 min-w-0">
      <p className="t-nota txt-3 truncate">{etiqueta}</p>
      <p className={cn('t-fila font-semibold tabular mt-0.5 truncate', color ?? 'txt')}>{valor}</p>
      {detalle && <p className="t-nota txt-3 tabular truncate">{detalle}</p>}
    </div>
  );
}

/** El ritmo del mes, contado en días. */
export function ritmoDelMes(movs: Transaction[], mes: string, ahora = Date.now()) {
  const [ini, fin] = rangoMes(mes);
  const gastos = movs.filter((t) => t.type === TxType.GASTO && t.date >= ini && t.date <= fin);
  const gastoMinor = gastos.reduce((s, t) => s + t.amountMinor, 0);
  const [y, m] = mes.split('-').map(Number);
  const diasMes = new Date(y, m, 0).getDate();
  const actual = mes === claveMes(ahora);
  const dias = actual ? new Date(ahora).getDate() : diasMes;
  const conGasto = new Set(gastos.map((t) => new Date(t.date).getDate()).filter((d) => d <= dias));
  const mayor = [...gastos].sort((a, b) => b.amountMinor - a.amountMinor)[0] ?? null;
  return {
    actual,
    dias,
    diasMes,
    porDiaMinor: dias > 0 ? Math.round(gastoMinor / dias) : 0,
    /** A este ritmo, lo que va a salir en todo el mes. En un mes cerrado, lo que salió. */
    proyeccionMinor: actual && dias > 0 ? Math.round((gastoMinor / dias) * diasMes) : gastoMinor,
    diasSinGastar: dias - conGasto.size,
    mayor,
  };
}

/**
 * La categoría que más subió contra su promedio de los meses anteriores
 * (hasta tres). En el mes en curso cuenta lo que va: si ya se pasó a mitad de
 * mes, se pasó.
 */
export function categoriaQueMasCrecio(movs: Transaction[], mes: string, categories: Category[]) {
  const gastoPorCat = (m: string) => {
    const [ini, fin] = rangoMes(m);
    const out = new Map<string, number>();
    for (const t of movs) {
      if (t.type !== TxType.GASTO || !t.categoryId || t.date < ini || t.date > fin) continue;
      out.set(t.categoryId, (out.get(t.categoryId) ?? 0) + t.amountMinor);
    }
    return out;
  };
  const este = gastoPorCat(mes);
  const antes = [1, 2, 3].map((i) => gastoPorCat(moverClaveMes(mes, -i)));
  let mejor: { category: Category; subioMinor: number; normalMinor: number } | null = null;
  for (const [id, total] of este) {
    const normal = Math.round(antes.reduce((s, m) => s + (m.get(id) ?? 0), 0) / antes.length);
    const subio = total - normal;
    const category = categories.find((c) => c.id === id);
    if (category && subio > 0 && (!mejor || subio > mejor.subioMinor)) {
      mejor = { category, subioMinor: subio, normalMinor: normal };
    }
  }
  return mejor;
}

/**
 * ¿Llega la plata al próximo cobro? Lo que hay en efectivo y cuentas
 * corrientes, menos los pagos habituales que vencen antes, menos lo que se
 * gasta por día fuera de esos pagos.
 */
export function llegaAlCobro(
  accounts: Account[], recurring: Recurring[], movs: Transaction[], mes: string, ahora = Date.now(),
) {
  const cobro = recurring
    .filter((r) => r.active && r.type === TxType.INGRESO && r.nextRun > ahora)
    .sort((a, b) => a.nextRun - b.nextRun)[0];
  if (!cobro) return null;
  const disponible = accounts
    .filter((a) => a.category === AccountCategory.EFECTIVO || a.category === AccountCategory.CUENTA_CORRIENTE)
    .reduce((s, a) => s + a.balanceMinor, 0);
  const habituales = recurring
    .filter((r) => r.active && r.type === TxType.GASTO)
    .reduce((s, r) => s
      + (r.esperandoDesde !== null ? r.amountMinor : 0)
      + (r.nextRun <= cobro.nextRun ? r.amountMinor : 0), 0);
  const [ini] = rangoMes(mes);
  const dias = Math.max(1, new Date(ahora).getDate());
  const variable = movs
    .filter((t) => t.type === TxType.GASTO && !t.recurringId && t.date >= ini && t.date <= ahora)
    .reduce((s, t) => s + t.amountMinor, 0);
  const faltan = Math.max(0, Math.ceil((cobro.nextRun - ahora) / 86_400_000));
  const quedanMinor = disponible - habituales - Math.round((variable / dias) * faltan);
  return { cobro, faltan, quedanMinor };
}

export function TarjetaComoVa({ mes, movs }: { mes: string; movs: Transaction[] }) {
  const { transactions, accounts, adjustments, household, categoriasTodas, recurring } = useStore();
  const moneda = household?.currency ?? 'USD';
  const crecio = useMemo(() => categoriaQueMasCrecio(movs, mes, categoriasTodas), [movs, mes, categoriasTodas]);
  const salario = useMemo(
    () => (mes === claveMes(Date.now()) ? llegaAlCobro(accounts, recurring, movs, mes) : null),
    [accounts, recurring, movs, mes],
  );
  const i = useMemo(
    () => indicadoresDelMes(movs, transactions, accounts, adjustments ?? [], mes),
    [movs, transactions, accounts, adjustments, mes],
  );
  const r = useMemo(() => ritmoDelMes(movs, mes), [movs, mes]);
  const compacto = (minor: number) => formatMonto(minor, moneda, { compacto: true });

  // Contra lo normal se compara lo que va a salir en el mes entero, no lo que
  // salió hasta hoy: a mitad de mes siempre parecería que van bárbaro.
  const contraNormal = i.gastoNormalMinor ? (r.proyeccionMinor - i.gastoNormalMinor) / i.gastoNormalMinor : null;
  const colchon = i.mesesDeColchon === null ? null : Math.max(0, i.mesesDeColchon);
  // Lo que queda de lo normal, repartido en los días que faltan (hoy incluido).
  const diasQuedan = r.diasMes - r.dias + 1;
  const quedaNormal = i.gastoNormalMinor === null ? null : i.gastoNormalMinor - (r.proyeccionMinor * r.dias) / r.diasMes;

  return (
    <Tarjeta>
      <h2 className="t-seccion font-semibold txt mb-3">
        {r.actual ? 'Cómo va el mes' : `Cómo fue ${nombreMes(mes)}`}
      </h2>
      <div className="grid grid-cols-2 gap-2">
        {r.actual ? (
          <Dato
            etiqueta="A este ritmo salen"
            valor={compacto(r.proyeccionMinor)}
            detalle={i.gastoNormalMinor ? `lo normal ${compacto(i.gastoNormalMinor)}` : `en ${nombreMes(mes)}`}
            color={contraNormal !== null && contraNormal > 0.1 ? 'text-red-500' : undefined}
          />
        ) : (
          <Dato
            etiqueta="Contra lo normal"
            valor={contraNormal === null ? '—' : `${contraNormal > 0 ? '+' : ''}${pct(contraNormal)}`}
            detalle={i.gastoNormalMinor ? `lo normal ${compacto(i.gastoNormalMinor)}` : undefined}
            color={contraNormal !== null && contraNormal > 0.1 ? 'text-red-500' : undefined}
          />
        )}
        <Dato etiqueta="Gastan por día" valor={compacto(r.porDiaMinor)} detalle={`${r.dias} ${r.dias === 1 ? 'día' : 'días'}`} />
        <Dato
          etiqueta="Se quedaron con"
          valor={i.tasaAhorro === null ? '—' : pct(i.tasaAhorro)}
          detalle="de lo que entró"
          color={i.tasaAhorro !== null && i.tasaAhorro < 0 ? 'text-red-500' : undefined}
        />
        <Dato
          etiqueta="Alcanza para"
          valor={colchon === null ? '—' : `${colchon.toLocaleString('es', { maximumFractionDigits: 1 })} ${colchon === 1 ? 'mes' : 'meses'}`}
          color={colchon !== null && colchon < 1 ? 'text-red-500' : undefined}
        />
        <Dato etiqueta="Días sin gastar" valor={`${r.diasSinGastar} de ${r.dias}`} />
        {r.mayor && (
          <Dato etiqueta="El gasto más grande" valor={compacto(r.mayor.amountMinor)} detalle={r.mayor.description} />
        )}
        {r.actual && quedaNormal !== null && (
          quedaNormal >= 0 ? (
            <Dato
              etiqueta="Por día sin pasarse"
              valor={compacto(Math.floor(quedaNormal / diasQuedan))}
              detalle={`${diasQuedan} ${diasQuedan === 1 ? 'día queda' : 'días quedan'}`}
            />
          ) : (
            <Dato etiqueta="Ya se pasaron" valor={compacto(-quedaNormal)} detalle="de lo normal" color="text-red-500" />
          )
        )}
        {crecio && (
          <Dato
            etiqueta="Lo que más creció"
            valor={crecio.category.name}
            detalle={`+${compacto(crecio.subioMinor)} de más`}
          />
        )}
        {salario && (
          <div className="col-span-2 superficie-2 rounded-2xl p-3 flex items-center justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <p className="t-nota txt-3 truncate">{salario.cobro.name}</p>
              <p className="t-fila font-semibold tabular mt-0.5 txt truncate">
                {salario.faltan === 0 ? 'Hoy' : `En ${salario.faltan} ${salario.faltan === 1 ? 'día' : 'días'}`}
              </p>
              <p className="t-nota txt-3 tabular truncate">
                {new Date(salario.cobro.nextRun).toLocaleDateString('es', { day: 'numeric', month: 'short' })}
              </p>
            </div>
            <div className="text-right min-w-0">
              <p className="t-nota txt-3 truncate">{salario.quedanMinor >= 0 ? 'La plata llega' : 'No llega'}</p>
              <p className={cn('t-fila font-semibold tabular mt-0.5 truncate', colorDe(salario.quedanMinor))}>
                {compacto(Math.abs(salario.quedanMinor))}
              </p>
              <p className="t-nota txt-3 truncate">{salario.quedanMinor >= 0 ? 'sobran' : 'faltan'}</p>
            </div>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------------------
// Economías
// ---------------------------------------------------------------------------

/** Una fila por economía: lo que quedó, y debajo lo que entró y salió. */
export function TarjetaEconomias({ movs }: { movs: Transaction[] }) {
  const { categoriasTodas, entities, household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const filas = useMemo(() => {
    const porId = new Map(entities.map((e) => [e.id, e]));
    // Todo tiene una economía: lo que no la tiene (un ingreso sin
    // categoría) no es una economía aparte, y no se muestra como tal.
    return resultadoPorEntidad(movs, categoriasTodas)
      .filter((r) => r.entityId && porId.has(r.entityId) && r.cantidad > 0)
      .map((r) => ({ ...r, entidad: porId.get(r.entityId!)! }))
      .sort((a, b) => a.entidad.displayOrder - b.entidad.displayOrder);
  }, [movs, categoriasTodas, entities]);

  if (filas.length < 2) return null;
  const compacto = (minor: number) => formatMonto(minor, moneda, { compacto: true });

  return (
    <Tarjeta>
      <h2 className="t-seccion font-semibold txt mb-3">Economías</h2>
      <div className="space-y-3">
        {filas.map((r) => (
          <div key={r.entityId} className="flex items-center gap-3">
            <Ficha color={r.entidad.color} icono={r.entidad.icon} size={34} />
            <div className="flex-1 min-w-0">
              <p className="t-fila font-medium txt truncate">{r.entidad.name}</p>
              <p className="t-nota txt-3 tabular truncate">
                +{compacto(r.ingresoMinor)} · −{compacto(r.gastoMinor)}
              </p>
            </div>
            <p className={cn('t-fila font-semibold tabular shrink-0', colorDe(r.resultadoMinor))}>
              {conSigno(r.resultadoMinor, moneda)}
            </p>
          </div>
        ))}
      </div>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------------------
// El cierre del mes: solo números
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

/** Una línea del cierre: chica, en columnas, como un estado de cuenta. */
function Linea({ etiqueta, valores, fuerte, color }: {
  etiqueta: React.ReactNode; valores: React.ReactNode[]; fuerte?: boolean; color?: string;
}) {
  return (
    <div className={cn('flex items-baseline gap-2 py-1.5 t-nota', fuerte && 'font-semibold')}>
      <span className={cn('flex-1 min-w-0 truncate', fuerte ? 'txt' : 'txt-2')}>{etiqueta}</span>
      {valores.map((v, k) => (
        <span key={k} className={cn('tabular text-right shrink-0', valores.length > 1 && 'w-[4.25rem]', k === valores.length - 1 ? (color ?? 'txt') : 'txt-3')}>
          {v}
        </span>
      ))}
    </div>
  );
}

function Bloque({ titulo, columnas, children }: { titulo: string; columnas?: string[]; children: React.ReactNode }) {
  return (
    <Tarjeta className="py-3.5">
      <div className="flex items-baseline gap-2 mb-1">
        <h2 className="flex-1 min-w-0 truncate t-nota font-semibold txt uppercase tracking-wide">{titulo}</h2>
        {columnas?.map((c, k) => <span key={k} className="t-nota txt-3 text-right w-[4.25rem] shrink-0">{c}</span>)}
      </div>
      <div className="divide-y divide-[var(--borde)]">{children}</div>
    </Tarjeta>
  );
}

function Cierre({ mes }: { mes: string }) {
  const { transactions, accounts, adjustments, categoriasTodas, entities, members, household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const [ini, fin] = rangoMes(mes);
  const f = (minor: number) => formatMonto(minor, moneda);

  const delMes = useMemo(
    () => transactions.filter((t) => t.date >= ini && t.date <= fin),
    [transactions, ini, fin],
  );
  const r = resumir(delMes);
  const c = useMemo(
    () => cambioPatrimonio(accounts, transactions, adjustments ?? [], ini, fin),
    [accounts, transactions, adjustments, ini, fin],
  );
  const i = useMemo(
    () => indicadoresDelMes(transactions, transactions, accounts, adjustments ?? [], mes),
    [transactions, accounts, adjustments, mes],
  );
  const economias = useMemo(() => {
    const porId = new Map(entities.map((e) => [e.id, e]));
    return resultadoPorEntidad(delMes, categoriasTodas)
      .filter((x) => x.entityId && porId.has(x.entityId) && x.cantidad > 0)
      .map((x) => ({ ...x, entidad: porId.get(x.entityId!)! }))
      .sort((a, b) => a.entidad.displayOrder - b.entidad.displayOrder);
  }, [delMes, categoriasTodas, entities]);
  const categorias = useMemo(() => porCategoria(delMes, categoriasTodas, 'gasto'), [delMes, categoriasTodas]);
  const mayores = useMemo(
    () => delMes.filter((t) => t.type === TxType.GASTO).sort((a, b) => b.amountMinor - a.amountMinor).slice(0, 5),
    [delMes],
  );
  const ajustes = c.conciliacionMinor + c.otrosMinor;
  // Un mes en curso se compara por lo que va a salir en el mes entero.
  const ritmo = ritmoDelMes(transactions, mes);
  const contraNormal = i.gastoNormalMinor
    ? (ritmo.proyeccionMinor - i.gastoNormalMinor) / i.gastoNormalMinor : null;

  return (
    <div className="space-y-3 pb-6">
      <Bloque titulo="Resumen">
        <Linea etiqueta="Empezaron con" valores={[f(c.inicioMinor)]} />
        <Linea etiqueta="Entró" valores={[`+${f(r.ingresoMinor)}`]} color="text-marca-600 dark:text-marca-500" />
        <Linea etiqueta="Salió" valores={[`−${f(r.gastoMinor)}`]} />
        {ajustes !== 0 && <Linea etiqueta="Ajustes de saldo" valores={[conSigno(ajustes, moneda)]} />}
        <Linea etiqueta="Terminaron con" valores={[f(c.finMinor)]} fuerte />
        <Linea etiqueta="Resultado" valores={[conSigno(c.cambioMinor, moneda)]} fuerte color={colorDe(c.cambioMinor)} />
      </Bloque>

      {members.length > 1 && (
        <Bloque titulo="Cada uno" columnas={['Antes', 'Ahora', 'Cambio']}>
          {members.map((m) => {
            const d = c.porDueno.find((x) => x.owner === m.id);
            if (!d) return null;
            const cambio = d.finMinor - d.inicioMinor;
            return (
              <Linea key={m.id} etiqueta={m.displayName}
                valores={[f(d.inicioMinor), f(d.finMinor), conSigno(cambio, moneda)]} color={colorDe(cambio)} />
            );
          })}
        </Bloque>
      )}

      {economias.length > 1 && (
        <Bloque titulo="Economías" columnas={['Entró', 'Salió', 'Quedó']}>
          {economias.map((x) => (
            <Linea key={x.entityId} etiqueta={x.entidad.name}
              valores={[f(x.ingresoMinor), f(x.gastoMinor), conSigno(x.resultadoMinor, moneda)]}
              color={colorDe(x.resultadoMinor)} />
          ))}
        </Bloque>
      )}

      <Bloque titulo="Indicadores">
        <Linea etiqueta="Se quedaron con" valores={[i.tasaAhorro === null ? '—' : pct(i.tasaAhorro)]} />
        <Linea etiqueta={ritmo.actual ? 'A este ritmo, contra lo normal' : 'Contra un mes normal'}
          valores={[contraNormal === null ? '—' : `${contraNormal > 0 ? '+' : ''}${pct(contraNormal)}`]} />
        <Linea etiqueta="Gasto por día" valores={[f(ritmo.porDiaMinor)]} />
        <Linea etiqueta="La plata alcanza para"
          valores={[i.mesesDeColchon === null ? '—' : `${Math.max(0, i.mesesDeColchon).toLocaleString('es', { maximumFractionDigits: 1 })} meses`]} />
      </Bloque>

      {categorias.length > 0 && (
        <Bloque titulo="En qué se fue" columnas={['%', 'Monto']}>
          {categorias.map((x) => (
            <Linea
              key={x.category?.id ?? 'sin'}
              etiqueta={x.category
                ? (categorias.filter((y) => y.category?.name === x.category?.name).length > 1
                  ? `${x.category.name} · ${entities.find((e) => e.id === x.category?.entityId)?.name ?? ''}`
                  : x.category.name)
                : 'Sin categoría'}
              valores={[r.gastoMinor > 0 ? pct(x.totalMinor / r.gastoMinor) : '', f(x.totalMinor)]}
            />
          ))}
        </Bloque>
      )}

      {mayores.length > 0 && (
        <Bloque titulo="Los gastos más grandes">
          {mayores.map((t) => (
            <Linea
              key={t.id}
              etiqueta={t.description}
              valores={[
                new Date(t.date).toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', ''),
                f(t.amountMinor),
              ]}
            />
          ))}
        </Bloque>
      )}
    </div>
  );
}
