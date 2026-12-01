/**
 * Dos telefonos editando el mismo movimiento, y la cola sin conexion.
 *
 * Que el segundo en guardar con una version vieja reciba un aviso en vez de
 * pisar en silencio el cambio del primero, y que reintentar un lote no
 * duplique.
 *
 *   npx wrangler dev --local --port 8857 &
 *   node scripts/prueba-version.mjs http://127.0.0.1:8857
 */

const BASE = process.argv[2] ?? 'http://127.0.0.1:8857';
let cookie = '';
const fallos = [];
const ok = (n, c, d = '') => {
  console.log(`  ${c ? 'OK  ' : 'MAL '} ${n}${c ? '' : `  -> ${d}`}`);
  if (!c) fallos.push(n);
};
async function pedir(ruta, opciones = {}) {
  const res = await fetch(BASE + ruta, { ...opciones, headers: {
    ...(opciones.body ? { 'Content-Type': 'application/json' } : {}),
    ...(cookie ? { Cookie: cookie } : {}) } });
  const c = res.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  const t = await res.text();
  try { return { status: res.status, datos: t ? JSON.parse(t) : null }; }
  catch { return { status: res.status, datos: t }; }
}
async function derivar(password, email) {
  const enc = new TextEncoder();
  const m = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('gg:v1:' + email.trim().toLowerCase()),
    iterations: 210_000, hash: 'SHA-256' }, m, 256);
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}


async function main() {
  console.log(`\nProbando contra ${BASE}\n`);
  const email = `ver+${Date.now()}@ejemplo.test`;
  const alta = await pedir('/api/setup', { method: 'POST', body: JSON.stringify({
    email, password: await derivar('contraseña-larga', email), displayName: 'Abrinay',
    householdName: 'Casa', currency: 'USD', setupKey: 'clave-de-prueba' }) });
  if (alta.status !== 200) { console.log('MAL alta:', alta.status, JSON.stringify(alta.datos)); process.exit(1); }

  const cuenta = (await pedir('/api/accounts', { method: 'POST', body: JSON.stringify({
    name: 'Banco', category: 2, currency: 'USD', initialBalanceMinor: 500_00 }) })).datos.account;
  const base = { type: 3, amountMinor: 1000, accountId: cuenta.id, description: 'Panadería',
    date: Date.now(), distributeToJars: false };
  const tx = (await pedir('/api/transactions', { method: 'POST', body: JSON.stringify(base) })).datos.transaction;

  console.log('1. Dos teléfonos con la misma versión');
  let r = await pedir(`/api/transactions/${tx.id}`, { method: 'PUT', body: JSON.stringify({
    ...base, amountMinor: 1500, versionVista: tx.updatedAt }) });
  ok('el primero guarda', r.status === 200, `${r.status} ${JSON.stringify(r.datos)}`);
  await new Promise((x) => setTimeout(x, 5));
  r = await pedir(`/api/transactions/${tx.id}`, { method: 'PUT', body: JSON.stringify({
    ...base, description: 'Pan', versionVista: tx.updatedAt }) });
  ok('el segundo, con la versión vieja, recibe 409', r.status === 409, `${r.status}`);
  const ahora = (await pedir('/api/snapshot')).datos.transactions.find((t) => t.id === tx.id);
  ok('y NO pisa el monto del primero', ahora.amountMinor === 1500, String(ahora.amountMinor));

  console.log('\n2. Sin versión (clientes viejos) sigue funcionando');
  r = await pedir(`/api/transactions/${tx.id}`, { method: 'PUT', body: JSON.stringify({ ...base, amountMinor: 1600 }) });
  ok('guarda', r.status === 200, `${r.status}`);

  console.log('\n3. La cola sin conexión no duplica al reintentar');
  const id = crypto.randomUUID();
  const lote = { transactions: [{ ...base, id, description: 'Sin señal' }] };
  await pedir('/api/transactions/batch', { method: 'POST', body: JSON.stringify(lote) });
  r = await pedir('/api/transactions/batch', { method: 'POST', body: JSON.stringify(lote) });
  const n = (await pedir('/api/snapshot')).datos.transactions.filter((t) => t.id === id).length;
  ok('queda una sola vez', n === 1, String(n));

  console.log(fallos.length ? `\nFallaron ${fallos.length}.` : '\nTodo bien.');
  process.exit(fallos.length ? 1 : 0);
}
main();
