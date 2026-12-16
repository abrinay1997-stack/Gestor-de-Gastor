import { lazy, Suspense, useEffect, useState } from 'react';
import { terminarEntrada } from './lib/entrada.ts';
import { precargarPlan } from './components/plan/TarjetaObjetivo.tsx';
import { precargarConsejo } from './components/consejero/TarjetaConsejero.tsx';
import { useStore } from './store/store.tsx';
import { AppLayout, type Solapa } from './components/layout/AppLayout.tsx';
import { CargaRapida } from './components/transactions/CargaRapida.tsx';
import { leerBorrador } from './lib/borrador.ts';
import { DetalleMovimiento } from './components/transactions/DetalleMovimiento.tsx';
import { Acceso } from './pages/Acceso.tsx';
import { Inicio } from './pages/Inicio.tsx';
import { Movimientos } from './pages/Movimientos.tsx';
import { Cuentas } from './pages/Cuentas.tsx';
import { Jarras } from './pages/Jarras.tsx';
import { Ajustes } from './pages/Ajustes.tsx';
import { Consejero } from './pages/Consejero.tsx';
import { Icono } from './components/ui/base.tsx';
import { cn } from './lib/utils.ts';
import type { Transaction } from '@shared/types';

// Analisis arrastra recharts, con diferencia la dependencia mas pesada.
// Cargandola aparte, la app abre sin descargarla.
const Analisis = lazy(() =>
  import('./pages/Analisis.tsx').then((m) => ({ default: m.Analisis })),
);

export default function App() {
  const { cargando, autenticado, aviso, cola, me } = useStore();

  const [solapa, setSolapa] = useState<Solapa>('inicio');
  // Si el telefono cerro la app con un movimiento a medio cargar, al volver la
  // hoja se reabre con lo que se habia escrito.
  const [cargaAbierta, setCargaAbierta] = useState(() => leerBorrador()?.abierta ?? false);
  const [editando, setEditando] = useState<Transaction | null>(null);
  // Movimiento cuyo detalle se esta mirando. Tocar uno abre esto, no el
  // formulario: mirar es mucho mas frecuente que corregir.
  const [viendo, setViendo] = useState<Transaction | null>(null);
  /** Lo que un consejo manda a preguntar al abrir el consejero. */
  const [preguntaConsejero, setPreguntaConsejero] = useState<string | null>(null);

  // Una IA pidió conectarse y hubo que iniciar sesión primero: volver a su
  // pantalla de aprobación. Solo a esa ruta, para que el parámetro no sirva
  // para mandar a nadie a otro sitio.
  useEffect(() => {
    if (cargando || !autenticado) return;
    const destino = new URLSearchParams(location.search).get('continuar');
    if (destino && destino.startsWith('/oauth/authorize?')) location.replace(destino);
  }, [cargando, autenticado]);
  // La pantalla de entrada se va cuando ya hay algo que mostrar.
  useEffect(() => { if (!cargando) terminarEntrada(); }, [cargando]);
  // El objetivo del mes se pide de entrada, para que su tarjeta salga completa.
  useEffect(() => {
    if (cargando || !autenticado) return;
    void precargarPlan();
    precargarConsejo(me?.id ?? '');
  }, [cargando, autenticado, me?.id]);

  if (cargando) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-3">
        <div className="w-9 h-9 rounded-full border-2 border-marca-500 border-t-transparent animate-spin" />
        <p className="t-fila txt-3">Cargando...</p>
      </div>
    );
  }

  if (!autenticado) return <Acceso />;

  const abrirNuevo = () => { setEditando(null); setCargaAbierta(true); };

  const abrirEdicion = (tx: Transaction) => {
    setViendo(null);
    setEditando(tx);
    setCargaAbierta(true);
  };

  return (
    <>
      <AppLayout solapa={solapa} alCambiar={setSolapa} alAgregar={abrirNuevo}>
        {solapa === 'inicio' && (
          <Inicio alVerMovimiento={setViendo} alEditarMovimiento={abrirEdicion} alAgregar={abrirNuevo} />
        )}
        {solapa === 'movimientos' && (
          <Movimientos
            alVerMovimiento={setViendo}
            alEditarMovimiento={abrirEdicion}
            alAgregar={abrirNuevo}
          />
        )}
        {solapa === 'cuentas' && <Cuentas />}
        {solapa === 'jarras' && <Jarras alVerMovimiento={setViendo} />}
        {solapa === 'ajustes' && (
          <Ajustes
            alVerConsejero={() => setSolapa('consejero')}
          />
        )}
        {solapa === 'consejero' && (
          <Consejero
            alVerMovimiento={setViendo}
            inicial={preguntaConsejero}
            alUsarInicial={() => setPreguntaConsejero(null)}
          />
        )}
        {solapa === 'analisis' && (
          <Suspense fallback={
            <div className="flex justify-center py-16">
              <div className="w-7 h-7 rounded-full border-2 border-marca-500 border-t-transparent animate-spin" />
            </div>
          }>
            <Analisis
              alVerMovimiento={setViendo}
              alVerConsejero={(pregunta?: string) => {
                setPreguntaConsejero(pregunta ?? null);
                setSolapa('consejero');
              }}
            />
          </Suspense>
        )}
      </AppLayout>

      <DetalleMovimiento
        tx={viendo}
        alCerrar={() => setViendo(null)}
        alEditar={abrirEdicion}
      />

      <CargaRapida
        abierta={cargaAbierta}
        alCerrar={() => { setCargaAbierta(false); setEditando(null); }}
        editando={editando}
      />

      {cola.length > 0 && (
        <div className="fixed bottom-24 left-4 md:bottom-6 z-40 superficie borde border rounded-2xl px-3.5 py-2 shadow-lg flex items-center gap-2">
          <Icono nombre="cloud-off" size={15} className="txt-3" />
          <span className="t-nota txt-2">{cola.length} sin subir</span>
        </div>
      )}

      {aviso && (
        <div
          role="status"
          className={cn(
            'fixed top-4 inset-x-4 md:left-1/2 md:-translate-x-1/2 md:inset-x-auto md:w-96 z-[60]',
            'rounded-2xl px-4 py-3 t-fila font-medium shadow-lg text-center safe-top',
            'animate-[bajar_.2s_ease-out]',
            aviso.tipo === 'ok' ? 'bg-marca-600 text-white' : 'bg-red-600 text-white',
          )}
        >
          {aviso.texto}
          <style>{`@keyframes bajar { from { transform: translateY(-120%); opacity: 0 } to { transform: translateY(0); opacity: 1 } }`}</style>
        </div>
      )}
    </>
  );
}
