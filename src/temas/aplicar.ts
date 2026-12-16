/**
 * Estampar el tema en <html> y recordarlo para la próxima vez.
 *
 * <html data-tema> es siempre 'claro' u 'oscuro', nunca 'auto': el automático
 * se resuelve acá con el modo del teléfono. Así las utilidades dark: de
 * Tailwind (ver @custom-variant en index.css) siguen al tema que de verdad se
 * ve, y no al teléfono: con el teléfono en oscuro y la app en Claro, o en un
 * tema de temporada, no se cuela ningún estilo oscuro.
 *
 * Los temas de temporada van sobre el claro y se marcan con data-temporada.
 * El script del principio de index.html hace lo mismo antes del primer
 * pintado con lo que se guarda acá, para que la app no parpadee al abrir.
 */
import type { Tema } from '@shared/types';
import { DEF } from './registro.ts';

export const CLAVE_GUARDADO = 'economy:tema';

/** El fondo de cada tema: barra de estado y pantalla de entrada. */
export const FONDO: Record<'claro' | 'oscuro' | 'navidad' | 'aniversario', string> = {
  claro: '#f2f2f7',
  oscuro: '#000000',
  navidad: '#f2dfe1',
  aniversario: '#4a0d1e',
};

export function sistemaOscuro(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

export function aplicarTema(tema: Tema, preferencia: Tema, oscuro = sistemaOscuro()): void {
  const raiz = document.documentElement;
  const def = DEF[tema] ?? DEF.auto;
  const temporada = def.temporada || tema === 'navidad' || tema === 'aniversario' ? tema : null;
  const base: 'claro' | 'oscuro' = def.base === 'auto' ? (oscuro ? 'oscuro' : 'claro') : def.base;

  raiz.setAttribute('data-tema', base);
  if (temporada) raiz.setAttribute('data-temporada', temporada);
  else raiz.removeAttribute('data-temporada');
  // `color-scheme` pinta los controles nativos y las barras de scroll.
  raiz.style.colorScheme = base === 'oscuro' ? 'dark' : 'light';

  const fondo = FONDO[(temporada as 'navidad' | 'aniversario' | null) ?? base];
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    m.content = fondo;
  });

  try {
    localStorage.setItem(CLAVE_GUARDADO, JSON.stringify({ pref: preferencia }));
  } catch {
    // Sin almacenamiento (modo privado): la próxima vez abre con el sistema.
  }
}

/** Lo que eligió la persona la última vez en este teléfono. */
export function preferenciaGuardada(): Tema {
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE_GUARDADO) ?? '{}') as { pref?: Tema };
    return g.pref && DEF[g.pref] ? g.pref : 'auto';
  } catch {
    return 'auto';
  }
}
