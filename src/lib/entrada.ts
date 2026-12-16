/**
 * La bienvenida: el icono de index.html mientras carga, y al irse, las
 * tarjetas suben una tras otra.
 *
 * Tenía un salto doble, por dos motivos:
 *   1. La página arrancaba su animación normal y, un instante después, la
 *      cascada la cortaba y empezaba otra.
 *   2. Al quitar la clase de la cascada, el navegador volvía a reproducir la
 *      animación normal de la página.
 *
 * Ahora la cascada se prepara antes del primer dibujo (prepararEntrada), queda
 * en pausa debajo del icono, arranca cuando el icono se desvanece, y al
 * terminar se apaga sin que nada se reproduzca de nuevo.
 */

let hecho = false;
const raiz = document.documentElement;

/** Antes de dibujar la app: si hay pantalla de entrada, la cascada espera. */
export function prepararEntrada(): void {
  if (!document.getElementById('entrada')) return;
  raiz.classList.add('app-entra', 'app-pausa');
}

export function terminarEntrada(): void {
  if (hecho) return;
  hecho = true;
  const el = document.getElementById('entrada');
  if (!el) {
    raiz.classList.remove('app-entra', 'app-pausa');
    return;
  }
  // Un mínimo para que el icono alcance a verse y no sea un parpadeo.
  const espera = Math.max(0, 450 - performance.now());
  setTimeout(() => {
    // Si la app entró con un login, no hay cascada que esperar: igual se suelta.
    raiz.classList.add('app-entra');
    raiz.classList.remove('app-pausa');
    el.classList.add('fuera');
    setTimeout(() => {
      el.remove();
      // La página que se ve ya entró: que no repita su animación al quitar
      // la clase. Las páginas que se abran después animan normal.
      document.querySelectorAll<HTMLElement>('main .pagina-entra, main .pagina-funde')
        .forEach((p) => { p.style.animation = 'none'; });
      raiz.classList.remove('app-entra');
    }, 1400);
  }, espera);
}
