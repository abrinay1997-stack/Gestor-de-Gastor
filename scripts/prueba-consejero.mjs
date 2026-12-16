/**
 * El consejero, de punta a punta, contra un Claude de mentira.
 *
 * No hace falta una clave de verdad ni gastar un centavo: se levanta un
 * servidor que habla el protocolo de la API (SSE) y se comprueba lo unico que
 * escribimos nosotros —que es donde pueden estar los errores—:
 *
 *   - que la ruta pida sesion,
 *   - que sin clave avise en vez de romperse,
 *   - QUE LOS NUMEROS QUE VIAJAN COMO CONTEXTO SEAN LOS DE ESTE HOGAR,
 *   - que el contexto vaya marcado para cache, que es lo que abarata cada turno,
 *   - que el texto llegue al navegador a medida que se genera,
 *   - y que la herramienta de detalle se ejecute contra la base y su resultado
 *     vuelva a Claude.
 *
 *   node scripts/prueba-consejero.mjs http://127.0.0.1:8860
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
    ...(opciones.body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) } });
  const c = res.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  const t = await res.text();
  try { return { status: res.status, datos: t ? JSON.parse(t) : null, texto: t }; }
  catch { return { status: res.status, datos: null, texto: t }; }
}
async function derivar(password, email) {
  const enc = new TextEncoder();
  const m = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('gg:v1:' + email.trim().toLowerCase()),
    iterations: 210_000, hash: 'SHA-256' }, m, 256);
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Un evento SSE con la forma que manda la API. */
const sse = (tipo, dato) => `event: ${tipo}\ndata: ${JSON.stringify(dato)}\n\n`;

/** Claude de mentira: guarda lo que recibe y contesta lo que se le diga. */
function claudeDeMentira(guion) {
  const recibido = [];
  let vuelta = 0;
  const servidor = createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      const pedido = JSON.parse(cuerpo);
      recibido.push(pedido);
      const acto = guion[Math.min(vuelta, guion.length - 1)];
      vuelta += 1;
      // Sin stream (el consejo de la semana, el cierre): un mensaje JSON entero.
      if (!pedido.stream) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'msg_x', type: 'message', role: 'assistant', model: pedido.model,
          content: [{ type: 'text', text: acto.textoPlano ?? 'Consejo de prueba.' }],
          stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const e of acto) res.write(e);
      res.end();
    });
  });
  return { servidor, recibido };
}

/** Guion: responde con texto y termina. */
const actoTexto = (texto) => [
  sse('message_start', { type: 'message_start', message: {
    id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5',
    content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 0 } } }),
  sse('content_block_start', { type: 'content_block_start', index: 0,
    content_block: { type: 'text', text: '' } }),
  ...texto.split(' ').map((p, i) => sse('content_block_delta', {
    type: 'content_block_delta', index: 0,
    delta: { type: 'text_delta', text: i === 0 ? p : ` ${p}` } })),
  sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
  sse('message_delta', { type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 5 } }),
  sse('message_stop', { type: 'message_stop' }),
];

/** Guion: pide la herramienta y corta. */
const actoHerramienta = (args, nombre = 'buscar_movimientos') => [
  sse('message_start', { type: 'message_start', message: {
    id: 'msg_2', type: 'message', role: 'assistant', model: 'claude-opus-5',
    content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 0 } } }),
  sse('content_block_start', { type: 'content_block_start', index: 0,
    content_block: { type: 'tool_use', id: 'toolu_1', name: nombre, input: {} } }),
  sse('content_block_delta', { type: 'content_block_delta', index: 0,
    delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) } }),
  sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
  sse('message_delta', { type: 'message_delta',
    delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } }),
  sse('message_stop', { type: 'message_stop' }),
];

async function main() {
  console.log(`\nProbando contra ${BASE}\n`);

  console.log('1. Sin sesión');
  const anon = await fetch(`${BASE}/api/consejo`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mensajes: [] }) });
  ok('exige sesión', anon.status === 401, anon.status);

  const email = `cons+${Date.now()}@ejemplo.test`;
  const alta = await pedir('/api/setup', { method: 'POST', body: JSON.stringify({
    email, password: await derivar('contraseña-larga', email), displayName: 'Abrinay',
    householdName: 'Casa', currency: 'USD', setupKey: 'clave-de-prueba' }) });
  if (alta.status !== 200) { console.log('MAL alta:', alta.status, alta.texto); process.exit(1); }

  const snap0 = (await pedir('/api/snapshot')).datos;
  const cuenta = (await pedir('/api/accounts', { method: 'POST', body: JSON.stringify({
    name: 'BG principal', category: 2, currency: 'USD', initialBalanceMinor: 0 }) })).datos.account;
  const cat = (await pedir('/api/categories', { method: 'POST', body: JSON.stringify({
    name: 'Video musical', type: 'gasto', entityId: snap0.entities[0].id }) })).datos.category;
  await pedir('/api/transactions', { method: 'POST', body: JSON.stringify({
    type: 3, amountMinor: 55924, accountId: cuenta.id, categoryId: cat.id,
    date: Date.now(), description: 'Sebastián · camarógrafo' }) });

  console.log('\n2. Estado');
  const est = await pedir('/api/consejo/estado');
  ok('dice si está disponible', est.status === 200 && typeof est.datos.disponible === 'boolean',
     JSON.stringify(est.datos));

  console.log('\n3. UNA PREGUNTA DE VERDAD, CONTRA UN CLAUDE DE MENTIRA');
  const { servidor, recibido } = claudeDeMentira([
    actoHerramienta({ categoria: 'Video musical' }),
    actoTexto('Gastaste 559.24 en Video musical. Es el 100% del mes.'),
  ]);
  await new Promise((r) => servidor.listen(8861, r));

  const res = await fetch(`${BASE}/api/consejo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ mensajes: [{ rol: 'yo', texto: '¿En qué se fue la plata?' }] }),
  });
  ok('responde 200', res.status === 200, res.status);
  ok('en texto plano y en vivo',
     (res.headers.get('content-type') ?? '').includes('text/plain'),
     res.headers.get('content-type'));

  const respuesta = await res.text();
  ok('el texto llega al navegador', respuesta.includes('559.24'), respuesta.slice(0, 120));
  servidor.close();

  console.log('\n4. Lo que se le manda a Claude');
  ok('hubo dos vueltas: pidió detalle y después respondió', recibido.length === 2, recibido.length);

  const p1 = recibido[0];
  ok('el modelo es Opus 5.5', p1.model === 'claude-opus-5-5', p1.model);
  ok('lleva la herramienta de detalle',
     p1.tools?.[0]?.name === 'buscar_movimientos', JSON.stringify(p1.tools?.[0]?.name));

  const contexto = p1.system?.[1];
  ok('EL CONTEXTO SON LOS NÚMEROS DE ESTE HOGAR',
     typeof contexto?.text === 'string' && contexto.text.includes('55924'),
     (contexto?.text ?? '').slice(0, 100));
  ok('y va marcado para cache, que es lo que abarata cada turno',
     contexto?.cache_control?.type === 'ephemeral', JSON.stringify(contexto?.cache_control));
  ok('las instrucciones van primero y aparte',
     typeof p1.system?.[0]?.text === 'string' && p1.system[0].text.includes('consejero'));

  const p2 = recibido[1];
  const resultado = p2.messages?.[2]?.content?.[0];
  ok('LA HERRAMIENTA CORRIÓ CONTRA LA BASE Y VOLVIÓ',
     resultado?.type === 'tool_result' && String(resultado.content).includes('Sebastián'),
     JSON.stringify(resultado).slice(0, 160));
  ok('con el monto real, en centavos',
     String(resultado?.content ?? '').includes('55924'),
     String(resultado?.content ?? '').slice(0, 120));

  const ctx = JSON.parse(contexto.text.slice(contexto.text.indexOf('{')));
  ok('sabe quién pregunta', ctx.quienPregunta?.nombre === 'Abrinay', JSON.stringify(ctx.quienPregunta));
  ok('separa este mes de toda la historia',
     ctx.esteMes?.gastoMinor === 55924 && Array.isArray(ctx.economiasDesdeSiempre), JSON.stringify(ctx.esteMes?.gastoMinor));
  ok('sabe cuánto creció la plata', Array.isArray(ctx.crecimientoPorMes) && 'crecimiento' in ctx.esteMes);
  ok('la tabla de tipos ya no está al revés', ctx.comoLeerlo.tablas.tx.includes('1 ajuste de saldo'));
  ok('lo que viene trae el detalle cobro por cobro', Array.isArray(ctx.loQueViene?.detalle));
  ok('las instrucciones ya no piden confirmar pagos habituales',
     !p1.system[0].text.includes('hay\nque confirmarlos') && p1.system[0].text.includes('LA APP LO REGISTRA'));
  ok('lleva las herramientas nuevas',
     ['simular_gasto', 'recordar', 'olvidar', 'proponer_movimiento', 'proponer_confirmar_banco', 'proponer_traspaso']
       .every((n) => p1.tools.some((t) => t.name === n)), p1.tools.map((t) => t.name).join(','));

  console.log('\n4b. Propone, recuerda y simula');
  async function preguntarCon(guion, texto) {
    const m = claudeDeMentira(guion);
    await new Promise((r) => m.servidor.listen(8861, r));
    const r = await fetch(`${BASE}/api/consejo`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mensajes: [{ rol: 'yo', texto }], offset: 300 }) });
    const t = await r.text();
    m.servidor.close();
    return { texto: t, recibido: m.recibido };
  }
  const prop = await preguntarCon([
    actoHerramienta({ tipo: 'gasto', monto_minor: 2000, descripcion: 'Gasolina', cuenta: 'bg principal' }, 'proponer_movimiento'),
    actoTexto('Te dejé el botón.'),
  ], 'Anota 20 de gasolina');
  const partes = prop.texto.split('\u001e');
  const propuesta = partes.length >= 3 ? JSON.parse(partes[1]) : null;
  ok('LA PROPUESTA LLEGA AL TELÉFONO, VALIDADA, CON LA CUENTA RESUELTA',
     propuesta?.tipo === 'movimiento' && propuesta.datos.accountId === cuenta.id && propuesta.datos.amountMinor === 2000,
     prop.texto.slice(0, 200));
  ok('y no registró nada por su cuenta',
     !(await pedir('/api/snapshot')).datos.transactions.some((t) => t.description === 'Gasolina'));
  ok('el texto de antes y de después no sale pegado', prop.texto.includes('\u001eTe dejé') || prop.texto.includes('\u001e\n\nTe dejé'), JSON.stringify(prop.texto.slice(-40)));

  const mal = await preguntarCon([
    actoHerramienta({ tipo: 'gasto', monto_minor: 2000, descripcion: 'X', cuenta: 'No existe' }, 'proponer_movimiento'),
    actoTexto('No encontré la cuenta.'),
  ], 'Anota algo');
  const r2 = mal.recibido[1].messages.at(-1).content[0];
  ok('una cuenta que no existe vuelve como error, sin botón', r2.is_error === true && !mal.texto.includes('\u001e'), JSON.stringify(r2).slice(0, 120));

  await preguntarCon([
    actoHerramienta({ tipo: 'meta', texto: 'Juntar 3 meses de colchón' }, 'recordar'),
    actoTexto('Guardado.'),
  ], 'Queremos juntar 3 meses de colchón');
  const notas = await pedir('/api/consejo/notas');
  ok('RECUERDA LA META', notas.datos.notas.some((n) => n.texto.includes('3 meses')), JSON.stringify(notas.datos));

  const sim = await preguntarCon([
    actoHerramienta({ monto_minor: 10000 }, 'simular_gasto'),
    actoTexto('Les alcanza.'),
  ], '¿Podemos gastar 100?');
  const rs = String(sim.recibido[1].messages.at(-1).content[0].content);
  ok('SIMULA EL FIN DE MES CON Y SIN EL GASTO', rs.includes('CON el gasto') && rs.includes('SIN el gasto'), rs.slice(0, 160));
  ok('y en la memoria del contexto aparece la meta',
     sim.recibido[0].system[1].text.includes('3 meses de colch'));

  console.log('\n4d. Corregir, borrar, transferir, fotos y el estado');
  const snapT = (await pedir('/api/snapshot')).datos;
  const codigo = snapT.transactions.find((t) => t.description.startsWith('Sebast')).code;
  const borr = await preguntarCon([actoHerramienta({ codigo }, 'proponer_borrar_movimiento'), actoTexto('Listo.')], 'Bórralo');
  const pb = JSON.parse(borr.texto.split('\u001e')[1] ?? 'null');
  ok('PROPONE BORRAR, EN ROJO, CON EL ID REAL', pb?.tipo === 'borrar' && pb.peligro === true && typeof pb.txId === 'string', borr.texto.slice(0, 160));
  ok('y no borró nada por su cuenta', (await pedir('/api/snapshot')).datos.transactions.some((t) => t.code === codigo));

  const edi = await preguntarCon([actoHerramienta({ codigo, monto_minor: 50000 }, 'proponer_editar_movimiento'), actoTexto('Listo.')], 'Era 500');
  const pe = JSON.parse(edi.texto.split('\u001e')[1] ?? 'null');
  ok('propone corregir solo lo que cambia', pe?.tipo === 'editar' && pe.cambios.amountMinor === 50000 && Object.keys(pe.cambios).length === 1, JSON.stringify(pe));

  const ahorro = (await pedir('/api/accounts', { method: 'POST', body: JSON.stringify({
    name: 'Ahorro', category: 4, currency: 'USD', initialBalanceMinor: 0 }) })).datos.account;
  const tr = await preguntarCon([actoHerramienta({ tipo: 'transferencia', monto_minor: 1000, descripcion: 'Guardar',
    cuenta: 'BG principal', cuenta_destino: 'Ahorro' }, 'proponer_movimiento'), actoTexto('Listo.')], 'Pasa 10 al ahorro');
  const pt = JSON.parse(tr.texto.split('\u001e')[1] ?? 'null');
  ok('propone transferencias entre cuentas', pt?.datos?.type === 4 && pt.datos.destAccountId === ahorro.id, JSON.stringify(pt));

  ok('mientras busca, avisa qué está haciendo', (await preguntarCon([actoHerramienta({ texto: 'x' }), actoTexto('Nada.')], '¿?')).texto.includes('\u001fBuscando'));

  const mFoto = claudeDeMentira([actoTexto('Es una factura de $12.')]);
  await new Promise((r) => mFoto.servidor.listen(8861, r));
  await fetch(`${BASE}/api/consejo`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ mensajes: [{ rol: 'yo', texto: 'Esta factura', imagen: { tipo: 'image/jpeg', datos: '/9j/4AAQSkZJRg==' } }] }) }).then((r) => r.text());
  mFoto.servidor.close();
  const bloque = mFoto.recibido[0]?.messages?.[0]?.content?.[0];
  ok('LA FOTO DE LA FACTURA LLEGA A CLAUDE COMO IMAGEN', bloque?.type === 'image' && bloque.source?.media_type === 'image/jpeg', JSON.stringify(bloque).slice(0, 100));

  console.log('\n4c. Lo que escribe solo, conversaciones y avisos');
  const jsonSem = JSON.stringify({ consejos: [
    { titulo: '⚠️ Regalos altos', texto: 'Van $80 en regalos.', accion: 'Pon un tope.' },
    { titulo: '✅ Ahorro', texto: 'Ahorros creció $20.', accion: '' }] });
  const mSem = claudeDeMentira([{ textoPlano: jsonSem }, { textoPlano: 'Texto suelto.' }]);
  await new Promise((r) => mSem.servidor.listen(8861, r));
  const sem1 = await pedir('/api/consejo/semana?offset=300');
  const sem2 = await pedir('/api/consejo/semana?offset=300');
  const sem3 = await pedir('/api/consejo/semana?offset=300&nuevo=1');
  mSem.servidor.close();
  ok('escribe los consejos de la semana, separados',
    sem1.datos?.consejos?.length === 2 && sem1.datos.consejos[0].titulo === '⚠️ Regalos altos', JSON.stringify(sem1.datos));
  ok('Y NO LO PAGA DOS VECES', mSem.recibido.length === 1 && sem2.datos?.consejos?.[0]?.texto === 'Van $80 en regalos.', mSem.recibido.length);
  ok('«Actualizar» tocado enseguida no vuelve a pagar', mSem.recibido.length === 1 && sem3.datos?.consejos?.length === 2, mSem.recibido.length);

  const idc = crypto.randomUUID();
  await pedir(`/api/consejo/conversaciones/${idc}`, { method: 'PUT', body: JSON.stringify({ mensajes: [
    { rol: 'yo', texto: '¿Cómo venimos?' }, { rol: 'claude', texto: 'Bien.' }] }) });
  const lista = await pedir('/api/consejo/conversaciones');
  const una = await pedir(`/api/consejo/conversaciones/${idc}`);
  ok('guarda y devuelve la conversación', lista.datos.conversaciones.some((c) => c.id === idc) && una.datos.mensajes.length === 2);

  await pedir('/api/avisos/descartar', { method: 'POST', body: JSON.stringify({ clave: 'prueba:1' }) });
  const snapA = await pedir('/api/snapshot');
  ok('el aviso descartado queda guardado para los dos', snapA.datos.avisosDescartados?.includes('prueba:1'));

  console.log('\n5. Entradas inválidas');
  const fotoMala = await pedir('/api/consejo', { method: 'POST', body: JSON.stringify({
    mensajes: [{ rol: 'yo', texto: 'x', imagen: { tipo: 'image/gif', datos: 'AAAA' } }] }) });
  ok('rechaza una foto de un tipo que no es', fotoMala.status === 400, fotoMala.status);
  const vacio = await pedir('/api/consejo', { method: 'POST', body: JSON.stringify({ mensajes: [] }) });
  ok('rechaza sin pregunta', vacio.status === 400, vacio.status);
  const larga = await pedir('/api/consejo', { method: 'POST', body: JSON.stringify({
    mensajes: Array.from({ length: 50 }, () => ({ rol: 'yo', texto: 'hola' })) }) });
  ok('corta una conversación interminable', larga.status === 400, larga.status);

  console.log();
  if (fallos.length) { console.log(`FALLARON ${fallos.length}: ${fallos.join(', ')}`); process.exit(1); }
  console.log('Todo bien.');
}
main().catch((e) => { console.error(e); process.exit(1); });
