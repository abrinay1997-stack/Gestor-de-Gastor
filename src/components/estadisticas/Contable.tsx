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
  TxType, type Budget, type Category, type Jar, type JarImputacion, type Recurring, type Transaction,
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
 * La categoría en la que gastaron más que de costumbre: lo de este mes contra
 * su promedio de los tres anteriores.
 *
 * Solo cuenta el gasto que no estaba planeado. Se deja afuera lo que se
 * cargó a un presupuesto, lo de una categoría que tiene presupuesto (el video
 * musical ya tenía su plata) y los pagos habituales.
 */
export function categoriaQueMasCrecio(
  movs: Transaction[], mes: string, categories: Category[], budgets: Budget[],
) {
  const conPlan = new Set(budgets
    .filter((b) => b.categoryId && !b.closedAt)
    .map((b) => b.categoryId!));
  const gastoPorCat = (m: string) => {
    const [ini, fin] = rangoMes(m);
    const out = new Map<string, number>();
    for (const t of movs) {
      if (t.type !== TxType.GASTO || !t.categoryId || t.date < ini || t.date > fin) continue;
      if (t.budgetId || t.recurringId || conPlan.has(t.categoryId)) continue;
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

/** La categoría con más gasto en el mes, contando todo. */
export function categoriaConMasGasto(movs: Transaction[], mes: string, categories: Category[]) {
  const [ini, fin] = rangoMes(mes);
  const tot = new Map<string, number>();
  for (const t of movs) {
    if (t.type !== TxType.GASTO || !t.categoryId || t.date < ini || t.date > fin) continue;
    tot.set(t.categoryId, (tot.get(t.categoryId) ?? 0) + t.amountMinor);
  }
  let mejor: { category: Category; totalMinor: number } | null = null;
  for (const [id, total] of tot) {
    const category = categories.find((c) => c.id === id);
    if (category && (!mejor || total > mejor.totalMinor)) mejor = { category, totalMinor: total };
  }
  return mejor;
}

/**
 * La plata para gastar hasta el próximo cobro.
 *
 * Solo cuentan las jarras marcadas «para gastar» (Necesidades, Diversión...).
 * Los ahorros, la publicidad, los impuestos y las herramientas ya tienen
 * destino. De esa plata se restan los pagos habituales que salen de esas
 * mismas jarras antes del cobro, y lo que se gasta por día de ellas (el
 * ritmo de los últimos 30 días, sin contar los habituales).
 *
 * Sin un cobro a la vista, se mide hasta fin de mes.
 */
export function plataParaGastar(
  jars: Jar[], imputaciones: JarImputacion[], transactions: Transaction[], recurring: Recurring[],
  ahora = Date.now(),
) {
  const gastables = new Set(jars.filter((j) => j.paraGastar).map((j) => j.id));
  if (gastables.size === 0) return null;
  const disponible = jars.filter((j) => gastables.has(j.id)).reduce((s, j) => s + j.balanceMinor, 0);

  const cobro = recurring
    .filter((r) => r.active && r.type === TxType.INGRESO && r.nextRun > ahora)
    .sort((a, b) => a.nextRun - b.nextRun)[0] ?? null;
  const hoy = new Date(ahora);
  const finDeMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
  const hasta = cobro ? cobro.nextRun : finDeMes;

  const habituales = recurring
    .filter((r) => r.active && r.type === TxType.GASTO && r.jarId && gastables.has(r.jarId))
    .reduce((s, r) => s
      + (r.esperandoDesde !== null ? r.amountMinor : 0)
      + (r.nextRun <= hasta ? r.amountMinor : 0), 0);

  const porId = new Map(transactions.map((t) => [t.id, t]));
  const hace30 = ahora - 30 * 86_400_000;
  let salio30 = 0;
  for (const i of imputaciones) {
    if (i.amountMinor >= 0 || !gastables.has(i.jarId)) continue;
    const t = porId.get(i.txId);
    if (!t || t.recurringId || t.date < hace30 || t.date > ahora) continue;
    salio30 -= i.amountMinor;
  }
  const ritmoDiario = salio30 / 30;
  const dias = Math.max(1, Math.ceil((hasta - ahora) / 86_400_000));
  const libre = disponible - habituales;
  return {
    cobro,
    hasta,
    dias,
    /** Lo que pueden gastar cada día sin quedarse cortos antes del cobro. */
    porDiaMinor: Math.floor(Math.max(0, libre) / dias),
    /** Con lo que llegan al cobro si siguen al ritmo de ahora. Negativo: faltan. */
    llegaConMinor: Math.round(libre - ritmoDiario * dias),
  };
}

export function TarjetaComoVa({ mes, movs }: { mes: string; movs: Transaction[] }) {
  const {
    transactions, accounts, adjustments, household, categoriasTodas, recurring, budgets, jars, imputaciones,
  } = useStore();
  const moneda = household?.currency ?? 'USD';
  const crecio = useMemo(
    () => categoriaQueMasCrecio(movs, mes, categoriasTodas, budgets),
    [movs, mes, categoriasTodas, budgets],
  );
  const plata = useMemo(
    () => (mes === claveMes(Date.now()) ? plataParaGastar(jars, imputaciones, transactions, recurring) : null),
    [jars, imputaciones, transactions, recurring, mes],
  );
  const i = useMemo(
    () => indicadoresDelMes(movs, transactions, accounts, adjustments ?? [], mes),
    [movs, transactions, accounts, adjustments, mes],
  );
  const r = useMemo(() => ritmoDelMes(movs, mes), [movs, mes]);
  // Si ninguna categoría subió contra lo usual, el cuadrito muestra igual
  // dónde se fue más plata este mes, para que la grilla no quede coja.
  const masGasto = useMemo(() => (crecio ? null : categoriaConMasGasto(movs, mes, categoriasTodas)), [crecio, movs, mes, categoriasTodas]);
  const compacto = (minor: number) => formatMonto(minor, moneda, { compacto: true });

  // Contra lo normal se compara lo que va a salir en el mes entero, no lo que
  // salió hasta hoy: a mitad de mes siempre parecería que van bárbaro.
  const contraNormal = i.gastoNormalMinor ? (r.proyeccionMinor - i.gastoNormalMinor) / i.gastoNormalMinor : null;
  const colchon = i.mesesDeColchon === null ? null : Math.max(0, i.mesesDeColchon);
  const diaCorto = (ms: number) => new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short' });

  return (
    <Tarjeta borde={2}>
      <h2 className="t-seccion font-semibold txt mb-3">
        {r.actual ? 'Cómo va el mes' : `Cómo fue ${nombreMes(mes)}`}
      </h2>
      {/* Si quedan impares, el último ocupa la fila entera: nada de huecos. */}
      <div className="grid grid-cols-2 gap-2 [&>*:last-child:nth-child(odd)]:col-span-2">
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
        {plata && (
          <Dato
            etiqueta="Pueden gastar"
            valor={`${compacto(plata.porDiaMinor)} al día`}
            detalle={`hasta el ${diaCorto(plata.hasta)}`}
            color={plata.porDiaMinor === 0 ? 'text-red-500' : undefined}
          />
        )}
        {crecio ? (
          <Dato
            etiqueta="Gastaron más en"
            valor={crecio.category.name}
            detalle={`+${compacto(crecio.subioMinor)} de lo usual`}
          />
        ) : (
          <Dato
            etiqueta="Gastaron más en"
            valor={masGasto?.category.name ?? '—'}
            detalle={masGasto ? `${compacto(masGasto.totalMinor)} este mes` : undefined}
          />
        )}
        {plata?.cobro && (
          <div className="col-span-2 superficie-2 rounded-2xl p-3 flex items-center justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <p className="t-nota txt-3 truncate">{plata.cobro.name}</p>
              <p className="t-fila font-semibold tabular mt-0.5 txt truncate">
                {`En ${plata.dias} ${plata.dias === 1 ? 'día' : 'días'}`}
              </p>
              <p className="t-nota txt-3 tabular truncate">{diaCorto(plata.cobro.nextRun)}</p>
            </div>
            <div className="text-right min-w-0">
              <p className="t-nota txt-3 truncate">{plata.llegaConMinor >= 0 ? 'La plata llega' : 'No llega'}</p>
              <p className={cn('t-fila font-semibold tabular mt-0.5 truncate', colorDe(plata.llegaConMinor))}>
                {compacto(Math.abs(plata.llegaConMinor))}
              </p>
              <p className="t-nota txt-3 truncate">{plata.llegaConMinor >= 0 ? 'sobran' : 'faltan'}</p>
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
    <Tarjeta borde={null}>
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
