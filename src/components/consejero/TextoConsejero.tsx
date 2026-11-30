/**
 * Lo que escribe el consejero, dibujado.
 *
 * Dos cosas viajan dentro del texto y acá se convierten en algo tocable:
 *
 *   [DKE96]            el código de un movimiento: un botón que lo abre.
 *   ␞{...propuesta}␞   una acción que propuso (registrar un gasto, confirmar
 *                      un pago en el banco, pasar plata entre jarras): una
 *                      tarjeta con «Sí» y «No». Nada se hace sin el «Sí».
 *
 * Ver SEPARADOR en worker/routes/consejo.ts.
 */

import { useState } from 'react';
import { useStore } from '../../store/store.tsx';
import { TxType, type Transaction } from '@shared/types';
import { Icono } from '../ui/base.tsx';
import { cn } from '../../lib/utils.ts';

export const SEPARADOR = '\u001e';

export type Propuesta = { resumen: string; estado?: 'hecho' | 'no' | 'vencida' } & (
  | { tipo: 'movimiento'; datos: {
    type: number; amountMinor: number; accountId: string; categoryId: string | null;
    description: string; date: number; } }
  | { tipo: 'confirmar'; txId: string }
  | { tipo: 'traspaso'; fromJarId: string; toJarId: string; amountMinor: number }
);

/** Parte el texto en tramos de texto y propuestas. */
export function partir(texto: string): ({ texto: string } | { propuesta: Propuesta; indice: number })[] {
  const tramos = texto.split(SEPARADOR);
  const out: ({ texto: string } | { propuesta: Propuesta; indice: number })[] = [];
  let n = 0;
  tramos.forEach((t, i) => {
    if (i % 2 === 0) { if (t) out.push({ texto: t }); return; }
    try { out.push({ propuesta: JSON.parse(t) as Propuesta, indice: n++ }); }
    catch { /* una propuesta a medio llegar: se dibuja cuando termine */ }
  });
  return out;
}

/** Reemplaza el estado de la propuesta número `indice` dentro del texto. */
export function marcarPropuesta(texto: string, indice: number, estado: 'hecho' | 'no'): string {
  const tramos = texto.split(SEPARADOR);
  let n = 0;
  return tramos.map((t, i) => {
    if (i % 2 === 0) return t;
    if (n++ !== indice) return t;
    try { return JSON.stringify({ ...JSON.parse(t), estado }); } catch { return t; }
  }).join(SEPARADOR);
}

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

function ConCodigos({ texto, alVerMovimiento }: {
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

function TarjetaPropuesta({ propuesta, alResolver }: {
  propuesta: Propuesta; alResolver: (estado: 'hecho' | 'no') => void;
}) {
  const { guardarTx, confirmarPago, traspasarEntreJarras, avisar } = useStore();
  const [ocupado, setOcupado] = useState(false);

  async function hacer() {
    setOcupado(true);
    try {
      if (propuesta.tipo === 'movimiento') {
        const d = propuesta.datos;
        await guardarTx({
          type: d.type as TxType, amountMinor: d.amountMinor, accountId: d.accountId,
          destAccountId: null, destAmountMinor: null, categoryId: d.categoryId, jarId: null,
          // Un ingreso se reparte, igual que al cargarlo a mano; si su economía
          // no tiene jarras, el servidor lo apaga solo.
          budgetId: null, distributeToJars: d.type === TxType.INGRESO, description: d.description, notes: null,
          date: d.date, paidBy: null, recurringId: null, entityId: null,
        });
      } else if (propuesta.tipo === 'confirmar') {
        await confirmarPago(propuesta.txId, true);
      } else {
        await traspasarEntreJarras({
          fromJarId: propuesta.fromJarId, toJarId: propuesta.toJarId, amountMinor: propuesta.amountMinor,
        });
      }
      alResolver('hecho');
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo hacer');
    } finally {
      setOcupado(false);
    }
  }

  const icono = propuesta.tipo === 'movimiento' ? 'receipt-text'
    : propuesta.tipo === 'confirmar' ? 'check' : 'arrow-left-right';

  return (
    <div className="my-2 rounded-2xl superficie-2 borde border p-3 not-prose whitespace-normal">
      <div className="flex items-start gap-2.5">
        <Icono nombre={icono} size={17} className="txt-2 mt-0.5 shrink-0" />
        <p className="t-fila txt leading-snug flex-1">{propuesta.resumen}</p>
      </div>
      {propuesta.estado ? (
        <p className={cn(
          't-nota font-semibold mt-2',
          propuesta.estado === 'hecho' ? 'text-marca-700 dark:text-marca-500' : 'txt-3',
        )}>
          {propuesta.estado === 'hecho' ? 'Hecho' : propuesta.estado === 'vencida' ? 'Ya no está disponible' : 'No se hizo'}
        </p>
      ) : (
        <div className="flex gap-2 mt-2.5">
          <button
            onClick={() => void hacer()}
            disabled={ocupado}
            className="flex-1 min-h-11 rounded-xl bg-marca-600 text-white t-fila font-semibold disabled:opacity-50 active:scale-[0.98]"
          >
            Sí, hacerlo
          </button>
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

export function TextoConsejero({ texto, alVerMovimiento, alResolver }: {
  texto: string;
  alVerMovimiento: (tx: Transaction) => void;
  /** Cuando dicen sí o no a la propuesta número `indice`. */
  alResolver: (indice: number, estado: 'hecho' | 'no') => void;
}) {
  return (
    <>
      {partir(texto).map((t, i) => ('texto' in t
        ? <ConCodigos key={i} texto={t.texto} alVerMovimiento={alVerMovimiento} />
        : <TarjetaPropuesta key={i} propuesta={t.propuesta} alResolver={(e) => alResolver(t.indice, e)} />))}
    </>
  );
}
