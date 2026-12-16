/**
 * La aprobación de una IA en un navegador de verdad (Chromium).
 *
 * Lo que una prueba con fetch no ve: el Origin que manda el navegador al
 * enviar el formulario, la CSP que puede frenar la vuelta a la IA, y el paso
 * por la pantalla de inicio de sesión de la app.
 *
 *   npm run build && npx wrangler dev --local --port 8860 &
 *   node scripts/prueba-mcp-navegador.mjs http://127.0.0.1:8860
 */

import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] ?? 'http://127.0.0.1:8860';
const VUELTA = 'http://localhost:9999/callback';
const fallos = [];
const ok = (n, c, d = '') => { console.log(`  ${c ? 'OK  ' : 'MAL '} ${n}${c ? '' : `  -> ${d}`}`); if (!c) fallos.push(n); };

async function derivar(password, email) {
  const enc = new TextEncoder();
  const m = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('gg:v1:' + email.trim().toLowerCase()),
    iterations: 210_000, hash: 'SHA-256' }, m, 256);
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const b64url = (buf) => Buffer.from(buf).toString('base64url');

const email = `nav+${Date.now()}@ejemplo.test`;
const pass = 'contraseña-larga';
const alta = await fetch(`${BASE}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: await derivar(pass, email), displayName: 'Abrinay', householdName: 'Casa',
    currency: 'USD', setupKey: 'clave-de-prueba' }) });
if (alta.status !== 200) { console.log('MAL alta', alta.status, await alta.text()); process.exit(1); }

const reg = await (await fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ client_name: 'Claude', redirect_uris: [VUELTA] }) })).json();
const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
const url = `${BASE}/oauth/authorize?${new URLSearchParams({ client_id: reg.client_id, redirect_uri: VUELTA,
  response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st' })}`;

const navegador = await chromium.launch();
const pagina = await navegador.newPage();
const violaciones = [];
pagina.on('console', (m) => { if (/Content Security Policy|form-action/i.test(m.text())) violaciones.push(m.text()); });

console.log('\n1. Sin sesión: iniciar sesión y volver');
await pagina.goto(url);
ok('lleva a la app con continuar', pagina.url().includes('continuar='), pagina.url());
await pagina.fill('input[type=email]', email);
await pagina.fill('input[type=password]', pass);
await pagina.click('button[type=submit]');
await pagina.waitForURL(/\/oauth\/authorize/, { timeout: 30_000 });
ok('después de entrar vuelve a la aprobación', await pagina.isVisible('text=Conectar'));

console.log('2. Aprobar en el navegador');
const vuelta = pagina.waitForRequest((r) => r.url().startsWith(VUELTA), { timeout: 15_000 }).catch(() => null);
await pagina.check('input[name=escribir]');
await pagina.click('button[value=aprobar]');
const req = await vuelta;
const recibido = req ? new URL(req.url()) : null;
ok('el navegador vuelve a la IA con el código', recibido?.searchParams.get('code') && recibido.searchParams.get('state') === 'st',
  `${req?.url()} (página: ${pagina.url()})`);
ok('sin violaciones de CSP', violaciones.length === 0, violaciones.join(' | '));

const tok = await (await fetch(`${BASE}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', code: recibido?.searchParams.get('code') ?? '',
    code_verifier: verifier, client_id: reg.client_id, redirect_uri: VUELTA }) })).json();
ok('el código sirve', tok.scope === 'leer escribir', JSON.stringify(tok));

await navegador.close();
console.log(fallos.length ? `\n${fallos.length} fallo(s): ${fallos.join(' | ')}\n` : '\nTodo bien.\n');
process.exit(fallos.length ? 1 : 0);
