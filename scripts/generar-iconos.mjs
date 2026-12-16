/**
 * Genera los iconos PNG a partir de public/icono.svg, con el Chromium de
 * Playwright. Uso: node scripts/generar-iconos.mjs
 *
 * - any (192/512): tal cual, con las esquinas redondeadas del SVG.
 * - apple (180): sin esquinas; iOS las recorta solo y, si ya vienen
 *   redondeadas, quedan bordes claros en las puntas.
 * - maskable (512): fondo a sangre y el dibujo achicado al 80 %, que es la
 *   zona que Android garantiza no cortar en ninguna forma.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync } from 'node:fs';

const svg = readFileSync(new URL('../public/icono.svg', import.meta.url), 'utf8');
const sinEsquinas = svg.replace(/rx="114"/, 'rx="0"');
const salidas = [
  ['icono-192.png', 192, svg, 1],
  ['icono-512.png', 512, svg, 1],
  ['icono-180.png', 180, sinEsquinas, 1],
  ['icono-maskable.png', 512, sinEsquinas, 0.8],
];

const navegador = await chromium.launch();
const pagina = await navegador.newPage();
for (const [nombre, lado, fuente, escala] of salidas) {
  await pagina.setViewportSize({ width: lado, height: lado });
  // En el maskable el fondo se dibuja entero y solo el contenido se achica.
  const dibujo = escala === 1 ? fuente : fuente.replace(
    /(<rect width="512" height="512"[^>]*\/>)([\s\S]*)<\/svg>/,
    `$1<g transform="translate(256 256) scale(${escala}) translate(-256 -256)">$2</g></svg>`,
  );
  await pagina.setContent(`<html><body style="margin:0;background:transparent">${
    dibujo.replace('<svg ', `<svg width="${lado}" height="${lado}" `)
  }</body></html>`);
  await pagina.screenshot({ path: `public/${nombre}`, omitBackground: true });
}
await navegador.close();
