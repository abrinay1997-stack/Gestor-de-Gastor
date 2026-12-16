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
type Consejo = { titulo: string; texto: string; accion: string };
let enMemoria: { consejos: Consejo[]; clave: string; de: string; en: number } | null = null;
const VIGENCIA = 6 * 3_600_000;

/** Se pide apenas abre la app, para que la tarjeta llegue completa. */
export function precargarConsejo(yo: string): void {
  if (!yo || (enMemoria && enMemoria.de === yo && Date.now() - enMemoria.en < VIGENCIA)) return;
  api.consejoSemana()
    .then((r) => { enMemoria = { consejos: r.consejos, clave: r.clave, de: yo, en: Date.now() }; })
    .catch(() => {});
}

export function TarjetaConsejero({ alVerMovimiento, alPreguntar, conEnlace = true }: {
  alVerMovimiento: (tx: Transaction) => void;
  alPreguntar: (pregunta?: string) => void;
  /** «Preguntarle ›». Sobra cuando la tarjeta ya está en la pantalla del consejero. */
  conEnlace?: boolean;
}) {
  const {
    transactions, accounts, adjustments, jars, recurring, categoriasTodas, entities,
    household, avisosDescartados, descartarAviso, me,
  } = useStore();
  const yo = me?.id ?? '';
  const vigente = enMemoria && enMemoria.de === yo && Date.now() - enMemoria.en < VIGENCIA;
  const [consejos, setConsejos] = useState<Consejo[] | null | undefined>(vigente ? enMemoria!.consejos : undefined);
  const [clave, setClave] = useState(vigente ? enMemoria!.clave : '');
  const [todos, setTodos] = useState(false);
  const [actualizando, setActualizando] = useState(false);

  const traer = (nuevo: boolean) => api.consejoSemana(nuevo)
    .then((r) => {
      enMemoria = { consejos: r.consejos, clave: r.clave, de: yo, en: Date.now() };
      setConsejos(r.consejos);
      setClave(r.clave);
    });

  useEffect(() => {
    if (enMemoria && enMemoria.de === yo && Date.now() - enMemoria.en < VIGENCIA) return;
    traer(false).catch(() => setConsejos(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yo]);

  async function actualizar() {
    setActualizando(true);
    try { await traer(true); } catch { /* se queda con los que había */ } finally { setActualizando(false); }
  }

  // Cada consejo se descarta solo, y queda descartado para los dos (como los avisos).
  const claveDe = (c: Consejo) => `consejo:${clave}:${c.titulo || c.texto.slice(0, 40)}`;
  const descartados = new Set(avisosDescartados);
  const vivos = (consejos ?? []).filter((c) => !descartados.has(claveDe(c)));

  const avisos = useMemo(() => calcularAvisos({
    transactions, accounts: accounts.filter((a) => !a.archived), adjustments: adjustments ?? [],
    jars, recurring, categorias: categoriasTodas, entidades: entities,
    moneda: household?.currency ?? 'USD', descartados: new Set(avisosDescartados),
  }), [transactions, accounts, adjustments, jars, recurring, categoriasTodas, entities, household, avisosDescartados]);

  if (consejos === null && avisos.length === 0) return null;
  const visibles = todos ? avisos : avisos.slice(0, 3);

  return (
    <Tarjeta borde={3}>
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 className="t-seccion font-semibold txt">Tu consejero</h2>
        <div className="flex items-center gap-1 -my-2">
          <button
            onClick={() => void actualizar()}
            disabled={actualizando || consejos === undefined}
            aria-label="Actualizar el análisis"
            title="Actualizar el análisis"
            className="w-11 h-11 flex items-center justify-center text-marca-700 dark:text-marca-500 disabled:opacity-50"
          >
            <span className={cn(actualizando && 'animate-spin')}><Icono nombre="refresh-cw" size={17} /></span>
          </button>
          {conEnlace && <button
            onClick={() => alPreguntar()}
            className="min-h-11 px-1 t-nota font-medium text-marca-700 dark:text-marca-500 flex items-center gap-1"
          >
            Preguntarle <Icono nombre="chevron-right" size={15} />
          </button>}
        </div>
      </div>

      {consejos === undefined || actualizando ? (
        <div className="space-y-2 py-1" aria-label="Analizando sus números">
          <div className="h-3.5 rounded superficie-2 w-full animate-pulse" />
          <div className="h-3.5 rounded superficie-2 w-4/5 animate-pulse" />
        </div>
      ) : vivos.length > 0 ? (
        <div className="space-y-2">
          {vivos.map((c) => (
            <FilaConsejo
              key={claveDe(c)}
              consejo={c}
              alDescartar={() => void descartarAviso(claveDe(c))}
              alAplicar={() => alPreguntar(
                `Ayúdame a aplicar este consejo, con los botones para confirmar: ${c.titulo} — ${c.texto} ${c.accion}`.trim(),
              )}
              alVerificar={() => alPreguntar(
                `Verifica este consejo con nuestros movimientos y dime si es correcto, con los números y códigos: ${c.titulo} — ${c.texto}`,
              )}
            />
          ))}
        </div>
      ) : consejos && consejos.length > 0 ? (
        <p className="t-nota txt-3 py-1">Ya revisaron todos los consejos. Toca ↻ para un análisis nuevo.</p>
      ) : null}

      {avisos.length > 0 && (
        <div className={cn('divide-y divide-[var(--borde)]', consejos !== null && 'mt-3 border-t borde')}>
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

/** Un consejo: título, una o dos frases, y qué hacer con él. */
function FilaConsejo({ consejo, alDescartar, alAplicar, alVerificar }: {
  consejo: Consejo; alDescartar: () => void; alAplicar: () => void; alVerificar: () => void;
}) {
  return (
    <div className="rounded-2xl superficie-2 p-3">
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          {consejo.titulo && <p className="t-fila font-semibold txt leading-snug">{consejo.titulo}</p>}
          <p className="t-fila txt-2 leading-snug mt-0.5">{consejo.texto}</p>
          {consejo.accion && <p className="t-nota txt-3 leading-snug mt-1">💡 {consejo.accion}</p>}
        </div>
        <button
          onClick={alDescartar}
          aria-label="Descartar este consejo"
          title="Descartar"
          className="w-9 h-9 -mr-1.5 -mt-1.5 flex items-center justify-center txt-3 shrink-0"
        >
          <Icono nombre="x" size={15} />
        </button>
      </div>
      <div className="flex gap-2 mt-2.5">
        <button
          onClick={alAplicar}
          className="flex-1 min-h-9 rounded-xl bg-marca-600 text-white t-nota font-medium active:scale-[0.97] transition-transform"
        >
          Aplicar
        </button>
        <button
          onClick={alVerificar}
          className="flex-1 min-h-9 rounded-xl superficie borde border txt-2 t-nota font-medium active:scale-[0.97] transition-transform"
        >
          Verificar
        </button>
      </div>
    </div>
  );
}
