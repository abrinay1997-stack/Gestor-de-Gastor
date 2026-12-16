/**
 * El objetivo del mes, de punta a punta, contra una IA de mentira.
 *
 * - Sin conciliar no hay plan (409), y sin objetivo tampoco.
 * - Lo que la IA propone se valida: un traspaso mayor que lo que tiene la
 *   jarra de origen, o con una jarra que no existe, se descarta.
 * - Una misión «tope» queda ligada a su categoría; una sin lo que mide pasa
 *   a ser una acción.
 * - Marcar un traspaso aplicado y cumplir o descartar misiones.
 * - Nada de esto toca cuentas ni movimientos.
 *
 *   ANTHROPIC_API_KEY=falsa ANTHROPIC_BASE_URL=http://127.0.0.1:8861 en .dev.vars
 *   npx wrangler dev --local --port 8860 &
 *   node scripts/prueba-plan.mjs http://127.0.0.1:8860
 */

import { createServer } from 'node:http';

const BASE = process.argv[2] ?? 'http://127.0.0.1:8860';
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

/** Una IA que contesta siempre el mismo plan, sin streaming. */
function iaDeMentira(texto) {
  const recibido = [];
  const servidor = createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      recibido.push(JSON.parse(b || '{}'));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x',
        content: [{ type: 'text', text: texto }], stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  return { servidor, recibido };
}

async function main() {
  console.log(`\nProbando contra ${BASE}\n`);
  const email = `plan+${Date.now()}@ejemplo.test`;
  const alta = await pedir('/api/setup', { method: 'POST', body: JSON.stringify({
    email, password: await derivar('contraseña-larga', email), displayName: 'Abrinay',
    householdName: 'Casa', currency: 'USD', setupKey: 'clave-de-prueba' }) });
  if (alta.status !== 200) { console.log('MAL alta:', alta.status, JSON.stringify(alta.datos)); process.exit(1); }

  const cuenta = (await pedir('/api/accounts', { method: 'POST', body: JSON.stringify({
    name: 'Banco', category: 2, currency: 'USD', initialBalanceMinor: 0 }) })).datos.account;
  let snap = (await pedir('/api/snapshot')).datos;
  const sueldo = snap.categories.find((c) => c.name === 'Sueldo');
  await pedir('/api/transactions', { method: 'POST', body: JSON.stringify({
    type: 2, amountMinor: 100_000, accountId: cuenta.id, description: 'Salario', date: Date.now(),
    categoryId: sueldo.id, distributeToJars: true }) });
  snap = (await pedir('/api/snapshot')).datos;
  const diversion = snap.jars.find((j) => j.name === 'Diversión');
  const saldosAntes = JSON.stringify(snap.accounts.map((a) => a.balanceMinor));
  const txAntes = snap.transactions.length;
  const d = new Date(); const mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

  console.log('1. El orden: conciliar, objetivo, plan');
  let r = await pedir('/api/plan/generar', { method: 'POST', body: JSON.stringify({ mes }) });
  ok('sin conciliar no hay plan (409)', r.status === 409, r.status);
  r = await pedir('/api/plan/conciliar', { method: 'POST', body: JSON.stringify({ mes }) });
  ok('concilia y queda constancia', r.status === 200 && r.datos.conciliacion?.memberId, JSON.stringify(r.datos));
  r = await pedir('/api/plan/generar', { method: 'POST', body: JSON.stringify({ mes }) });
  ok('sin objetivo tampoco (409)', r.status === 409, r.status);
  r = await pedir('/api/plan/objetivo', { method: 'PUT', body: JSON.stringify({ mes, tipo: 'ahorrar', detalle: 'Juntar para el viaje', metaMinor: 20_000 }) });
  ok('guarda el objetivo', r.datos.objetivo?.tipo === 'ahorrar' && r.datos.objetivo.metaMinor === 20_000, JSON.stringify(r.datos));
  r = await pedir('/api/plan/objetivo', { method: 'PUT', body: JSON.stringify({ mes, tipo: 'inventado' }) });
  ok('rechaza un objetivo que no existe', r.status === 400, r.status);

  console.log('\n2. El plan, validado');
  const plan = JSON.stringify({
    resumen: 'Pasen algo de Diversión a Ahorro.',
    traspasos: [
      { desde: 'Diversión', hacia: 'Ahorro largo plazo', monto_minor: 5_000, motivo: 'Para el viaje' },
      { desde: 'Diversión', hacia: 'Ahorro largo plazo', monto_minor: 999_999, motivo: 'Más de lo que hay' },
      { desde: 'Jarra fantasma', hacia: 'Ahorro largo plazo', monto_minor: 100, motivo: 'No existe' },
    ],
    misiones: [
      { titulo: '🍔 Comida bajo $300', detalle: 'Cocinar más', tipo: 'tope', categoria: 'Comida', meta_minor: 30_000 },
      { titulo: '💰 Ahorro a $200', tipo: 'jarra', jarra: 'Ahorro largo plazo', meta_minor: 20_000 },
      { titulo: '🧾 Tope sin categoría', tipo: 'tope', categoria: 'No existe', meta_minor: 100 },
    ],
  });
  const ia = iaDeMentira(`Aquí va:\n${plan}`);
  await new Promise((x) => ia.servidor.listen(8861, x));
  r = await pedir('/api/plan/generar', { method: 'POST', body: JSON.stringify({ mes, offset: 300 }) });
  const r2 = await pedir('/api/plan/generar', { method: 'POST', body: JSON.stringify({ mes, offset: 300 }) });
  ia.servidor.close();
  ok('arma el plan', r.status === 200 && r.datos.plan?.resumen.includes('Diversión'), `${r.status} ${JSON.stringify(r.datos)}`);
  const tr = r.datos.plan?.traspasos ?? [];
  ok('SOLO QUEDA EL TRASPASO VÁLIDO', tr.length === 1 && tr[0].montoMinor === 5_000 && tr[0].desdeId === diversion.id, JSON.stringify(tr));
  const mis = r.datos.misiones ?? [];
  const comida = snap.categories.find((c) => c.name === 'Comida');
  ok('la misión tope queda ligada a su categoría', mis.some((m) => m.tipo === 'tope' && m.categoryId === comida.id && m.metaMinor === 30_000), JSON.stringify(mis));
  ok('la que no tiene qué medir pasa a acción', mis.some((m) => m.titulo === '🧾 Tope sin categoría' && m.tipo === 'accion'));
  ok('la IA recibe el objetivo en el pedido', JSON.stringify(ia.recibido[0]?.messages).includes('Juntar para el viaje'));
  ok('pedir otro enseguida no vuelve a pagar (429)', r2.status === 429, r2.status);

  console.log('\n3. Aplicar y misiones');
  await pedir('/api/jar-transfers', { method: 'POST', body: JSON.stringify({
    fromJarId: tr[0].desdeId, toJarId: tr[0].haciaId, amountMinor: tr[0].montoMinor, note: 'Plan' }) });
  r = await pedir('/api/plan/traspaso', { method: 'POST', body: JSON.stringify({ mes, indice: 0 }) });
  ok('el traspaso queda marcado como aplicado', r.datos.plan?.traspasos[0].aplicado === true);
  const id = mis[0].id;
  r = await pedir(`/api/plan/mision/${id}`, { method: 'PUT', body: JSON.stringify({ estado: 'cumplida' }) });
  ok('una misión se marca cumplida', r.datos.misiones.find((m) => m.id === id)?.estado === 'cumplida');
  r = await pedir(`/api/plan/mision/${id}`, { method: 'PUT', body: JSON.stringify({ estado: 'descartada' }) });
  ok('y se descarta (deja de verse)', !r.datos.misiones.some((m) => m.id === id));

  snap = (await pedir('/api/snapshot')).datos;
  ok('LAS CUENTAS NO SE TOCARON', JSON.stringify(snap.accounts.map((a) => a.balanceMinor)) === saldosAntes);
  ok('NI LOS MOVIMIENTOS', snap.transactions.length === txAntes, `${txAntes} -> ${snap.transactions.length}`);

  r = await pedir('/api/plan?mes=2026-13');
  ok('rechaza un mes inválido', r.status === 400, r.status);
  cookie = '';
  r = await pedir(`/api/plan?mes=${mes}`);
  ok('exige sesión', r.status === 401, r.status);

  console.log(fallos.length ? `\nFallaron ${fallos.length}: ${fallos.join(', ')}` : '\nTodo bien.');
  process.exit(fallos.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
