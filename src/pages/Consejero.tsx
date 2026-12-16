/**
 * El consejero: preguntarle a Claude sobre esta plata.
 *
 * Lo que hace util a esto no es el modelo, es el contexto: del otro lado el
 * Worker le manda los numeros de este hogar ya calculados (ver
 * worker/routes/consejo.ts). Preguntar "¿me conviene invertir?" en un chat
 * generico da un ensayo; preguntarlo aca da una respuesta con los montos
 * propios.
 *
 * La conversacion NO se guarda. Vive mientras la pantalla este abierta, a
 * proposito: es una consulta, no un historial que despues haya que administrar,
 * y cada pregunta se manda con el contexto del dia.
 */

import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store/store.tsx';
import { api } from '../api/client.ts';
import type { Transaction } from '@shared/types';
import { Hoja, Icono, Tarjeta, Vacio } from '../components/ui/base.tsx';
import {
  TextoConsejero, cambiarPropuesta, marcarPropuesta, vencerPropuestas,
} from '../components/consejero/TextoConsejero.tsx';
import { cn } from '../lib/utils.ts';
import { useConfirmar } from '../components/ui/confirmar.tsx';
import { TarjetaConsejero } from '../components/consejero/TarjetaConsejero.tsx';
import { TarjetaObjetivo } from '../components/plan/TarjetaObjetivo.tsx';

interface Mensaje {
  rol: 'yo' | 'claude';
  texto: string;
  /** La foto de una factura, solo en la pregunta que la lleva. No se guarda. */
  imagen?: { tipo: 'image/jpeg'; datos: string };
}

/**
 * Achica una foto a 1600px de lado y la pasa a JPEG: una foto del teléfono
 * pesa 5 MB y para leer una factura alcanza con una décima parte.
 */
async function achicarFoto(archivo: File): Promise<{ tipo: 'image/jpeg'; datos: string }> {
  const url = URL.createObjectURL(archivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error('No se pudo abrir la foto'));
      i.src = url;
    });
    const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(img.width * escala);
    lienzo.height = Math.round(img.height * escala);
    lienzo.getContext('2d')!.drawImage(img, 0, 0, lienzo.width, lienzo.height);
    const datos = lienzo.toDataURL('image/jpeg', 0.82).split(',')[1];
    return { tipo: 'image/jpeg', datos };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Preguntas para arrancar. Son las que se hacen mirando esta pantalla. */
const SUGERENCIAS = [
  '¿Cómo venimos este mes?',
  '¿Podemos gastar $100 esta semana sin problema?',
  '¿Hay algo raro en los números?',
  '¿El negocio está dando o lo estamos financiando?',
];

export function Consejero({ alVerMovimiento, inicial, alUsarInicial }: {
  alVerMovimiento: (tx: Transaction) => void;
  /** Una pregunta que llega armada (por ejemplo, «Aplicar» en un consejo). */
  inicial?: string | null;
  alUsarInicial?: () => void;
}) {
  const { avisar } = useStore();
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  /** La conversación en curso: se guarda sola después de cada respuesta. */
  const idRef = useRef<string>(crypto.randomUUID());
  const [hoja, setHoja] = useState<'conversaciones' | 'memoria' | null>(null);

  /** Guarda la conversación. Si falla no se interrumpe nada: solo no queda guardada. */
  const guardar = (lista: Mensaje[]) => {
    if (lista.some((m) => m.rol === 'claude' && m.texto.trim())) {
      // La foto no se guarda: pesa, y ya quedó leída en la respuesta.
      const sinFotos = lista.map((m) => ({
        rol: m.rol, texto: m.imagen ? `📷 ${m.texto}`.trim() : m.texto,
      }));
      void api.guardarConversacion(idRef.current, sinFotos).catch(() => {});
    }
  };

  /** Corrigieron los datos de una propuesta antes de decir que sí. */
  const corregir = (i: number, indice: number, p: Parameters<typeof cambiarPropuesta>[2]) => {
    setMensajes((prev) => prev.map((m, j) => (j === i ? { ...m, texto: cambiarPropuesta(m.texto, indice, p) } : m)));
  };

  const [foto, setFoto] = useState<{ tipo: 'image/jpeg'; datos: string } | null>(null);
  const elegirFoto = async (archivo: File | undefined) => {
    if (!archivo) return;
    try {
      setFoto(await achicarFoto(archivo));
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo abrir la foto');
    }
  };

  /** «Sí» o «No» a una propuesta: queda escrito en la conversación. */
  const resolver = (i: number, indice: number, estado: 'hecho' | 'no') => {
    setMensajes((prev) => {
      const copia = prev.map((m, j) => (j === i ? { ...m, texto: marcarPropuesta(m.texto, indice, estado) } : m));
      guardar(copia);
      return copia;
    });
  };

  const nueva = () => {
    idRef.current = crypto.randomUUID();
    setMensajes([]);
  };

  const abrir = async (id: string) => {
    try {
      const c = await api.conversacion(id);
      idRef.current = c.id;
      setMensajes(c.mensajes.map((m) => (m.rol === 'claude' ? { ...m, texto: vencerPropuestas(m.texto) } : m)));
      setHoja(null);
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo abrir');
    }
  };
  const [pregunta, setPregunta] = useState('');
  const [pensando, setPensando] = useState(false);
  const [disponible, setDisponible] = useState<boolean | null>(null);
  const finRef = useRef<HTMLDivElement>(null);
  /** Para poder cortar una respuesta a mitad de camino. */
  const cortarRef = useRef<AbortController | null>(null);
  /**
   * Si el auto-scroll puede moverse.
   *
   * Se pega al final SOLO si ya estabas al final. Antes bajaba en cada
   * fragmento que llegaba, asi que si subias a releer algo de arriba mientras
   * escribia, la pantalla te arrastraba de nuevo abajo cada pocos caracteres y
   * no habia forma de leer nada hasta que terminara.
   */
  const pegadoAbajo = useRef(true);

  useEffect(() => {
    fetch('/api/consejo/estado', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((d: { disponible: boolean }) => setDisponible(d.disponible))
      .catch(() => setDisponible(false));
  }, []);

  // Se mira cuanto falta para el fondo. 120px de tolerancia: leer el ultimo
  // renglon no cuenta como haberse ido para arriba.
  useEffect(() => {
    const alDesplazar = () => {
      const falta = document.documentElement.scrollHeight
        - window.scrollY - window.innerHeight;
      pegadoAbajo.current = falta < 120;
    };
    window.addEventListener('scroll', alDesplazar, { passive: true });
    return () => window.removeEventListener('scroll', alDesplazar);
  }, []);

  // Sin animacion: un desplazamiento suave por cada fragmento que llega se
  // pisa con el siguiente y la pantalla tiembla mientras escribe.
  //
  // Al abrir el consejero NO: se empieza desde arriba, con el objetivo del
  // mes y los avisos a la vista. Antes este efecto corría también al montar y
  // la página aparecía ya desplazada hasta el fondo. Sin mensajes, arriba.
  useEffect(() => {
    if (mensajes.length === 0) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    if (!pegadoAbajo.current) return;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
  }, [mensajes]);

  /**
   * Mientras se escribe, el menú de abajo se va y el compositor baja a su
   * lugar: tocar otra solapa a mitad de una pregunta sacaba del consejero.
   * Al soltar el campo se espera un momento, por si el foco vuelve (tocar la
   * cámara, por ejemplo), para que el menú no parpadee.
   */
  const soltarRef = useRef<number | undefined>(undefined);
  function alEscribir() {
    window.clearTimeout(soltarRef.current);
    document.documentElement.dataset.escribiendo = '';
  }
  function alDejarDeEscribir() {
    window.clearTimeout(soltarRef.current);
    soltarRef.current = window.setTimeout(() => { delete document.documentElement.dataset.escribiendo; }, 200);
  }
  useEffect(() => () => {
    window.clearTimeout(soltarRef.current);
    delete document.documentElement.dataset.escribiendo;
  }, []);

  /** Lo que mide el compositor, para que la conversacion termine justo encima. */
  const compositorRef = useRef<HTMLDivElement>(null);
  const [altoCompositor, setAltoCompositor] = useState(0);
  useEffect(() => {
    const el = compositorRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAltoCompositor(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [disponible]);

  // La pregunta que llega armada se manda sola, una vez, apenas se sabe que
  // el consejero está disponible.
  const inicialUsada = useRef(false);
  useEffect(() => {
    if (!disponible || !inicial || inicialUsada.current) return;
    inicialUsada.current = true;
    alUsarInicial?.();
    void enviar(inicial);
    // enviar cambia en cada render; lo que importa es que llegó la pregunta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disponible, inicial]);

  /** Cortar la respuesta a mitad de camino. Lo escrito hasta ahi se queda. */
  function cortar() {
    cortarRef.current?.abort();
  }

  async function enviar(texto: string) {
    const limpio = texto.trim() || (foto ? 'Te mando la foto de una factura: regístrala.' : '');
    if (!limpio || pensando) return;
    const imagen = foto ?? undefined;
    setFoto(null);

    // La pregunta y el hueco de la respuesta entran juntos: el hueco se va
    // llenando con lo que llega, asi se lee mientras se escribe.
    const conMiPregunta: Mensaje[] = [...mensajes, { rol: 'yo', texto: limpio, imagen }];
    setMensajes([...conMiPregunta, { rol: 'claude', texto: '' }]);
    setPregunta('');
    setPensando(true);
    // Al mandar siempre se baja: es tu propia pregunta, quieres verla.
    pegadoAbajo.current = true;

    const control = new AbortController();
    cortarRef.current = control;
    let acumulado = '';

    try {
      const res = await fetch('/api/consejo', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        // Solo la pregunta de ahora lleva su foto; las de antes ya se leyeron.
        body: JSON.stringify({
          mensajes: conMiPregunta.map((m, j) => (j === conMiPregunta.length - 1 ? m : { rol: m.rol, texto: m.texto })),
          offset: new Date().getTimezoneOffset(),
        }),
        signal: control.signal,
      });

      if (!res.ok || !res.body) {
        const d = await res.json().catch(() => ({ error: 'No se pudo preguntar' }));
        throw new Error((d as { error?: string }).error ?? 'No se pudo preguntar');
      }

      const lector = res.body.getReader();
      const decodificar = new TextDecoder();

      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        acumulado += decodificar.decode(value, { stream: true });
        setMensajes((prev) => {
          const copia = [...prev];
          copia[copia.length - 1] = { rol: 'claude', texto: acumulado };
          return copia;
        });
      }

      /*
       * Una respuesta vacia dejaba los tres puntitos girando para siempre.
       *
       * Pasa cuando la corriente se cierra sin haber escrito nada —el modelo
       * declino la pregunta, o se corto del otro lado— y desde afuera es
       * indistinguible de «sigue pensando»: no hay error, no hay texto, y la
       * burbuja se queda animandose sin que nunca llegue nada.
       */
      if (acumulado.trim()) guardar([...conMiPregunta, { rol: 'claude', texto: acumulado }]);
      if (!acumulado.trim()) {
        setMensajes((prev) => {
          const copia = [...prev];
          copia[copia.length - 1] = {
            rol: 'claude',
            texto: 'No llegó respuesta. Prueba a preguntarlo de otra forma.',
          };
          return copia;
        });
      }
    } catch (e) {
      // Cortar a mano no es un error: lo que alcanzo a escribir se queda tal
      // cual, que es justo para lo que se corta.
      if (control.signal.aborted) {
        if (!acumulado.trim()) setMensajes((prev) => prev.slice(0, -1));
      } else {
        // Se saca el hueco vacio: dejarlo daria la impresion de una respuesta
        // que no llego nunca.
        setMensajes((prev) => prev.slice(0, -1));
        avisar(e instanceof Error ? e.message : 'No se pudo preguntar');
      }
    } finally {
      cortarRef.current = null;
      setPensando(false);
    }
  }

  if (disponible === false) {
    return (
      <div className="space-y-4">
        <h1 className="sr-only">Consejero</h1>
        <Tarjeta>
          <Vacio
            icono="sparkles"
            titulo="Falta la clave"
            texto="El consejero necesita una clave de IA (MODEL_API_KEY de Meta o ANTHROPIC_API_KEY de Claude) cargada en los secretos de Cloudflare. Mientras tanto, el resto de la app funciona igual."
          />
          <p className="t-nota txt-3 text-center px-2 leading-relaxed -mt-2">
            Se carga una sola vez, desde la terminal:
            <br />
            <code className="t-nota">wrangler secret put ANTHROPIC_API_KEY</code>
          </p>
        </Tarjeta>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="sr-only">Consejero</h1>
        <div className="flex gap-2">
          <button
            onClick={() => setHoja('conversaciones')}
            className="flex-1 min-h-11 rounded-2xl superficie borde border t-nota font-medium txt-2 flex items-center justify-center gap-1.5"
          >
            <Icono nombre="book-open" size={15} /> Conversaciones
          </button>
          <button
            onClick={() => setHoja('memoria')}
            className="flex-1 min-h-11 rounded-2xl superficie borde border t-nota font-medium txt-2 flex items-center justify-center gap-1.5"
          >
            <Icono nombre="notebook-pen" size={15} /> Lo que recuerda
          </button>
        </div>
      </div>

      <Hoja abierta={hoja === 'conversaciones'} alCerrar={() => setHoja(null)} titulo="Conversaciones">
        {hoja === 'conversaciones' && <ListaConversaciones alAbrir={(id) => void abrir(id)} actual={idRef.current} />}
      </Hoja>
      <Hoja abierta={hoja === 'memoria'} alCerrar={() => setHoja(null)} titulo="Lo que recuerda">
        {hoja === 'memoria' && <Memoria />}
      </Hoja>

      {mensajes.length === 0 ? (
        <>
        {/* El objetivo del mes y los avisos viven acá, junto al que los
            escribe, y en ningún otro lado. */}
        <TarjetaObjetivo />
        <TarjetaConsejero
          alVerMovimiento={alVerMovimiento}
          alPreguntar={(p) => { if (p) void enviar(p); }}
          conEnlace={false}
        />
        <Tarjeta borde={4} className="space-y-2.5">
          <p className="t-fila txt-2 leading-relaxed mb-3">
            Preguntale lo que le preguntarías a alguien que tiene tus cuentas
            delante.
          </p>
          {SUGERENCIAS.map((s) => (
            <button
              key={s}
              onClick={() => void enviar(s)}
              className="w-full text-left superficie-2 borde border rounded-2xl px-3.5 min-h-11 py-2.5 t-fila txt-2 active:scale-[0.99] transition-transform"
            >
              {s}
            </button>
          ))}
        </Tarjeta>
        </>
      ) : (
        <div className="space-y-3">
          {mensajes.map((m, i) => (
            <div
              key={i}
              className={cn('flex', m.rol === 'yo' ? 'justify-end' : 'justify-start')}
            >
              <div className={cn(
                'rounded-2xl px-3.5 py-2.5 t-fila leading-relaxed whitespace-pre-wrap',
                m.rol === 'yo' ? 'max-w-[85%]' : 'w-full',
                m.rol === 'yo'
                  ? 'bg-marca-600 text-white'
                  : 'superficie borde border txt',
              )}>
                {m.texto ? (m.rol === 'claude'
                  ? <TextoConsejero texto={m.texto} alVerMovimiento={alVerMovimiento}
                      alResolver={(ix, e) => resolver(i, ix, e)} alCorregir={(ix, p) => corregir(i, ix, p)} />
                  : (
                    <>
                      {m.imagen && (
                        <img src={`data:${m.imagen.tipo};base64,${m.imagen.datos}`} alt="Foto enviada"
                          className="rounded-xl mb-2 max-h-48 w-auto" />
                      )}
                      {m.texto}
                    </>
                  )) : (
                  <span className="inline-flex gap-1 py-1" aria-label="Pensando">
                    {[0, 1, 2].map((p) => (
                      <span
                        key={p}
                        className="w-1.5 h-1.5 rounded-full bg-current opacity-40 animate-pulse"
                        style={{ animationDelay: `${p * 150}ms` }}
                      />
                    ))}
                  </span>
                )}
              </div>
            </div>
          ))}
          <div ref={finRef} />
        </div>
      )}

      {/* El compositor.
          El campo ya NO se deshabilita mientras responde: se puede ir
          escribiendo la siguiente pregunta mientras se lee la anterior, que es
          lo que uno hace. Mandarla sigue estando bloqueado —`enviar` corta si
          `pensando`— así que no se pisan dos respuestas. */}
      {/* El compositor va fijo abajo, justo encima de la barra, como en
          cualquier chat. Antes quedaba pegado al final de la conversación:
          con dos mensajes, a media pantalla. El hueco del final reserva su
          lugar para que nada quede debajo. */}
      <div
        ref={compositorRef}
        className="compositor fixed md:static inset-x-0 z-20 px-4 md:px-0 mb-0 space-y-2 pointer-events-none md:pointer-events-auto"
      >
        <div className="max-w-3xl mx-auto space-y-2">
      {foto && (
        <div className="pieza-vidrio pointer-events-auto flex items-center gap-3 rounded-2xl p-2">
          <img src={`data:${foto.tipo};base64,${foto.datos}`} alt="Factura" className="h-14 w-14 object-cover rounded-xl" />
          <span className="flex-1 t-nota txt-2">Foto lista para mandar</span>
          <button onClick={() => setFoto(null)} aria-label="Quitar la foto" className="w-11 h-11 flex items-center justify-center txt-3">
            <Icono nombre="x" size={16} />
          </button>
        </div>
      )}

      <div className="flex gap-2 items-end">
        {/* La factura: abre la cámara en el teléfono, o elegir una foto. */}
        <label
          aria-label="Mandar la foto de una factura"
          className="pieza-vidrio pointer-events-auto w-12 h-12 shrink-0 rounded-full flex items-center justify-center txt-2 active:scale-[0.92]"
        >
          <Icono nombre="camera" size={19} />
          <input
            type="file" accept="image/*" capture="environment" className="hidden"
            onChange={(e) => { void elegirFoto(e.target.files?.[0]); e.target.value = ''; }}
          />
        </label>
        <input
          value={pregunta}
          onChange={(e) => setPregunta(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void enviar(pregunta); }}
          placeholder="Pregunta algo..."
          enterKeyHint="send"
          onFocus={alEscribir}
          onBlur={alDejarDeEscribir}
          aria-label="Tu pregunta"
          className="pieza-vidrio pointer-events-auto flex-1 min-w-0 min-h-12 px-4 rounded-full txt t-campo outline-none focus:border-marca-500"
        />
        {/* Redondo y del tamaño del campo, con la flecha adentro: es la forma
            que tiene este botón en cualquier chat, y además el ícono que pedía
            —«arrow-up»— no estaba registrado, así que hasta ahora dibujaba el
            genérico: un círculo vacío.

            Mientras responde se convierte en «detener», que es el mismo botón
            haciendo lo único que hace falta en ese momento. */}
        <button
          onClick={() => (pensando ? cortar() : void enviar(pregunta))}
          // Que tocarlo no le quite el foco al campo: el teclado sigue abierto
          // y el menú no vuelve a aparecer a mitad del toque.
          onPointerDown={(e) => e.preventDefault()}
          disabled={!pensando && pregunta.trim() === '' && !foto}
          aria-label={pensando ? 'Detener la respuesta' : 'Preguntar'}
          className={cn(
            'pointer-events-auto w-12 h-12 shrink-0 rounded-full flex items-center justify-center',
            'transition-all duration-100',
            'active:scale-[0.92] disabled:pointer-events-none',
            pensando ? 'pieza-vidrio txt-2' : 'pieza-vidrio-marca text-white',
          )}
        >
          <Icono nombre={pensando ? 'square' : 'arrow-up'} size={pensando ? 15 : 20} />
        </button>
      </div>
        </div>
      </div>

      {mensajes.length > 0 && !pensando && (
        <button
          onClick={nueva}
          className="w-full min-h-11 t-nota txt-3"
        >
          Nueva conversación
        </button>
      )}

      <div className="md:hidden" style={{ height: altoCompositor + 8 }} aria-hidden />
    </div>
  );
}

function ListaConversaciones({ alAbrir, actual }: { alAbrir: (id: string) => void; actual: string }) {
  const { avisar } = useStore();
  const confirmar = useConfirmar();
  const [lista, setLista] = useState<{ id: string; titulo: string; updatedAt: number }[] | null>(null);
  useEffect(() => {
    api.conversaciones().then((r) => setLista(r.conversaciones)).catch(() => setLista([]));
  }, []);

  // Siempre se pregunta antes: un dedazo no puede borrar una conversación.
  const borrar = async (id: string) => {
    const c = lista?.find((x) => x.id === id);
    const ok = await confirmar({
      titulo: '¿Borrar esta conversación?',
      detalle: `«${c?.titulo ?? 'Sin título'}» se borra para siempre.`,
      destructivo: true,
    });
    if (ok !== true) return;
    setLista((l) => l?.filter((x) => x.id !== id) ?? l);
    await api.borrarConversacion(id).catch((e) => avisar(e instanceof Error ? e.message : 'No se pudo borrar'));
  };

  if (lista === null) return <p className="t-nota txt-3 text-center py-6">Cargando…</p>;
  if (lista.length === 0) return <p className="t-nota txt-3 text-center py-6">Todavía no hay conversaciones.</p>;
  return (
    <div className="divide-y divide-[var(--borde)]">
      {lista.map((c) => (
        <div key={c.id} className="flex items-center gap-2">
          <button onClick={() => alAbrir(c.id)} className="flex-1 min-w-0 text-left py-3">
            <p className={cn('t-fila truncate', c.id === actual ? 'font-semibold txt' : 'txt')}>{c.titulo}</p>
            <p className="t-nota txt-3">
              {new Date(c.updatedAt).toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', '')}
            </p>
          </button>
          <button
            onClick={() => void borrar(c.id)}
            aria-label="Borrar conversación"
            className="w-11 h-11 flex items-center justify-center txt-3"
          >
            <Icono nombre="trash-2" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

function Memoria() {
  const { avisar, members } = useStore();
  const confirmar = useConfirmar();
  const [notas, setNotas] = useState<{ id: string; tipo: 'acuerdo' | 'meta'; texto: string; createdBy: string | null; createdAt: number }[] | null>(null);
  useEffect(() => {
    api.notasConsejero().then((r) => setNotas(r.notas)).catch(() => setNotas([]));
  }, []);

  // Siempre se pregunta antes: un dedazo no puede borrar un acuerdo o una meta.
  const borrar = async (id: string) => {
    const n = notas?.find((x) => x.id === id);
    const ok = await confirmar({
      titulo: n?.tipo === 'meta' ? '¿Olvidar esta meta?' : '¿Olvidar este acuerdo?',
      detalle: `«${n?.texto ?? ''}» se borra para siempre y el consejero deja de tenerlo en cuenta.`,
      destructivo: true,
    });
    if (ok !== true) return;
    setNotas((l) => l?.filter((x) => x.id !== id) ?? l);
    await api.borrarNotaConsejero(id).catch((e) => avisar(e instanceof Error ? e.message : 'No se pudo borrar'));
  };

  if (notas === null) return <p className="t-nota txt-3 text-center py-6">Cargando…</p>;
  if (notas.length === 0) {
    return (
      <p className="t-nota txt-3 text-center py-6 px-4">
        Nada todavía. Cuéntale un acuerdo o una meta en la conversación.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {(['acuerdo', 'meta'] as const).map((tipo) => {
        const suyas = notas.filter((n) => n.tipo === tipo);
        if (suyas.length === 0) return null;
        return (
          <div key={tipo}>
            <p className="t-nota font-medium txt-2 mb-1">{tipo === 'acuerdo' ? 'Acuerdos' : 'Metas'}</p>
            <div className="divide-y divide-[var(--borde)]">
              {suyas.map((n) => (
                <div key={n.id} className="flex items-start gap-2">
                  <div className="flex-1 min-w-0 py-3">
                    <p className="t-fila txt">{n.texto}</p>
                    <p className="t-nota txt-3">
                      {[members.find((m) => m.id === n.createdBy)?.displayName,
                        new Date(n.createdAt).toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', '')]
                        .filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button
                    onClick={() => void borrar(n.id)}
                    aria-label="Olvidar"
                    className="w-11 h-11 flex items-center justify-center txt-3"
                  >
                    <Icono nombre="trash-2" size={16} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
