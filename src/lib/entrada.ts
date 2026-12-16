/**
 * La pantalla de entrada (el icono de index.html) se va cuando la app ya tiene
 * algo que mostrar, con un fundido, y deja que las tarjetas entren escalonadas.
 */

let hecho = false;

export function terminarEntrada(): void {
  if (hecho) return;
  hecho = true;
  const el = document.getElementById('entrada');
  if (!el) return;
  // Un mínimo para que el icono alcance a verse y no sea un parpadeo.
  const visto = performance.now();
  const espera = Math.max(0, 450 - visto);
  setTimeout(() => {
    el.classList.add('fuera');
    document.documentElement.classList.add('app-entra');
    setTimeout(() => {
      el.remove();
      document.documentElement.classList.remove('app-entra');
    }, 1400);
  }, espera);
}
