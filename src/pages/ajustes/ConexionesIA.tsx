/**
 * Ajustes → Conexiones de IA.
 *
 * La dirección para conectar otra IA por MCP, las que ya están conectadas
 * (con el botón para desconectarlas al instante) y la bitácora de todo lo que
 * hicieron. Ver worker/mcp/.
 */

import { useCallback, useEffect, useState } from 'react';
import { api, type ConexionIA, type EntradaBitacora } from '../../api/client.ts';
import { useStore } from '../../store/store.tsx';
import { useConfirmar } from '../../components/ui/confirmar.tsx';
import { Boton, Hoja, Icono } from '../../components/ui/base.tsx';
import { cn, fechaCorta } from '../../lib/utils.ts';

const PERMISO_TEXTO: Record<string, string> = {
  leer: 'Ver', escribir: 'Registrar y editar', sensible: 'Borrar y corregir saldos',
};

/** Cómo se lee cada herramienta en la bitácora. */
const HERRAMIENTA_TEXTO: Record<string, string> = {
  ver_resumen: 'Leyó el resumen', ver_cuentas: 'Vio las cuentas', ver_categorias: 'Vio las categorías',
  ver_jarras: 'Vio las jarras', ver_habituales: 'Vio los pagos habituales', ver_presupuestos: 'Vio los presupuestos',
  ver_economias: 'Vio las economías', ver_personas: 'Vio las personas', buscar_movimientos: 'Buscó movimientos',
  ver_movimiento: 'Vio un movimiento', saldo_corrido: 'Revisó el saldo de una cuenta',
  ver_correcciones: 'Vio las correcciones de saldo', registrar_gasto: 'Registró un gasto',
  registrar_ingreso: 'Registró un ingreso', registrar_transferencia: 'Registró una transferencia',
  registrar_lote: 'Registró varios movimientos', editar_movimiento: 'Editó un movimiento',
  confirmar_en_banco: 'Marcó un movimiento como visto en el banco', registrar_pago_habitual: 'Registró un pago habitual',
  mover_entre_jarras: 'Movió plata entre jarras', crear_categoria: 'Creó una categoría',
  borrar_movimiento: 'Borró un movimiento', desmarcar_pago_habitual: 'Desmarcó un pago habitual',
  corregir_saldo: 'Corrigió el saldo de una cuenta',
};

export function ConexionesIA({ abierta, alCerrar }: { abierta: boolean; alCerrar: () => void }) {
  const { avisar } = useStore();
  const confirmar = useConfirmar();
  const [conexiones, setConexiones] = useState<ConexionIA[] | null>(null);
  const [bitacora, setBitacora] = useState<EntradaBitacora[]>([]);
  const [soloCambios, setSoloCambios] = useState(true);
  const [abiertaEntrada, setAbiertaEntrada] = useState<string | null>(null);

  const direccion = `${location.origin}/mcp`;

  const cargar = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([api.conexionesIA(), api.bitacoraIA()]);
      setConexiones(c.conexiones);
      setBitacora(b.entradas);
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudieron cargar las conexiones');
    }
  }, [avisar]);

  useEffect(() => { if (abierta) void cargar(); }, [abierta, cargar]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(direccion);
      avisar('Dirección copiada', 'ok');
    } catch {
      avisar('No se pudo copiar. Mantén presionada la dirección para copiarla.');
    }
  }

  async function desconectar(c: ConexionIA) {
    const ok = await confirmar({
      titulo: `¿Desconectar «${c.nombre}»?`,
      detalle: 'Pierde el acceso al instante. Lo que ya registró se queda como está.',
      confirmar: 'Desconectar',
      destructivo: true,
    });
    if (!ok) return;
    try {
      await api.desconectarIA(c.id);
      avisar('Desconectada', 'ok');
      await cargar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo desconectar');
    }
  }

  const entradas = soloCambios ? bitacora.filter((e) => e.escritura) : bitacora;

  return (
    <Hoja abierta={abierta} alCerrar={alCerrar} titulo="Conexiones de IA">
      <div className="space-y-5">
        <section className="space-y-2">
          <p className="t-fila txt-2">
            Para que otra IA (como Claude) use Economy, agrégala como conector con esta dirección.
            Te va a pedir que la apruebes aquí y que elijas qué puede hacer.
          </p>
          <button
            onClick={() => void copiar()}
            className="w-full flex items-center gap-2 rounded-2xl border borde px-3.5 py-3 text-left active:scale-[.99] transition"
          >
            <code className="flex-1 min-w-0 truncate t-fila txt font-mono">{direccion}</code>
            <Icono nombre="copy" size={17} className="txt-3 shrink-0" />
          </button>
        </section>

        <section className="space-y-2">
          <h3 className="t-fila font-semibold txt">Conectadas</h3>
          {conexiones === null ? (
            <div className="h-16 rounded-2xl superficie-2 animate-pulse" />
          ) : conexiones.length === 0 ? (
            <p className="t-fila txt-3">Ninguna todavía.</p>
          ) : conexiones.map((c) => (
            <div key={c.id} className="rounded-2xl border borde p-3.5 space-y-2">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-marca-500/15 text-marca-600 dark:text-marca-400 flex items-center justify-center shrink-0">
                  <Icono nombre="plug" size={18} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="t-fila font-medium txt truncate">{c.nombre}</p>
                  <p className="t-nota txt-3">
                    A nombre de {c.persona} · desde {fechaCorta(c.creada)}
                    {c.usadaUltimaVez ? ` · usada ${fechaCorta(c.usadaUltimaVez)}` : ' · sin usar'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {c.permisos.map((p) => (
                  <span
                    key={p}
                    className={cn(
                      't-nota px-2 py-0.5 rounded-full',
                      p === 'sensible'
                        ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                        : 'bg-gray-100 dark:bg-white/5 txt-2',
                    )}
                  >
                    {PERMISO_TEXTO[p] ?? p}
                  </span>
                ))}
                <span className="t-nota px-2 py-0.5 txt-3">{c.cambios} {c.cambios === 1 ? 'cambio' : 'cambios'}</span>
              </div>
              <Boton variante="secundario" onClick={() => void desconectar(c)} className="w-full">
                <Icono nombre="x" size={16} /> Desconectar
              </Boton>
            </div>
          ))}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="t-fila font-semibold txt">Bitácora</h3>
            <button onClick={() => setSoloCambios((v) => !v)} className="t-nota text-marca-600 dark:text-marca-400">
              {soloCambios ? 'Ver también consultas' : 'Solo cambios'}
            </button>
          </div>
          {entradas.length === 0 ? (
            <p className="t-fila txt-3">{soloCambios ? 'Ninguna IA cambió nada todavía.' : 'Nada todavía.'}</p>
          ) : (
            <ul className="space-y-1.5">
              {entradas.map((e) => (
                <li key={e.id}>
                  <button
                    onClick={() => setAbiertaEntrada((x) => (x === e.id ? null : e.id))}
                    className="w-full text-left rounded-xl px-3 py-2.5 superficie-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', e.ok ? 'bg-marca-500' : 'bg-red-500')} />
                      <span className="flex-1 min-w-0 t-fila txt truncate">
                        {HERRAMIENTA_TEXTO[e.herramienta] ?? e.herramienta}
                        {!e.ok && <span className="text-red-600 dark:text-red-400"> · no se pudo</span>}
                      </span>
                      <span className="t-nota txt-3 shrink-0">{fechaCorta(e.fecha)}</span>
                    </div>
                    <p className="t-nota txt-3 mt-0.5 pl-3.5">{e.ia ?? 'IA'} · a nombre de {e.persona ?? '—'}</p>
                    {abiertaEntrada === e.id && (
                      <pre className="mt-2 t-nota txt-2 whitespace-pre-wrap break-all font-mono">
                        {[e.argumentos && `Pidió: ${e.argumentos}`, e.detalle && `Resultado: ${e.detalle}`]
                          .filter(Boolean).join('\n\n')}
                      </pre>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Hoja>
  );
}
