/**
 * Qué tema se ve, que no siempre es el que cada uno eligió.
 *
 * Del 24 al 31 de diciembre se pone solo el navideño y el 1 de enero vuelve
 * el de siempre. Fuera de esas fechas, el navideño también se puede elegir a
 * mano desde Ajustes → Temas.
 */
import type { Tema } from '@shared/types';

/** 24 al 31 de diciembre, en la hora del teléfono. */
export function esNavidad(ahora: Date = new Date()): boolean {
  return ahora.getMonth() === 11 && ahora.getDate() >= 24;
}

export function temaEfectivo(elegido: Tema, ahora: Date = new Date()): Tema {
  return esNavidad(ahora) ? 'navidad' : elegido;
}

/**
 * Lo estampa en <html>. Los temas de temporada son claros por debajo
 * (data-tema="claro", así heredan todos los ajustes del modo claro) y
 * cambian la paleta y los adornos con data-temporada.
 */
export function aplicarTema(tema: Tema): void {
  const raiz = document.documentElement;
  const temporada = tema === 'navidad' ? 'navidad' : null;
  const base = temporada ? 'claro' : tema;
  if (base === 'auto') raiz.removeAttribute('data-tema');
  else raiz.setAttribute('data-tema', base);
  if (temporada) raiz.setAttribute('data-temporada', temporada);
  else raiz.removeAttribute('data-temporada');
  // `color-scheme` le dice al navegador de qué color pintar los controles
  // nativos y las barras de scroll.
  raiz.style.colorScheme = base === 'auto' ? 'light dark' : base === 'oscuro' ? 'dark' : 'light';
  // La barra de estado del teléfono sigue al tema. En automático cada <meta>
  // vuelve a su media query; con un tema fijo, las dos dicen lo mismo.
  const fondoClaro = temporada === 'navidad' ? '#fbf3ea' : '#f2f2f7';
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const original = m.dataset.original ?? m.media;
    m.dataset.original = original;
    if (base === 'auto') {
      m.media = original;
      m.content = original.includes('dark') ? '#000000' : '#f2f2f7';
    } else {
      m.content = base === 'oscuro' ? '#000000' : fondoClaro;
    }
  });
}
