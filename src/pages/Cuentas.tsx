/**
 * Cuentas del hogar.
 *
 * Separa activos de pasivos, algo que la version anterior no hacia: sumaba el
 * saldo de la tarjeta de credito al patrimonio como si fuera plata disponible.
 */

import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store/store.tsx';
import { api } from '../api/client.ts';
import { formatMonto, montoPlano, parseMonto } from '@shared/money';
import {
  ACCOUNT_CATEGORY_LABEL, AccountCategory, esActivo, type Account, type Adjustment,
} from '@shared/types';
import { calcularPatrimonio, saldoCorrido, saldosEn } from '@shared/domain';
import {
  Boton, Campo, COLORES, Ficha, FilaLista, Hoja, Icono, Lista, Selector, SelectorColor,
  Tarjeta, Vacio,
} from '../components/ui/base.tsx';
import { HeroPatrimonio } from './Inicio.tsx';
import { useDescartar } from './Ajustes.tsx';
import { cn } from '../lib/utils.ts';
import { MontoAnimado } from '../components/ui/numero.tsx';

/** Renglones de «Cuadrar con el banco» que se ven antes de pedir más. */
const RENGLONES = 30;

const ICONOS: Record<AccountCategory, string> = {
  [AccountCategory.EFECTIVO]: 'banknote',
  [AccountCategory.CUENTA_CORRIENTE]: 'landmark',
  [AccountCategory.TARJETA_CREDITO]: 'credit-card',
  [AccountCategory.AHORRO]: 'piggy-bank',
  [AccountCategory.INVERSION]: 'trending-up',
  [AccountCategory.DEUDA]: 'file-minus',
  [AccountCategory.POR_COBRAR]: 'hand-coins',
};

export function Cuentas() {
  const { accounts, household, members } = useStore();
  const moneda = household?.currency ?? 'USD';

  const [editando, setEditando] = useState<Account | null>(null);
  const [abierta, setAbierta] = useState(false);

  const activas = accounts.filter((c) => !c.archived);

  const activos = activas.filter((c) => esActivo(c.category));
  const pasivos = activas.filter((c) => !esActivo(c.category));

  const totalActivos = useMemo(
    () => activos.reduce((s, c) => s + c.balanceMinor, 0), [activos],
  );
  // Los saldos de pasivo son negativos (consumir con la tarjeta resta). Para
  // mostrarlos bajo "lo que debes" se invierte el signo: "$450" se lee mejor
  // que "-$450" debajo de esa etiqueta.
  const totalPasivos = useMemo(
    () => -pasivos.reduce((s, c) => s + c.balanceMinor, 0), [pasivos],
  );
  const patrimonio = useMemo(() => calcularPatrimonio(accounts), [accounts]);

  const abrirNueva = () => { setEditando(null); setAbierta(true); };
  const abrirEdicion = (c: Account) => { setEditando(c); setAbierta(true); };

  return (
    <div className="space-y-3">
      {activas.length === 0 ? (
        <Tarjeta>
          <Vacio
            icono="wallet"
            titulo="Sin cuentas todavía"
            texto="Crea una cuenta para empezar a registrar movimientos: efectivo, banco, tarjeta."
            accion={<Boton onClick={abrirNueva}>Crear la primera</Boton>}
          />
        </Tarjeta>
      ) : (
        <>
          {/* El MISMO bloque que corona el Inicio, no una version parecida.
              Es el mismo numero: si en una pantalla es una tarjeta de color y
              en la otra un texto gris, parecen dos datos distintos. */}
          <HeroPatrimonio
            montoMinor={patrimonio}
            moneda={moneda}
            /* A la izquierda, no centrado: esta tarjeta lleva además el botón
               de «Cuenta». Centrar el número con un botón encima de su mitad
               derecha lo hacía VER corrido; con el número a la izquierda y el
               botón a la derecha cada uno ocupa su lado. */
            alineacion="izquierda"
            accion={(
              /* Con la palabra, no solo el «+»: el botón flotante de abajo
                 también es un «+» y significa otra cosa (un movimiento). Dos
                 cruces iguales en la misma pantalla se prestan a confusión. */
              /* Ya no vive sobre verde, así que deja de ser un botón
                 translúcido —que sobre blanco no se veía— y pasa a ser el
                 acento de la pantalla: el verde de la marca, en el texto. */
              <button
                onClick={abrirNueva}
                className="min-h-9 pl-2.5 pr-3 rounded-full superficie-2 borde border text-marca-700 dark:text-marca-500 flex items-center gap-1 t-fila font-medium active:scale-[0.94] transition-transform duration-100"
              >
                <Icono nombre="plus" size={16} /> Cuenta
              </button>
            )}
            extra={pasivos.length > 0 ? (
              <div className="grid grid-cols-2 gap-3 mt-4 pt-3.5 border-t borde">
                <div>
                  <p className="t-nota txt-3 mb-0.5">Tienes</p>
                  <p className="t-seccion font-semibold tabular txt"><MontoAnimado minor={totalActivos} moneda={moneda} /></p>
                </div>
                <div>
                  <p className="t-nota txt-3 mb-0.5">Debes</p>
                  <p className="t-seccion font-semibold tabular txt"><MontoAnimado minor={totalPasivos} moneda={moneda} /></p>
                </div>
              </div>
            ) : undefined}
          />

          {activos.length > 0 && (
            <Grupo cuentas={activos} alTocar={abrirEdicion} members={members} />
          )}
          {pasivos.length > 0 && (
            <Grupo titulo="Lo que debes" cuentas={pasivos} alTocar={abrirEdicion} members={members} />
          )}
        </>
      )}

      <FormularioCuenta
        abierta={abierta}
        alCerrar={() => setAbierta(false)}
        editando={editando}
      />
    </div>
  );
}

function Grupo({ titulo, cuentas, alTocar, members }: {
  /** Solo cuando distingue algo. Con un grupo solo, decir «lo que tienes»
      encima de la lista de cuentas es nombrar lo que ya se ve. */
  titulo?: string;
  cuentas: Account[];
  alTocar: (c: Account) => void;
  members: { id: string; displayName: string }[];
}) {
  return (
    <Lista titulo={titulo}>
      {cuentas.map((c) => {
          /* Con una sola persona en la casa, TODAS las cuentas son
             «Compartida» y la palabra sale en cada fila sin separar ninguna
             de otra. Misma regla que en los movimientos. */
          const dueno = members.length <= 1
            ? null
            : c.owner === 'compartida'
              ? 'Compartida'
              : members.find((m) => m.id === c.owner)?.displayName ?? 'Personal';
          return (
            <FilaLista key={c.id} onClick={() => alTocar(c)}>
              <div className="flex items-center gap-3 px-4 py-3">
              <Ficha color={c.color} icono={c.icon} size={40} />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="t-fila font-medium txt truncate">{c.name}</p>
                  <p className={cn(
                    't-fila font-semibold tabular shrink-0',
                    c.balanceMinor < 0 ? 'text-red-500' : 'txt',
                  )}>
                    <MontoAnimado minor={c.balanceMinor} moneda={c.currency} />
                  </p>
                </div>
                <p className="t-nota txt-3 truncate mt-0.5">
                  {[ACCOUNT_CATEGORY_LABEL[c.category], dueno].filter(Boolean).join(' · ')}
                </p>
              </div>
              </div>
            </FilaLista>
          );
        })}
    </Lista>
  );
}

function FormularioCuenta({ abierta, alCerrar, editando }: {
  abierta: boolean; alCerrar: () => void; editando: Account | null;
}) {
  const { household, members, transactions, adjustments, guardarCuenta, ajustarSaldo, avisar } = useStore();
  const descartar = useDescartar();
  const moneda = household?.currency ?? 'USD';

  const [name, setName] = useState('');
  const [category, setCategory] = useState<AccountCategory>(AccountCategory.EFECTIVO);
  const [saldoTexto, setSaldoTexto] = useState('');
  const [nota, setNota] = useState('');
  const [fechaTexto, setFechaTexto] = useState(hoyTexto());
  const [color, setColor] = useState<string>(COLORES[0]);
  const [owner, setOwner] = useState('compartida');
  const [guardando, setGuardando] = useState(false);
  const [historial, setHistorial] = useState<Adjustment[]>([]);

  // Al editar, el campo del saldo muestra el saldo ACTUAL (el que se ve en la
  // lista), no el inicial. Es el numero que la persona quiere corregir: el
  // inicial es un dato interno que ya nadie recuerda despues del primer mes.
  const saldoDeReferencia = editando ? editando.balanceMinor : 0;

  useEffect(() => {
    if (!abierta) return;
    if (editando) {
      setName(editando.name);
      setCategory(editando.category);
      setSaldoTexto(montoPlano(editando.balanceMinor, moneda));
      setColor(editando.color);
      setOwner(editando.owner);
    } else {
      setName('');
      setCategory(AccountCategory.EFECTIVO);
      setSaldoTexto('');
      setColor(COLORES[0]);
      setOwner('compartida');
    }
    setNota('');
    setFechaTexto(hoyTexto());
    setHistorial([]);
  }, [abierta, editando, moneda]);

  // El historial se pide al abrir, no viene en el snapshot: son datos que se
  // miran una vez cada tanto y cargarlos siempre engordaria cada arranque.
  useEffect(() => {
    if (!abierta || !editando) return;
    let vigente = true;
    api.ajustesDeCuenta(editando.id)
      .then((r) => { if (vigente) setHistorial(r.adjustments); })
      .catch(() => { /* el historial es informativo: si falla, no molesta */ });
    return () => { vigente = false; };
  }, [abierta, editando]);

  const saldoMinor = parseMonto(saldoTexto || '0', moneda) ?? 0;
  const cambioElSaldo = editando !== null && saldoMinor !== saldoDeReferencia;
  // La corrección vale el día que el banco decía ese saldo. Si es un día
  // pasado, la diferencia se mide contra lo que la app tenía ESE día.
  const fechaCorreccion = fechaDeTexto(fechaTexto);
  const saldoEseDia = useMemo(() => {
    if (!editando) return 0;
    if (fechaTexto === hoyTexto()) return editando.balanceMinor;
    return saldosEn([editando], transactions, adjustments ?? [], fechaCorreccion).get(editando.id) ?? editando.balanceMinor;
  }, [editando, transactions, adjustments, fechaTexto, fechaCorreccion]);
  const diferencia = saldoMinor - saldoEseDia;
  const faltaNota = cambioElSaldo && nota.trim().length === 0;

  async function guardar() {
    if (!name.trim()) return;
    setGuardando(true);
    try {
      await guardarCuenta({
        name: name.trim(),
        category,
        currency: moneda,
        // En una cuenta nueva no hay movimientos, asi que el saldo que se
        // escribe ES el inicial. En una que ya existe el saldo no se toca por
        // aca: va por el ajuste, que ademas deja constancia.
        ...(editando ? {} : { initialBalanceMinor: saldoMinor }),
        color,
        icon: ICONOS[category],
        owner,
      }, editando?.id);

      if (editando && cambioElSaldo) {
        await ajustarSaldo(editando.id, saldoMinor, nota.trim(),
          fechaTexto === hoyTexto() ? undefined : fechaCorreccion);
      }
      alCerrar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  }

  async function tirar() {
    if (!editando) return;
    // El mismo diálogo que las categorías y las economías: una sola pregunta,
    // y lo que tenga movimientos se queda guardado en vez de borrarse.
    const enUso = transactions.filter(
      (t) => t.accountId === editando.id || t.destAccountId === editando.id,
    ).length;
    await descartar('cuenta', editando.id, editando.name, enUso);
    alCerrar();
  }

  return (
    <Hoja abierta={abierta} alCerrar={alCerrar} titulo={editando ? 'Editar cuenta' : 'Nueva cuenta'}>
      <div className="space-y-3">
        <Campo
          etiqueta="Nombre"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Efectivo, Banco, Visa..."
        />

        <Selector
          etiqueta="Tipo"
          value={category}
          onChange={(e) => setCategory(Number(e.target.value) as AccountCategory)}
        >
          {Object.values(AccountCategory).map((c) => (
            <option key={c} value={c}>{ACCOUNT_CATEGORY_LABEL[c]}</option>
          ))}
        </Selector>

        {!esActivo(category) && (
          <p className="t-nota txt-3 px-1 -mt-2">
            Es una cuenta de deuda: lo que gastes con ella deja el saldo en
            negativo y resta del patrimonio.
          </p>
        )}

        <Campo
          etiqueta="Saldo actual"
          value={saldoTexto}
          onChange={(e) => setSaldoTexto(e.target.value)}
          placeholder="0.00"
          inputMode="decimal"
        />
        {editando && !cambioElSaldo && (
          <p className="t-nota txt-3 px-1 -mt-2 leading-relaxed">
            Se calcula solo con cada movimiento. Escribe otro número para
            corregirlo: queda registrado con fecha y el porqué.
          </p>
        )}
        {cambioElSaldo && (
          <div className="-mt-2 space-y-3">
            <div className="rounded-2xl p-3 superficie-2 borde border">
              <p className="t-nota txt-2 leading-relaxed">
                Queda en{' '}
                <span className="font-semibold txt tabular">{formatMonto(saldoMinor, moneda)}</span>
                {' '}·{' '}
                <span className={cn('font-semibold tabular', diferencia < 0 ? 'text-red-500' : 'text-marca-600 dark:text-marca-500')}>
                  {diferencia > 0 ? '+' : '−'}{formatMonto(Math.abs(diferencia), moneda)}
                </span>
              </p>
            </div>
            <Campo
              etiqueta="El banco decía eso el día"
              type="date"
              value={fechaTexto}
              max={hoyTexto()}
              onChange={(e) => setFechaTexto(e.target.value || hoyTexto())}
            />
            <Campo
              etiqueta="Por qué"
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              placeholder="Comisión del banco, gasto sin anotar..."
              maxLength={200}
            />
          </div>
        )}

        {editando && <CuadrarConBanco cuenta={editando} moneda={moneda} />}

        {historial.length > 0 && (
          <details open={cambioElSaldo || undefined} className="rounded-2xl superficie-2 borde border overflow-hidden">
            <summary className="t-nota font-medium txt-2 px-3 py-2.5 cursor-pointer select-none">
              Correcciones anteriores ({historial.length})
            </summary>
            {/* Lo más nuevo arriba: es lo que se busca al volver a corregir. */}
            <div className="px-3 pb-1 divide-y divide-[var(--borde)]">
              {[...historial].sort((x, y) => (y.date ?? y.createdAt) - (x.date ?? x.createdAt)).map((a) => {
                const quien = members.find((m) => m.id === a.memberId)?.displayName;
                return (
                  <div key={a.id} className="py-2 t-nota">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="txt-2 truncate">
                        {new Date(a.date ?? a.createdAt).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })}
                        {quien && ` · ${quien}`}
                      </span>
                      <span className={cn(
                        'font-semibold tabular shrink-0',
                        a.deltaMinor < 0 ? 'text-red-500' : 'text-marca-600 dark:text-marca-500',
                      )}>
                        {a.deltaMinor > 0 ? '+' : '−'}{formatMonto(Math.abs(a.deltaMinor), moneda)}
                      </span>
                    </div>
                    <p className={cn('truncate', a.note ? 'txt-2' : 'txt-3 italic')}>{a.note ?? 'Sin nota'}</p>
                  </div>
                );
              })}
            </div>
          </details>
        )}

        {members.length > 1 && (
          <Selector etiqueta="De quién es" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="compartida">Compartida</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>{m.displayName}</option>
            ))}
          </Selector>
        )}

        <div>
          <span className="block t-nota font-medium txt-2 mb-2">Color</span>
          <SelectorColor valor={color} alElegir={setColor} />
        </div>

        <div className="flex gap-2 pt-1">
          {editando && (
            <Boton variante="secundario" onClick={() => void tirar()} disabled={guardando}>
              <Icono nombre="trash-2" size={16} /> A la papelera
            </Boton>
          )}
          <Boton
            onClick={() => void guardar()}
            disabled={!name.trim() || guardando || faltaNota}
            className="flex-1 min-h-12"
          >
            {guardando ? 'Guardando...' : 'Guardar'}
          </Boton>
        </div>
      </div>
    </Hoja>
  );
}

/**
 * Cuadrar con el banco: los movimientos de la cuenta con el saldo que quedó
 * después de cada uno, como la columna «Saldo» del estado de cuenta.
 *
 * Con muchos movimientos, comparar solo el saldo final no dice dónde está la
 * diferencia. Comparando renglón por renglón contra la app del banco, el
 * primero (de abajo hacia arriba) donde los saldos dejan de coincidir es el
 * movimiento que falta, sobra o tiene otro monto.
 */
function CuadrarConBanco({ cuenta, moneda }: { cuenta: Account; moneda: string }) {
  const { transactions, adjustments } = useStore();
  const [cuantos, setCuantos] = useState(RENGLONES);
  const filas = useMemo(
    () => saldoCorrido(transactions, cuenta.id, cuenta.balanceMinor, adjustments ?? []),
    [transactions, cuenta.id, cuenta.balanceMinor, adjustments],
  );
  if (filas.length === 0) return null;

  return (
    <details className="rounded-2xl superficie-2 borde border overflow-hidden">
      <summary className="t-nota font-medium txt-2 px-3 py-2.5 cursor-pointer select-none">
        Cuadrar con el banco ({filas.length})
      </summary>
      <div className="px-3 pb-3">
        <p className="t-nota txt-3 leading-relaxed mb-2">
          El saldo después de cada movimiento, igual que en el estado de cuenta.
          Compáralo con el del banco: donde dejan de coincidir está la diferencia.
        </p>
        <div className="grid grid-cols-[auto_1fr_auto_auto] gap-x-2.5 gap-y-1.5 t-nota items-baseline">
          <span className="txt-3">Fecha</span>
          <span className="txt-3">Movimiento</span>
          <span className="txt-3 text-right">Monto</span>
          <span className="txt-3 text-right">Saldo</span>
          {filas.slice(0, cuantos).map(({ tx, ajuste, fecha, efectoMinor, saldoMinor }) => (
            <div key={tx?.id ?? ajuste!.id} className="contents">
              <span className="txt-3 tabular whitespace-nowrap">
                {new Date(fecha).toLocaleDateString('es', { day: 'numeric', month: 'short' })}
              </span>
              <span className={cn('truncate', tx ? 'txt-2' : 'txt-3 italic')}>
                {tx ? (tx.description || '—') : `Corrección${ajuste!.note ? ` · ${ajuste!.note}` : ''}`}
              </span>
              <span className={cn('tabular text-right whitespace-nowrap', efectoMinor < 0 ? 'txt-2' : 'text-marca-600 dark:text-marca-500')}>
                {efectoMinor > 0 ? '+' : efectoMinor < 0 ? '−' : ''}{formatMonto(Math.abs(efectoMinor), moneda)}
              </span>
              <span className="tabular text-right font-semibold txt whitespace-nowrap">{formatMonto(saldoMinor, moneda)}</span>
            </div>
          ))}
        </div>
        {filas.length > cuantos && (
          <button
            onClick={() => setCuantos((n) => n + RENGLONES)}
            className="mt-2.5 w-full min-h-10 rounded-xl t-nota font-medium text-marca-700 dark:text-marca-500 active:opacity-60"
          >
            Ver {Math.min(RENGLONES, filas.length - cuantos)} más
          </button>
        )}
      </div>
    </details>
  );
}

/** «2026-12-16» de hoy, en la hora local. */
function hoyTexto(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** El final de ese día local: el saldo que el banco muestra al cerrar el día. */
function fechaDeTexto(t: string): number {
  if (t === hoyTexto()) return Date.now();
  const [y, m, d] = t.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59).getTime();
}
