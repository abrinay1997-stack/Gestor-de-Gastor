/**
 * El tema de temporada que se ve ahora ('navidad', 'aniversario' o null),
 * leído de <html data-temporada>. Sirve para dibujar adornos solo cuando el
 * tema está puesto, en vez de esconderlos con CSS.
 */
import { useSyncExternalStore } from 'react';

function leer(): string | null {
  return document.documentElement.getAttribute('data-temporada');
}

function suscribir(avisar: () => void): () => void {
  const o = new MutationObserver(avisar);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-temporada'] });
  return () => o.disconnect();
}

export function useTemporada(): string | null {
  return useSyncExternalStore(suscribir, leer, () => null);
}
