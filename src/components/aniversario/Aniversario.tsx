/**
 * Las piezas del aniversario (el 23 de cada mes):
 *
 * - TarjetaAniversario: en Inicio, ese día. Foto, apodo del mes y mensaje.
 * - AvisoBorrador: en Inicio, solo para quien aprueba, cuando hay un borrador
 *   esperando. Quien no aprueba no lo ve: el mensaje es sorpresa.
 * - HojaMensaje: revisar el borrador, editarlo y aprobarlo.
 * - SeccionAniversario: en Ajustes → Temas, el mensaje y la foto del mes.
 */
import { useEffect, useRef, useState } from 'react';
import { api, type Aniversario } from '../../api/client.ts';
import { useStore } from '../../store/store.tsx';
import { achicarFoto } from '../../temas/useAniversario.ts';
import { Boton, Hoja, Tarjeta } from '../ui/base.tsx';

const MAX = 280;

export function TarjetaAniversario({ datos }: { datos: Aniversario }) {
  return (
    <Tarjeta borde={0} className="tarjeta-aniversario p-0 overflow-hidden">
      {datos.fotoMes && (
        <img
          src={`/api/aniversario/foto/${datos.fotoMes}`}
          alt="Foto de los dos"
          className="w-full aspect-[4/3] object-cover"
        />
      )}
      <div className="p-5 text-center">
        {!datos.fotoMes && <p className="text-3xl mb-1" aria-hidden>🌹</p>}
        <p className="t-nota txt-3 mb-0.5">Feliz aniversario</p>
        {datos.apodo && <h2 className="text-2xl font-semibold txt tracking-tight">{datos.apodo}</h2>}
        {datos.otros.length > 0 && (
          <p className="t-nota txt-3 mt-0.5">{datos.otros.join(' · ')}</p>
        )}
        {datos.mensaje && (
          <p className="t-fila txt-2 mt-3 leading-relaxed whitespace-pre-line">{datos.mensaje}</p>
        )}
      </div>
    </Tarjeta>
  );
}

export function AvisoBorrador({ datos, alAprobar }: { datos: Aniversario; alAprobar: () => void }) {
  const [abierta, setAbierta] = useState(false);
  if (!datos.esAprobador || !datos.borrador) return null;
  return (
    <>
      <Tarjeta className="flex items-center gap-3">
        <span className="text-2xl leading-none shrink-0" aria-hidden>💌</span>
        <p className="flex-1 min-w-0 t-fila txt">El mensaje de este 23 está listo para que lo revises.</p>
        <Boton variante="secundario" className="shrink-0" onClick={() => setAbierta(true)}>Revisar</Boton>
      </Tarjeta>
      <HojaMensaje abierta={abierta} alCerrar={() => setAbierta(false)} datos={datos} alAprobar={alAprobar} />
    </>
  );
}

export function HojaMensaje({ abierta, alCerrar, datos, alAprobar }: {
  abierta: boolean; alCerrar: () => void; datos: Aniversario; alAprobar: () => void;
}) {
  const { avisar } = useStore();
  const original = datos.borrador?.texto ?? datos.mensaje ?? '';
  const [texto, setTexto] = useState(original);
  const [editando, setEditando] = useState(!original);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    if (abierta) { setTexto(original); setEditando(!original); }
  }, [abierta, original]);

  async function aprobar(valor: string) {
    if (!valor.trim()) return;
    setGuardando(true);
    try {
      await api.aprobarAniversario(valor.trim(), datos.mes);
      avisar('Mensaje aprobado. El 23 lo ven los dos.');
      alAprobar();
      alCerrar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo aprobar');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Hoja
      abierta={abierta}
      alCerrar={alCerrar}
      titulo="Mensaje del mes"
      pie={editando ? (
        <Boton className="w-full" disabled={guardando || !texto.trim()} onClick={() => void aprobar(texto)}>
          Aprobar
        </Boton>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Boton variante="secundario" onClick={() => setEditando(true)}>Editar y aprobar</Boton>
          <Boton disabled={guardando} onClick={() => void aprobar(original)}>Aprobar</Boton>
        </div>
      )}
    >
      <div className="space-y-3">
        <p className="t-nota txt-3">
          {original
            ? 'Lo propuso el consejero. Solo tú lo ves hasta el 23.'
            : 'Esta vez el consejero no pudo escribirlo. Escríbelo tú; solo tú lo ves hasta el 23.'}
        </p>
        {editando ? (
          <div>
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value.slice(0, MAX))}
              rows={5}
              className="w-full rounded-2xl superficie-2 borde border p-3 t-fila txt resize-none"
              placeholder="Escribe el mensaje de este mes"
            />
            <p className="t-nota txt-3 text-right tabular">{texto.length}/{MAX}</p>
          </div>
        ) : (
          <p className="rounded-2xl superficie-2 p-4 t-fila txt leading-relaxed whitespace-pre-line">{original}</p>
        )}
      </div>
    </Hoja>
  );
}

export function SeccionAniversario({ datos, recargar }: { datos: Aniversario | null; recargar: () => void }) {
  const { avisar } = useStore();
  const [hojaMensaje, setHojaMensaje] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  if (!datos) return null;

  async function subir(archivo: File) {
    setSubiendo(true);
    try {
      const foto = await achicarFoto(archivo);
      if (foto.size > 5 * 1024 * 1024) throw new Error('La foto puede pesar hasta 5 MB');
      await api.subirFotoAniversario(foto, datos!.mes);
      avisar('Foto del mes guardada');
      recargar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo subir la foto');
    } finally {
      setSubiendo(false);
      if (entrada.current) entrada.current.value = '';
    }
  }

  return (
    <div className="space-y-2">
      <p className="t-nota txt-3 px-1">Aniversario · el 23 de cada mes</p>
      <div className="rounded-2xl superficie-2 overflow-hidden">
        {datos.esAprobador && (
          <button
            onClick={() => setHojaMensaje(true)}
            className="w-full flex items-center gap-3 px-4 min-h-14 text-left border-b borde active:opacity-70"
          >
            <span className="w-[19px] text-center text-[17px] leading-none shrink-0" aria-hidden>💌</span>
            <span className="flex-1 min-w-0 t-fila font-medium txt">Mensaje del mes</span>
            <span className="t-nota txt-3 shrink-0">
              {datos.borrador ? 'Por aprobar' : datos.mensaje ? 'Aprobado' : 'Todavía no'}
            </span>
          </button>
        )}
        {datos.fotosDisponibles && (
          <button
            onClick={() => entrada.current?.click()}
            disabled={subiendo}
            className="w-full flex items-center gap-3 px-4 min-h-14 text-left active:opacity-70"
          >
            <span className="w-[19px] text-center text-[17px] leading-none shrink-0" aria-hidden>📷</span>
            <span className="flex-1 min-w-0 t-fila font-medium txt">Foto del mes</span>
            <span className="t-nota txt-3 shrink-0">
              {subiendo ? 'Subiendo…' : datos.fotoMes === datos.mes ? 'Cambiar' : 'Subir'}
            </span>
          </button>
        )}
        <input
          ref={entrada}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void subir(f); }}
        />
      </div>
      {datos.esAprobador && (
        <HojaMensaje abierta={hojaMensaje} alCerrar={() => setHojaMensaje(false)} datos={datos} alAprobar={recargar} />
      )}
    </div>
  );
}
