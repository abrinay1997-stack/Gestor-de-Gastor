/**
 * Lo que escribe el consejero, dibujado.
 *
 * Tres cosas viajan dentro del texto y acá se convierten en algo útil:
 *
 *   [DKE96]            el código de un movimiento: un botón que lo abre.
 *   ␞{...propuesta}␞   algo que propuso hacer: una tarjeta con «Sí» y «No».
 *                      Nada se hace sin el «Sí». Las que borran o cambian
 *                      algo que ya existe van en rojo, y un movimiento nuevo
 *                      se puede corregir antes de aceptarlo.
 *   ␟Buscando…␟        lo que está haciendo mientras tanto. Se ve solo
 *                      mientras no llegue el texto siguiente.
 *
 * Ver shared/propuestas.ts.
 */

import { useState } from 'react';
import { useStore } from '../../store/store.tsx';
import { formatMonto, montoPlano, parseMonto } from '@shared/money';
import { ESTADO, SEPARADOR, type Propuesta } from '@shared/propuestas';
import { TxType, type Transaction, type TransactionInput } from '@shared/types';
import { aInputDate, deInputDate } from '../../lib/utils.ts';
import { Icono } from '../ui/base.tsx';
import { cn } from '../../lib/utils.ts';

export type { Propuesta };

type Tramo = { texto: string } | { estado: string } | { propuesta: Propuesta; indice: number };

/** Parte el texto en tramos de texto, estados y propuestas. */
export function partir(texto: string): Tramo[] {
  const out: Tramo[] = [];
  let n = 0;
  texto.split(SEPARADOR).forEach((t, i) => {
    if (i % 2 === 1) {
      try { out.push({ propuesta: JSON.parse(t) as Propuesta, indice: n++ }); } catch { /* a medio llegar */ }
      return;
    }
    t.split(ESTADO).forEach((u, j) => {
      if (j % 2 === 1) { out.push({ estado: u }); return; }
      // Los saltos que rodean a una tarjeta ya los pone la tarjeta: sin esto
      // quedaban huecos grandes arriba y abajo de cada propuesta.
      const limpio = u.replace(/^\n+|\n+$/g, '');
      if (limpio) out.push({ texto: limpio });
    });
  });
  return out;
}

/** Reemplaza la propuesta número `indice` dentro del texto. */
export function cambiarPropuesta(texto: string, indice: number, cambio: Partial<Propuesta>): string {
  let n = 0;
  return texto.split(SEPARADOR).map((t, i) => {
    if (i % 2 === 0 || n++ !== indice) return t;
    try { return JSON.stringify({ ...JSON.parse(t), ...cambio }); } catch { return t; }
  }).join(SEPARADOR);
}

export const marcarPropuesta = (texto: string, indice: number, estado: 'hecho' | 'no') =>
  cambiarPropuesta(texto, indice, { estado });

/**
 * Las propuestas sin responder de una conversación vieja dejan de ser
 * botones: tocar «Sí» días después podía registrar dos veces algo que ya se
 * había cargado a mano.
 */
export function vencerPropuestas(texto: string): string {
  return texto.split(SEPARADOR).map((t, i) => {
    if (i % 2 === 0) return t;
    try {
      const p = JSON.parse(t) as Propuesta;
      return p.estado ? t : JSON.stringify({ ...p, estado: 'vencida' });
    } catch { return t; }
  }).join(SEPARADOR);
}

/** Los códigos [DKE96] dentro de un pedazo de texto, como botones. */
function Codigos({ texto, alVerMovimiento }: {
  texto: string; alVerMovimiento: (tx: Transaction) => void;
}) {
  const { transactions } = useStore();
  const partes = texto.split(/(\[[A-Z0-9]{5}\])/g);
  return (
    <>
      {partes.map((p, i) => {
        const m = /^\[([A-Z0-9]{5})\]$/.exec(p);
        const tx = m ? transactions.find((t) => t.code === m[1]) : undefined;
        if (!m || !tx) return <span key={i}>{p}</span>;
        return (
          <button
            key={i}
            onClick={() => alVerMovimiento(tx)}
            className="inline-flex items-center mx-0.5 px-1.5 rounded-md superficie-2 borde border t-nota font-semibold tabular text-marca-700 dark:text-marca-500 align-baseline"
          >
            {m[1]}
          </button>
        );
      })}
    </>
  );
}

/** **negrita** dentro de una línea; lo demás pasa a los códigos. */
function Linea({ texto, alVerMovimiento }: {
  texto: string; alVerMovimiento: (tx: Transaction) => void;
}) {
  const partes = texto.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {partes.map((p, i) => (/^\*\*[^*]+\*\*$/.test(p)
        ? <strong key={i} className="font-semibold"><Codigos texto={p.slice(2, -2)} alVerMovimiento={alVerMovimiento} /></strong>
        : <Codigos key={i} texto={p} alVerMovimiento={alVerMovimiento} />))}
    </>
  );
}

/**
 * Un poco de formato, el que pide el consejero: negrita, listas cortas con
 * «- » y párrafos. Antes los «**» se veían tal cual.
 */
function ConCodigos({ texto, alVerMovimiento }: {
  texto: string; alVerMovimiento: (tx: Transaction) => void;
}) {
  const bloques: { lista: boolean; lineas: string[] }[] = [];
  for (const l of texto.split('\n')) {
    const item = /^\s*[-•*]\s+(.*)$/.exec(l);
    const ultimo = bloques[bloques.length - 1];
    if (item) {
      if (ultimo?.lista) ultimo.lineas.push(item[1]);
      else bloques.push({ lista: true, lineas: [item[1]] });
    } else if (ultimo && !ultimo.lista) {
      ultimo.lineas.push(l);
    } else {
      bloques.push({ lista: false, lineas: [l] });
    }
  }
  return (
    <>
      {bloques.map((b, i) => (b.lista ? (
        <ul key={i} className="my-1.5 space-y-1 whitespace-normal">
          {b.lineas.map((l, j) => (
            <li key={j} className="flex gap-2">
              <span className="txt-3 shrink-0">•</span>
              <span><Linea texto={l} alVerMovimiento={alVerMovimiento} /></span>
            </li>
          ))}
        </ul>
      ) : (
        <span key={i}><Linea texto={b.lineas.join('\n')} alVerMovimiento={alVerMovimiento} /></span>
      )))}
    </>
  );
}

const ICONO: Record<Propuesta['tipo'], string> = {
  movimiento: 'receipt-text', editar: 'pencil', borrar: 'trash-2', confirmar: 'check',
  traspaso: 'arrow-left-right', saldo: 'landmark', pagado: 'repeat', desmarcar: 'repeat',
  habitual: 'repeat',
};

/** Lo que dice la tarjeta de un movimiento nuevo, rearmado si lo corrigieron. */
function resumenMovimiento(d: Extract<Propuesta, { tipo: 'movimiento' }>['datos'], ctx: {
  moneda: string; cuenta: (id: string | null | undefined) => string; categoria: (id: string | null) => string | null;
}): string {
  const etiqueta = d.type === TxType.INGRESO ? 'Ingreso' : d.type === TxType.TRANSFERENCIA ? 'Transferencia' : 'Gasto';
  const cat = ctx.categoria(d.categoryId);
  return `${etiqueta} de ${formatMonto(d.amountMinor, ctx.moneda)} · ${d.description}${cat ? ` · ${cat}` : ''} · `
    + `${ctx.cuenta(d.accountId)}${d.destAccountId ? ` → ${ctx.cuenta(d.destAccountId)}` : ''} · ${aInputDate(d.date)}`;
}

function TarjetaPropuesta({ propuesta, alResolver, alCorregir }: {
  propuesta: Propuesta;
  alResolver: (estado: 'hecho' | 'no') => void;
  alCorregir: (p: Propuesta) => void;
}) {
  const store = useStore();
  const { transactions, accounts, categories, members, household, avisar } = store;
  const moneda = household?.currency ?? 'USD';
  const [ocupado, setOcupado] = useState(false);
  const [editando, setEditando] = useState(false);

  const cuenta = (id: string | null | undefined) => {
    const a = accounts.find((x) => x.id === id);
    if (!a) return '—';
    const d = members.find((m) => m.id === a.owner)?.displayName;
    return d ? `${a.name} de ${d}` : a.name;
  };
  const categoria = (id: string | null) => categories.find((c) => c.id === id)?.name ?? null;

  async function hacer() {
    setOcupado(true);
    try {
      const p = propuesta;
      switch (p.tipo) {
        case 'movimiento': {
          const d = p.datos;
          await store.guardarTx({
            type: d.type as TxType, amountMinor: d.amountMinor, accountId: d.accountId,
            destAccountId: d.destAccountId ?? null, destAmountMinor: null, categoryId: d.categoryId,
            jarId: null, budgetId: null,
            // Un ingreso se reparte, igual que al cargarlo a mano; si su
            // economía no tiene jarras, el servidor lo apaga solo.
            distributeToJars: d.type === TxType.INGRESO,
            description: d.description, notes: null, date: d.date, paidBy: null,
            recurringId: null, entityId: null,
          });
          break;
        }
        case 'editar': {
          const t = transactions.find((x) => x.id === p.txId);
          if (!t) throw new Error('Ese movimiento ya no existe.');
          const entrada: TransactionInput = {
            type: t.type, amountMinor: t.amountMinor, accountId: t.accountId,
            destAccountId: t.destAccountId, destAmountMinor: t.destAmountMinor, categoryId: t.categoryId,
            jarId: t.jarId, budgetId: t.budgetId, distributeToJars: t.distributeToJars,
            description: t.description, notes: t.notes, date: t.date, paidBy: t.paidBy,
            recurringId: t.recurringId, entityId: t.entityId, ...p.cambios,
          };
          await store.guardarTx(entrada, t.id);
          break;
        }
        case 'borrar': await store.borrarTx(p.txId); break;
        case 'confirmar': await store.confirmarPago(p.txId, true); break;
        case 'traspaso':
          await store.traspasarEntreJarras({ fromJarId: p.fromJarId, toJarId: p.toJarId, amountMinor: p.amountMinor });
          break;
        case 'saldo': await store.ajustarSaldo(p.accountId, p.saldoMinor, 'Desde el consejero'); break;
        case 'pagado': await store.cobrarRecurrente(p.recurringId, { ciclo: p.ciclo }); break;
        case 'desmarcar': await store.deshacerCobro(p.recurringId, p.txId); break;
        case 'habitual': {
          const d = p.datos;
          await store.guardarRecurrente({
            name: d.name, type: d.type as TxType, amountMinor: d.amountMinor, accountId: d.accountId,
            categoryId: d.categoryId, frequency: d.frequency as never, dayOfMonth: d.dayOfMonth,
            dayOfMonth2: d.dayOfMonth2, dayOfWeek: d.dayOfWeek, monthOfYear: d.monthOfYear, active: true,
          });
          break;
        }
      }
      alResolver('hecho');
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo hacer');
    } finally {
      setOcupado(false);
    }
  }

  const peligro = Boolean(propuesta.peligro);
  const textoSi = propuesta.tipo === 'borrar' ? 'Sí, borrarlo' : peligro ? 'Sí, cambiarlo' : 'Sí, hacerlo';

  return (
    <div className={cn(
      'my-2 rounded-2xl border p-3 whitespace-normal',
      peligro && !propuesta.estado ? 'border-red-500/40 bg-red-500/5' : 'superficie-2 borde',
    )}>
      <div className="flex items-start gap-2.5">
        <Icono nombre={ICONO[propuesta.tipo]} size={17}
          className={cn('mt-0.5 shrink-0', peligro ? 'text-red-500' : 'txt-2')} />
        <p className="t-fila txt leading-snug flex-1">{propuesta.resumen}</p>
      </div>

      {editando && propuesta.tipo === 'movimiento' && !propuesta.estado && (
        <EditarMovimiento
          datos={propuesta.datos}
          alGuardar={(datos) => {
            alCorregir({ ...propuesta, datos, resumen: resumenMovimiento(datos, { moneda, cuenta, categoria }) });
            setEditando(false);
          }}
        />
      )}

      {propuesta.estado ? (
        <p className={cn(
          't-nota font-semibold mt-2',
          propuesta.estado === 'hecho' ? 'text-marca-700 dark:text-marca-500' : 'txt-3',
        )}>
          {propuesta.estado === 'hecho' ? 'Hecho' : propuesta.estado === 'vencida' ? 'Ya no está disponible' : 'No se hizo'}
        </p>
      ) : !editando && (
        <div className="flex gap-2 mt-2.5">
          <button
            onClick={() => void hacer()}
            disabled={ocupado}
            className={cn(
              'flex-[2] min-h-11 rounded-xl text-white t-fila font-semibold disabled:opacity-50 active:scale-[0.98]',
              peligro ? 'bg-red-600' : 'bg-marca-600',
            )}
          >
            {textoSi}
          </button>
          {propuesta.tipo === 'movimiento' && (
            <button
              onClick={() => setEditando(true)}
              disabled={ocupado}
              aria-label="Corregir antes"
              className="w-11 min-h-11 rounded-xl superficie borde border txt-2 flex items-center justify-center disabled:opacity-50"
            >
              <Icono nombre="pencil" size={16} />
            </button>
          )}
          <button
            onClick={() => alResolver('no')}
            disabled={ocupado}
            className="flex-1 min-h-11 rounded-xl superficie borde border txt-2 t-fila font-medium disabled:opacity-50 active:scale-[0.98]"
          >
            No
          </button>
        </div>
      )}
    </div>
  );
}

/** Corregir un movimiento propuesto antes de aceptarlo. */
function EditarMovimiento({ datos, alGuardar }: {
  datos: Extract<Propuesta, { tipo: 'movimiento' }>['datos'];
  alGuardar: (d: Extract<Propuesta, { tipo: 'movimiento' }>['datos']) => void;
}) {
  const { accounts, categories, members, household } = useStore();
  const moneda = household?.currency ?? 'USD';
  const [monto, setMonto] = useState(montoPlano(datos.amountMinor, moneda));
  const [descripcion, setDescripcion] = useState(datos.description);
  const [fecha, setFecha] = useState(aInputDate(datos.date));
  const [accountId, setAccountId] = useState(datos.accountId);
  const [categoryId, setCategoryId] = useState(datos.categoryId ?? '');
  const tipoCat = datos.type === TxType.INGRESO ? 'ingreso' : 'gasto';
  const minor = parseMonto(monto, moneda);
  const campo = 'w-full min-h-11 px-3 rounded-xl superficie borde border txt t-campo';
  const nombre = (a: { name: string; owner: string }) => {
    const d = members.find((m) => m.id === a.owner)?.displayName;
    return d ? `${a.name} · ${d}` : a.name;
  };

  return (
    <div className="mt-3 space-y-2">
      <input className={campo} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} aria-label="Monto" />
      <input className={campo} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} aria-label="Descripción" />
      <input className={campo} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} aria-label="Fecha" />
      <select className={campo} value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Cuenta">
        {accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{nombre(a)}</option>)}
      </select>
      {datos.type !== TxType.TRANSFERENCIA && (
        <select className={campo} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Categoría">
          <option value="">Sin categoría</option>
          {categories.filter((c) => !c.archived && c.type === tipoCat).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <button
        disabled={minor === null || minor <= 0}
        onClick={() => alGuardar({
          ...datos, amountMinor: minor ?? datos.amountMinor, description: descripcion.trim() || datos.description,
          date: deInputDate(fecha), accountId, categoryId: categoryId || null,
        })}
        className="w-full min-h-11 rounded-xl bg-marca-600 text-white t-fila font-semibold disabled:opacity-50"
      >
        Listo
      </button>
    </div>
  );
}

export function TextoConsejero({ texto, alVerMovimiento, alResolver, alCorregir }: {
  texto: string;
  alVerMovimiento: (tx: Transaction) => void;
  /** Cuando dicen sí o no a la propuesta número `indice`. */
  alResolver: (indice: number, estado: 'hecho' | 'no') => void;
  /** Cuando corrigen los datos de la propuesta número `indice` antes de aceptarla. */
  alCorregir: (indice: number, p: Propuesta) => void;
}) {
  const tramos = partir(texto);
  return (
    <>
      {tramos.map((t, i) => {
        if ('texto' in t) return <ConCodigos key={i} texto={t.texto} alVerMovimiento={alVerMovimiento} />;
        // Un «buscando…» solo se ve si es lo último que llegó.
        if ('estado' in t) {
          return i === tramos.length - 1
            ? (
              <span key={i} className="flex items-center gap-2 t-nota txt-3 mt-1" role="status">
                <span className="inline-flex gap-0.5" aria-hidden>
                  {[0, 1, 2].map((p) => (
                    <span key={p} className="w-1 h-1 rounded-full bg-current animate-pulse"
                      style={{ animationDelay: `${p * 150}ms` }} />
                  ))}
                </span>
                {t.estado}
              </span>
            )
            : null;
        }
        return (
          <TarjetaPropuesta key={i} propuesta={t.propuesta}
            alResolver={(e) => alResolver(t.indice, e)}
            alCorregir={(p) => alCorregir(t.indice, p)} />
        );
      })}
    </>
  );
}
