/**
 * El objetivo del mes, arriba en Jarras.
 *
 * Tres pasos, y cada uno destraba el siguiente:
 *
 * 1. «Ya estamos al día»: registraron todo y las cuentas cuadran con el banco.
 * 2. El objetivo del mes: ahorrar, levantar capital, un presupuesto, deudas…
 * 3. El plan del consejero: traspasos entre jarras (cada uno con su «Aplicar»)
 *    y misiones con su avance.
 *
 * Nada de esto toca cuentas ni movimientos: un traspaso entre jarras solo
 * cambia para qué está guardada la plata. Ver worker/routes/plan.ts.
 */

import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../store/store.tsx';
import { api, type PlanDelMes } from '../../api/client.ts';
import { formatMonto, parseMonto } from '@shared/money';
import { claveMes, transaccionesDelMes } from '@shared/domain';
import { TxType } from '@shared/types';
import { Barra, Boton, Campo, Icono, Tarjeta } from '../ui/base.tsx';
import { useConfirmar } from '../ui/confirmar.tsx';
import { MontoAnimado } from '../ui/numero.tsx';
import { cn } from '../../lib/utils.ts';

const OBJETIVOS: { id: string; etiqueta: string; emoji: string }[] = [
  { id: 'ahorrar', etiqueta: 'Ahorrar', emoji: '💰' },
  { id: 'capital', etiqueta: 'Levantar capital', emoji: '📈' },
  { id: 'presupuesto', etiqueta: 'Cumplir un presupuesto', emoji: '🎯' },
  { id: 'deudas', etiqueta: 'Pagar deudas', emoji: '💳' },
  { id: 'otro', etiqueta: 'Otro', emoji: '✍️' },
];

/**
 * Lo último que se trajo del servidor. Se pide apenas abre la app (ver
 * precargarPlan en App.tsx), así que al llegar a la pantalla la tarjeta ya
 * está completa y no aparece de golpe después de lo demás.
 */
let guardado: PlanDelMes | null = null;
let enCamino: Promise<PlanDelMes | null> | null = null;

export function precargarPlan(): Promise<PlanDelMes | null> {
  const mes = claveMes(Date.now());
  if (guardado?.mes === mes) return Promise.resolve(guardado);
  enCamino ??= api.plan(mes)
    .then((d) => { guardado = d; return d; })
    .catch(() => null)
    .finally(() => { enCamino = null; });
  return enCamino;
}

const nombreMes = (mes: string) =>
  new Date(`${mes}-15T12:00:00`).toLocaleDateString('es', { month: 'long' });

export function TarjetaObjetivo() {
  const {
    jars, transactions, recurring, members, household, categoriasTodas, traspasarEntreJarras, avisar,
  } = useStore();
  const moneda = household?.currency ?? 'USD';
  const confirmar = useConfirmar();
  const mes = claveMes(Date.now());

  const [datos, setDatosLocal] = useState<PlanDelMes | null>(guardado?.mes === mes ? guardado : null);
  const setDatos = (d: PlanDelMes) => { guardado = d; setDatosLocal(d); };
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [eligiendo, setEligiendo] = useState(false);
  const [tipo, setTipo] = useState('ahorrar');
  const [detalle, setDetalle] = useState('');
  const [meta, setMeta] = useState('');
  // Se plantea una vez al mes y después solo se consulta: cerrada por
  // defecto, se abre al tocarla.
  const [abierta, setAbierta] = useState(false);

  // Si ya estaba precargado no se vuelve a pedir al entrar; igual se refresca
  // por detrás, por si el otro teléfono cambió algo.
  useEffect(() => {
    void precargarPlan().then((d) => { if (d) setDatosLocal(d); });
    api.plan(mes).then(setDatos).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes]);

  // Lo que todavía no está al día: pagos habituales pendientes. Se avisa
  // antes de conciliar, no se prohíbe: ellos deciden.
  const pendientes = useMemo(
    () => recurring.filter((r) => r.active && r.esperandoDesde !== null).length,
    [recurring],
  );

  const gastoDelMes = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of transaccionesDelMes(transactions, mes)) {
      if (t.type === TxType.GASTO && t.categoryId) m.set(t.categoryId, (m.get(t.categoryId) ?? 0) + t.amountMinor);
    }
    return m;
  }, [transactions, mes]);

  async function hacer(clave: string, f: () => Promise<PlanDelMes>) {
    setOcupado(clave);
    try { setDatos(await f()); } catch (e) { avisar(e instanceof Error ? e.message : 'No se pudo'); } finally { setOcupado(null); }
  }

  async function conciliar() {
    const ok = await confirmar({
      titulo: '¿Ya están al día?',
      detalle: (pendientes > 0
        ? `Ojo: hay ${pendientes} pago${pendientes === 1 ? '' : 's'} habitual${pendientes === 1 ? '' : 'es'} sin confirmar en el banco. `
        : '')
        + 'Confirmen que registraron todos los gastos e ingresos y que el saldo de cada cuenta es el mismo que en el banco.',
      confirmar: 'Sí, conciliamos',
    });
    if (ok === true) await hacer('conciliar', () => api.conciliar(mes));
  }

  async function guardarObjetivo() {
    const metaMinor = meta.trim() ? parseMonto(meta, moneda) : null;
    await hacer('objetivo', () => api.guardarObjetivo({ mes, tipo, detalle: detalle.trim() || null, metaMinor }));
    setEligiendo(false);
  }

  async function aplicar(i: number) {
    const t = datos?.plan?.traspasos[i];
    if (!t) return;
    setOcupado(`t${i}`);
    try {
      await traspasarEntreJarras({
        fromJarId: t.desdeId, toJarId: t.haciaId, amountMinor: t.montoMinor,
        note: `Plan de ${nombreMes(mes)}: ${t.motivo}`.slice(0, 200),
      });
      setDatos(await api.marcarTraspasoPlan(mes, i));
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo aplicar');
    } finally {
      setOcupado(null);
    }
  }

  // Mientras tanto, un esqueleto del mismo tamaño: así nada salta al llegar.
  if (!datos) {
    return (
      <Tarjeta borde={1}>
        <div className="h-5 w-44 rounded superficie-2 animate-pulse mb-4" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-3 mb-4 last:mb-0">
            <div className="w-6 h-6 rounded-full superficie-2 animate-pulse shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-32 rounded superficie-2 animate-pulse" />
              <div className="h-3.5 w-full rounded superficie-2 animate-pulse" />
            </div>
          </div>
        ))}
      </Tarjeta>
    );
  }
  const { conciliacion, objetivo, plan, misiones } = datos;
  const jarra = (id: string | null) => jars.find((j) => j.id === id);
  const quien = (id: string) => members.find((m) => m.id === id)?.displayName ?? '';
  const obj = OBJETIVOS.find((o) => o.id === objetivo?.tipo);

  // Lo que se ve con la tarjeta cerrada: dónde van, en una línea.
  const estado = !conciliacion ? 'Falta ponerse al día'
    : !objetivo ? 'Falta elegir el objetivo'
      : `${obj?.emoji ?? ''} ${obj?.etiqueta ?? ''}${objetivo.metaMinor ? ` · ${formatMonto(objetivo.metaMinor, moneda)}` : ''}${plan ? '' : ' · falta el plan'}`;

  return (
    <Tarjeta principal borde={1} emoji={1}>
      <button
        type="button"
        onClick={() => setAbierta((a) => !a)}
        aria-expanded={abierta}
        className="w-full flex items-center gap-3 text-left -my-1 py-1"
      >
        <div className="flex-1 min-w-0">
          <h2 className="t-seccion font-semibold txt first-letter:uppercase">
            Objetivo de {nombreMes(mes)}
          </h2>
          {!abierta && <p className="t-nota txt-3 truncate mt-0.5">{estado.trim()}</p>}
        </div>
        <Icono
          nombre="chevron-down"
          size={20}
          className={cn('txt-3 shrink-0 transition-transform duration-300', abierta && 'rotate-180')}
        />
      </button>

      <div className={cn('grid transition-[grid-template-rows] duration-300 ease-out', abierta ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
      <div className="overflow-hidden" inert={!abierta}>
      <div className="pt-3">

      {/* 1. Conciliar */}
      <Paso hecho={Boolean(conciliacion)} numero={1} titulo="Estamos al día">
        {conciliacion ? (
          <p className="t-nota txt-3">
            Conciliado el {new Date(conciliacion.fecha).toLocaleDateString('es', { day: 'numeric', month: 'short' })}
            {quien(conciliacion.memberId) && ` por ${quien(conciliacion.memberId)}`}
            {conciliacion.movimientosDespues > 0 && ` · ${conciliacion.movimientosDespues} movimiento${conciliacion.movimientosDespues === 1 ? '' : 's'} después`}
            {' · '}
            <button className="text-marca-700 dark:text-marca-500 font-medium" onClick={() => void conciliar()}>
              Conciliar de nuevo
            </button>
          </p>
        ) : (
          <>
            <p className="t-nota txt-3 mb-2">
              Registren todo y revisen que cada cuenta cuadre con el banco. Sin esto no hay plan:
              sería planear sobre números que no son.
            </p>
            <Boton onClick={() => void conciliar()} disabled={ocupado !== null} className="w-full min-h-11">
              {ocupado === 'conciliar' ? 'Guardando…' : 'Conciliamos: estamos al día'}
            </Boton>
          </>
        )}
      </Paso>

      {/* 2. Objetivo */}
      <Paso hecho={Boolean(objetivo) && !eligiendo} numero={2} titulo="El objetivo" bloqueado={!conciliacion}>
        {conciliacion && (objetivo && !eligiendo ? (
          <p className="t-nota txt-2">
            {obj?.emoji} <span className="font-semibold txt">{obj?.etiqueta}</span>
            {objetivo.metaMinor ? ` · ${formatMonto(objetivo.metaMinor, moneda)}` : ''}
            {objetivo.detalle && <span className="block txt-3">«{objetivo.detalle}»</span>}
            <button
              className="text-marca-700 dark:text-marca-500 font-medium mt-1"
              onClick={() => {
                setTipo(objetivo.tipo); setDetalle(objetivo.detalle ?? '');
                setMeta(objetivo.metaMinor ? String(objetivo.metaMinor / 100) : '');
                setEligiendo(true);
              }}
            >
              Cambiar
            </button>
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {OBJETIVOS.map((o) => (
                <button
                  key={o.id}
                  onClick={() => setTipo(o.id)}
                  className={cn(
                    'min-h-9 px-3 rounded-full t-nota font-medium border transition-all',
                    tipo === o.id ? 'bg-marca-600 text-white border-transparent' : 'superficie-2 borde txt-2',
                  )}
                >
                  {o.emoji} {o.etiqueta}
                </button>
              ))}
            </div>
            <Campo placeholder="Meta (opcional), ej. 200" value={meta} onChange={(e) => setMeta(e.target.value)} inputMode="decimal" />
            <Campo placeholder="En sus palabras (opcional)" value={detalle} onChange={(e) => setDetalle(e.target.value)} maxLength={300} />
            <Boton onClick={() => void guardarObjetivo()} disabled={ocupado !== null} className="w-full min-h-11">
              {ocupado === 'objetivo' ? 'Guardando…' : 'Este es el objetivo'}
            </Boton>
          </div>
        ))}
      </Paso>

      {/* 3. Plan */}
      <Paso hecho={Boolean(plan)} numero={3} titulo="El plan del consejero" bloqueado={!conciliacion || !objetivo} ultimo>
        {conciliacion && objetivo && (
          <div className="space-y-3">
            {plan?.resumen && <p className="t-fila txt-2 leading-snug">{plan.resumen}</p>}

            {plan && plan.traspasos.length > 0 && (
              <div className="space-y-2">
                <p className="t-nota font-medium txt-3">Mover entre jarras (no toca las cuentas)</p>
                {plan.traspasos.map((t, i) => (
                  <div key={i} className="rounded-2xl superficie-2 p-3 entra-suave" style={{ animationDelay: `${i * 70}ms` }}>
                    <div className="flex items-center gap-2 t-fila">
                      <span className="txt truncate">{jarra(t.desdeId)?.name ?? '¿?'}</span>
                      <Icono nombre="arrow-right" size={14} />
                      <span className="txt truncate flex-1">{jarra(t.haciaId)?.name ?? '¿?'}</span>
                      <span className="font-semibold tabular txt shrink-0">
                        <MontoAnimado minor={t.montoMinor} moneda={moneda} />
                      </span>
                    </div>
                    {t.motivo && <p className="t-nota txt-3 mt-1 leading-snug">{t.motivo}</p>}
                    <button
                      onClick={() => void aplicar(i)}
                      disabled={t.aplicado || ocupado !== null}
                      className={cn(
                        'mt-2 w-full min-h-9 rounded-xl t-nota font-medium transition-all',
                        t.aplicado ? 'txt-3 superficie borde border' : 'bg-marca-600 text-white active:scale-[0.97]',
                      )}
                    >
                      {t.aplicado ? '✓ Aplicado' : ocupado === `t${i}` ? 'Aplicando…' : 'Aplicar'}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {plan && plan.traspasos.length === 0 && (
              <p className="t-nota txt-3">Por ahora no conviene mover nada entre jarras.</p>
            )}

            {misiones.length > 0 && (
              <div className="space-y-2">
                <p className="t-nota font-medium txt-3">Misiones del mes</p>
                {misiones.map((m, i) => {
                  const avance = m.tipo === 'tope' && m.categoryId && m.metaMinor
                    ? { actual: gastoDelMes.get(m.categoryId) ?? 0, meta: m.metaMinor, tope: true }
                    : m.tipo === 'jarra' && m.jarId && m.metaMinor
                      ? { actual: Math.max(jarra(m.jarId)?.balanceMinor ?? 0, 0), meta: m.metaMinor, tope: false }
                      : null;
                  const cumplida = m.estado === 'cumplida';
                  const cat = categoriasTodas.find((c) => c.id === m.categoryId);
                  return (
                    <div key={m.id} className="rounded-2xl superficie-2 p-3 entra-suave" style={{ animationDelay: `${i * 70}ms` }}>
                      <div className="flex items-start gap-2">
                        <button
                          onClick={() => void hacer(m.id, () => api.estadoMision(m.id, cumplida ? 'activa' : 'cumplida'))}
                          aria-label={cumplida ? 'Marcar como pendiente' : 'Marcar como cumplida'}
                          className={cn(
                            'w-6 h-6 mt-0.5 rounded-full shrink-0 flex items-center justify-center border-[1.5px] transition-all',
                            cumplida ? 'bg-marca-600 border-transparent text-white' : 'border-gray-400 dark:border-gray-500',
                          )}
                        >
                          {cumplida && <Icono nombre="check" size={14} />}
                        </button>
                        <div className="flex-1 min-w-0">
                          <p className={cn('t-fila font-medium leading-snug', cumplida ? 'txt-3 line-through' : 'txt')}>{m.titulo}</p>
                          {m.detalle && <p className="t-nota txt-3 leading-snug mt-0.5">{m.detalle}</p>}
                        </div>
                        <button
                          onClick={() => void hacer(m.id, () => api.estadoMision(m.id, 'descartada'))}
                          aria-label="Descartar misión"
                          className="w-8 h-8 -mr-1.5 -mt-1 flex items-center justify-center txt-3 shrink-0"
                        >
                          <Icono nombre="x" size={14} />
                        </button>
                      </div>
                      {avance && (
                        <div className="mt-2 pl-8">
                          <div className="flex justify-between t-nota txt-3 mb-1 tabular">
                            <span>{avance.tope ? `Gastado en ${cat?.name ?? 'la categoría'}` : `En ${jarra(m.jarId)?.name ?? 'la jarra'}`}</span>
                            <span>
                              <MontoAnimado minor={avance.actual} moneda={moneda} /> / {formatMonto(avance.meta, moneda)}
                            </span>
                          </div>
                          <Barra ratio={avance.actual / avance.meta} color={avance.tope ? '#f59e0b' : '#10b981'} alerta={avance.tope} fina />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <Boton
              variante={plan ? 'secundario' : 'primario'}
              onClick={() => void hacer('plan', () => api.generarPlan(mes))}
              disabled={ocupado !== null}
              className="w-full min-h-11"
            >
              {ocupado === 'plan' ? 'El consejero está armando el plan…' : plan ? 'Pedir otro plan' : 'Pedir el plan al consejero'}
            </Boton>
          </div>
        )}
      </Paso>
      </div>
      </div>
      </div>
    </Tarjeta>
  );
}

function Paso({ numero, titulo, hecho, bloqueado = false, ultimo = false, children }: {
  numero: number; titulo: string; hecho: boolean; bloqueado?: boolean; ultimo?: boolean; children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        <span className={cn(
          'w-6 h-6 rounded-full flex items-center justify-center t-nota font-semibold shrink-0 transition-all duration-500',
          hecho ? 'bg-marca-600 text-white' : bloqueado ? 'superficie-2 txt-3' : 'border-[1.5px] border-marca-500 text-marca-700 dark:text-marca-500',
        )}>
          {hecho ? <Icono nombre="check" size={13} /> : numero}
        </span>
        {!ultimo && <span className="w-px flex-1 my-1 bg-[var(--borde)]" />}
      </div>
      <div className={cn('flex-1 min-w-0', !ultimo && 'pb-4', bloqueado && 'opacity-50')}>
        <p className="t-fila font-semibold txt mb-1">{titulo}</p>
        {bloqueado ? <p className="t-nota txt-3">Primero el paso anterior.</p> : children}
      </div>
    </div>
  );
}
