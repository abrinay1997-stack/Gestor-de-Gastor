/**
 * El consejero en el Inicio: lo que dice esta semana y lo que conviene mirar.
 *
 * El consejo de la semana lo escribe Claude una sola vez por semana (el
 * servidor lo guarda; abrir el Inicio otra vez no vuelve a pagarlo). Los
 * avisos son reglas fijas calculadas en el teléfono: no cuestan nada y están
 * al día con cada movimiento. Ver shared/avisos.ts.
 */

import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../store/store.tsx';
import { api } from '../../api/client.ts';
import { calcularAvisos, type Aviso } from '@shared/avisos';
import type { Transaction } from '@shared/types';
import { Icono, Tarjeta } from '../ui/base.tsx';
import { cn } from '../../lib/utils.ts';

/**
 * Para no pedirlo de nuevo en cada visita al Inicio. Vale unas horas y es de
 * una persona: con la app abierta de un día para otro, o al entrar el otro, se
 * vuelve a pedir (el servidor igual lo tiene guardado y no lo paga dos veces).
 */
let enMemoria: { texto: string | null; de: string; en: number } | null = null;
const VIGENCIA = 6 * 3_600_000;

export function TarjetaConsejero({ alVerMovimiento, alPreguntar }: {
  alVerMovimiento: (tx: Transaction) => void;
  alPreguntar: () => void;
}) {
  const {
    transactions, accounts, adjustments, jars, recurring, categoriasTodas, entities,
    household, avisosDescartados, descartarAviso, me,
  } = useStore();
  const yo = me?.id ?? '';
  const vigente = enMemoria && enMemoria.de === yo && Date.now() - enMemoria.en < VIGENCIA;
  const [consejo, setConsejo] = useState<string | null | undefined>(vigente ? enMemoria!.texto : undefined);
  const [todos, setTodos] = useState(false);

  useEffect(() => {
    if (enMemoria && enMemoria.de === yo && Date.now() - enMemoria.en < VIGENCIA) return;
    api.consejoSemana()
      .then((r) => { enMemoria = { texto: r.texto, de: yo, en: Date.now() }; setConsejo(r.texto); })
      .catch(() => setConsejo(null));
  }, [yo]);

  const avisos = useMemo(() => calcularAvisos({
    transactions, accounts: accounts.filter((a) => !a.archived), adjustments: adjustments ?? [],
    jars, recurring, categorias: categoriasTodas, entidades: entities,
    moneda: household?.currency ?? 'USD', descartados: new Set(avisosDescartados),
  }), [transactions, accounts, adjustments, jars, recurring, categoriasTodas, entities, household, avisosDescartados]);

  if (consejo === null && avisos.length === 0) return null;
  const visibles = todos ? avisos : avisos.slice(0, 3);

  return (
    <Tarjeta>
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 className="t-seccion font-semibold txt">Tu consejero</h2>
        <button
          onClick={alPreguntar}
          className="min-h-11 -my-2 px-1 t-nota font-medium text-marca-700 dark:text-marca-500 flex items-center gap-1"
        >
          Preguntarle <Icono nombre="chevron-right" size={15} />
        </button>
      </div>

      {consejo === undefined ? (
        <div className="space-y-2 py-1" aria-label="Cargando el consejo de la semana">
          <div className="h-3.5 rounded superficie-2 w-full animate-pulse" />
          <div className="h-3.5 rounded superficie-2 w-4/5 animate-pulse" />
        </div>
      ) : consejo ? (
        <p className="t-fila txt leading-relaxed">{consejo}</p>
      ) : null}

      {avisos.length > 0 && (
        <div className={cn('divide-y divide-[var(--borde)]', consejo !== null && 'mt-3 border-t borde')}>
          {visibles.map((a) => (
            <FilaAviso key={a.clave} aviso={a} alVerMovimiento={alVerMovimiento}
              alDescartar={() => void descartarAviso(a.clave)} />
          ))}
        </div>
      )}
      {avisos.length > 3 && (
        <button
          onClick={() => setTodos((v) => !v)}
          className="w-full min-h-11 t-nota font-medium text-marca-700 dark:text-marca-500"
        >
          {todos ? 'Ver menos' : `Ver los ${avisos.length} avisos`}
        </button>
      )}
    </Tarjeta>
  );
}

function FilaAviso({ aviso, alVerMovimiento, alDescartar }: {
  aviso: Aviso; alVerMovimiento: (tx: Transaction) => void; alDescartar: () => void;
}) {
  const { transactions } = useStore();
  const color = aviso.nivel === 'rojo' ? 'bg-red-500' : aviso.nivel === 'ambar' ? 'bg-amber-500' : 'bg-sky-500';
  return (
    <div className="flex items-start gap-3 py-2.5">
      <span className={cn('w-2 h-2 rounded-full shrink-0 mt-2', color)} />
      <div className="flex-1 min-w-0">
        <p className="t-fila txt-2 leading-snug">{aviso.texto}</p>
        {aviso.codigos.length > 0 && (
          <div className="flex gap-1.5 mt-1.5">
            {aviso.codigos.map((c) => {
              const tx = transactions.find((t) => t.code === c);
              return (
                <button
                  key={c}
                  disabled={!tx}
                  onClick={() => tx && alVerMovimiento(tx)}
                  className="px-2 min-h-8 rounded-md superficie-2 borde border t-nota font-semibold tabular text-marca-700 dark:text-marca-500"
                >
                  {c}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <button
        onClick={alDescartar}
        aria-label="Está bien así"
        title="Está bien así"
        className="w-11 h-11 -mr-2 -mt-2 flex items-center justify-center txt-3 shrink-0"
      >
        <Icono nombre="x" size={15} />
      </button>
    </div>
  );
}
