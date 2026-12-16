/**
 * Las piezas del aniversario (el 23 de cada mes).
 *
 * - NotaAniversario: la nota grande —foto, apodo del mes y mensaje— que sale
 *   sola al abrir la app el 23 y se cierra con la X de la esquina.
 * - PopAniversario: la abre una vez por cada vez que se abre la app.
 * - TarjetaNota: en Ajustes, entre la casa y la lista, para volver a verla.
 * - AvisoMensaje: en Inicio, del 19 al 22, solo para quien aprueba. Quien no
 *   aprueba no ve nada antes del 23: es sorpresa.
 * - HojaMensaje: revisar, editar y aprobar el mensaje, y subir la foto.
 */
import { useEffect, useRef, useState } from 'react';
import { api, type Aniversario } from '../../api/client.ts';
import { useStore } from '../../store/store.tsx';
import { achicarFoto, useAniversario } from '../../temas/useAniversario.ts';
import { useTemporada } from '../../temas/useTemporada.ts';
import { hoyEnPanama } from '../../temas/fechas.ts';
import { Boton, Hoja, Icono } from '../ui/base.tsx';

const MAX = 280;

/** Del 19 al 22 (hora de Panamá): cuando quien aprueba prepara el 23. */
export function esSemanaDelMensaje(): boolean {
  const { dia } = hoyEnPanama();
  return dia >= 19 && dia <= 22;
}

export function NotaAniversario({ abierta, alCerrar, datos }: {
  abierta: boolean; alCerrar: () => void; datos: Aniversario;
}) {
  useEffect(() => {
    if (!abierta) return;
    const previo = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') alCerrar(); };
    window.addEventListener('keydown', tecla);
    return () => { document.body.style.overflow = previo; window.removeEventListener('keydown', tecla); };
  }, [abierta, alCerrar]);
  if (!abierta) return null;

  return (
    <div className="nota-aniversario fixed inset-0 z-[70] flex items-center justify-center p-5" role="dialog" aria-modal aria-label="Feliz aniversario">
      <div className="nota-fondo absolute inset-0" onClick={alCerrar} />
      <div className="nota-carta relative w-full max-w-sm max-h-[88dvh] overflow-y-auto rounded-[28px]">
        <button
          onClick={alCerrar}
          aria-label="Cerrar"
          className="absolute top-3 right-3 z-10 w-9 h-9 rounded-full bg-black/45 text-white flex items-center justify-center backdrop-blur-sm active:scale-[0.92] transition-transform"
        >
          <Icono nombre="x" size={18} />
        </button>
        {datos.fotoMes ? (
          <img src={`/api/aniversario/foto/${datos.fotoMes}`} alt="Foto de los dos" className="w-full aspect-[4/5] object-cover" />
        ) : (
          <div className="w-full pt-12 pb-2 text-center text-5xl" aria-hidden>🌹</div>
        )}
        <div className="px-6 pt-5 pb-7 text-center">
          <p className="nota-titulo text-[13px] font-medium tracking-[0.18em] uppercase">Feliz aniversario</p>
          {datos.apodo && <h2 className="nota-apodo mt-1 text-[32px] leading-tight font-semibold">{datos.apodo}</h2>}
          {datos.mensaje && (
            <p className="nota-mensaje mt-4 text-[17px] leading-relaxed whitespace-pre-line">{datos.mensaje}</p>
          )}
          <p className="mt-5 text-2xl" aria-hidden>❤️</p>
        </div>
      </div>
    </div>
  );
}

/** Se monta una vez en el armazón de la app. */
let yaSalio = false;
export function PopAniversario() {
  const temporada = useTemporada();
  const { datos } = useAniversario(temporada === 'aniversario');
  const [abierta, setAbierta] = useState(false);
  useEffect(() => {
    if (temporada === 'aniversario' && datos && !yaSalio) {
      yaSalio = true;
      setAbierta(true);
    }
  }, [temporada, datos]);
  if (!datos || temporada !== 'aniversario') return null;
  return <NotaAniversario abierta={abierta} alCerrar={() => setAbierta(false)} datos={datos} />;
}

/** En Ajustes, el 23: una tarjeta chica que vuelve a abrir la nota. */
export function TarjetaNota() {
  const temporada = useTemporada();
  const { datos } = useAniversario(temporada === 'aniversario');
  const [abierta, setAbierta] = useState(false);
  if (temporada !== 'aniversario' || !datos) return null;
  return (
    <>
      <button
        onClick={() => setAbierta(true)}
        className="tarjeta-nota w-full flex items-center gap-3 rounded-2xl px-4 py-3 text-left active:scale-[0.98] transition-transform"
      >
        <span className="text-xl leading-none shrink-0" aria-hidden>💌</span>
        <span className="flex-1 min-w-0 t-fila font-medium truncate">Nuestra nota de hoy</span>
        <Icono nombre="chevron-right" size={17} className="shrink-0 opacity-70" />
      </button>
      <NotaAniversario abierta={abierta} alCerrar={() => setAbierta(false)} datos={datos} />
    </>
  );
}

/** En Inicio, del 19 al 22, solo para quien aprueba. */
export function AvisoMensaje() {
  const semana = esSemanaDelMensaje();
  const { datos, recargar } = useAniversario(semana);
  const [abierta, setAbierta] = useState(false);
  if (!semana || !datos?.esAprobador) return null;
  const listo = !datos.borrador && !!datos.mensaje;
  const texto = datos.borrador
    ? 'El mensaje de este 23 está listo para que lo revises.'
    : listo
      ? 'El mensaje del 23 ya está aprobado.'
      : 'Escribe el mensaje de este 23.';
  return (
    <>
      <button
        onClick={() => setAbierta(true)}
        className="w-full superficie borde border rounded-2xl flex items-center gap-3 px-4 py-3 text-left active:scale-[0.98] transition-transform"
      >
        <span className="text-2xl leading-none shrink-0" aria-hidden>💌</span>
        <span className="flex-1 min-w-0 t-fila txt">{texto}</span>
        <span className="t-nota font-medium text-marca-600 shrink-0">{listo ? 'Cambiar' : 'Revisar'}</span>
      </button>
      <HojaMensaje abierta={abierta} alCerrar={() => setAbierta(false)} datos={datos} alCambiar={() => void recargar()} />
    </>
  );
}

export function HojaMensaje({ abierta, alCerrar, datos, alCambiar }: {
  abierta: boolean; alCerrar: () => void; datos: Aniversario; alCambiar: () => void;
}) {
  const { avisar } = useStore();
  const original = datos.borrador?.texto ?? datos.mensaje ?? '';
  const yaAprobado = !datos.borrador && !!datos.mensaje;
  const [texto, setTexto] = useState(original);
  const [editando, setEditando] = useState(!original);
  const [guardando, setGuardando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [version, setVersion] = useState(0);
  const entrada = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (abierta) { setTexto(original); setEditando(!original); }
  }, [abierta, original]);

  async function aprobar(valor: string) {
    if (!valor.trim()) return;
    setGuardando(true);
    try {
      await api.aprobarAniversario(valor.trim(), datos.mes);
      avisar('Mensaje aprobado. El 23 lo ven los dos.', 'ok');
      alCambiar();
      alCerrar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo aprobar');
    } finally {
      setGuardando(false);
    }
  }

  async function subir(archivo: File) {
    setSubiendo(true);
    try {
      const foto = await achicarFoto(archivo);
      if (foto.size > 5 * 1024 * 1024) throw new Error('La foto puede pesar hasta 5 MB');
      await api.subirFotoAniversario(foto, datos.mes);
      setVersion((v) => v + 1);
      avisar('Foto del 23 guardada', 'ok');
      alCambiar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo subir la foto');
    } finally {
      setSubiendo(false);
      if (entrada.current) entrada.current.value = '';
    }
  }

  const fotoDelMes = datos.fotoMes === datos.mes;

  return (
    <Hoja
      abierta={abierta}
      alCerrar={alCerrar}
      titulo="El 23"
      pie={editando || yaAprobado ? (
        <Boton className="w-full" disabled={guardando || !texto.trim() || (yaAprobado && !editando)} onClick={() => void aprobar(texto)}>
          {yaAprobado ? 'Guardar cambios' : 'Aprobar'}
        </Boton>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Boton variante="secundario" onClick={() => setEditando(true)}>Editar y aprobar</Boton>
          <Boton disabled={guardando} onClick={() => void aprobar(original)}>Aprobar</Boton>
        </div>
      )}
    >
      <div className="space-y-5">
        <section className="space-y-2">
          <p className="t-nota font-medium txt-3 px-1">Mensaje</p>
          <p className="t-nota txt-3 px-1">
            {datos.borrador
              ? 'Lo propuso el consejero. Solo tú lo ves hasta el 23.'
              : yaAprobado
                ? 'Ya está aprobado. Puedes cambiarlo hasta el 23.'
                : 'Esta vez el consejero no lo escribió. Escríbelo tú; solo tú lo ves hasta el 23.'}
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
            <button
              onClick={() => yaAprobado && setEditando(true)}
              className="w-full text-left rounded-2xl superficie-2 p-4 t-fila txt leading-relaxed whitespace-pre-line"
            >
              {original}
            </button>
          )}
        </section>

        {datos.fotosDisponibles && (
          <section className="space-y-2">
            <p className="t-nota font-medium txt-3 px-1">Foto</p>
            {fotoDelMes && (
              <img
                src={`/api/aniversario/foto/${datos.mes}?v=${version}`}
                alt="La foto de este 23"
                className="w-full aspect-[4/5] object-cover rounded-2xl"
              />
            )}
            <Boton variante="secundario" className="w-full" disabled={subiendo} onClick={() => entrada.current?.click()}>
              <Icono nombre="camera" size={17} />
              {subiendo ? 'Subiendo…' : fotoDelMes ? 'Cambiar la foto' : 'Subir la foto'}
            </Boton>
            {!fotoDelMes && datos.fotoMes && (
              <p className="t-nota txt-3 px-1">Si no subes una, sale la del mes pasado.</p>
            )}
            <input
              ref={entrada}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void subir(f); }}
            />
          </section>
        )}
      </div>
    </Hoja>
  );
}
