/**
 * El servidor MCP y su OAuth, de punta a punta, como lo haría Claude.
 *
 * - Metadatos OAuth y 401 con la pista de dónde pedir permiso.
 * - Registro, aprobación (sin sesión → login; desde otro sitio → no),
 *   intercambio con PKCE, renovación con rotación.
 * - Herramientas: permisos, montos y fechas, freno a repetidos, edición sin
 *   pisar, saldo corrido, lote, bitácora y límites.
 * - Desconectar corta el acceso al instante.
 *
 *   npx wrangler dev --local --port 8860 &
 *   node scripts/prueba-mcp.mjs http://127.0.0.1:8860
 */

const BASE = process.argv[2] ?? 'http://127.0.0.1:8860';
const VUELTA = 'http://localhost:9999/callback';
let cookie = '';
const fallos = [];
const ok = (n, c, d = '') => {
  console.log(`  ${c ? 'OK  ' : 'MAL '} ${n}${c ? '' : `  -> ${typeof d === 'string' ? d : JSON.stringify(d)}`}`);
  if (!c) fallos.push(n);
};
async function pedir(ruta, opciones = {}) {
  const res = await fetch(BASE + ruta, { redirect: 'manual', ...opciones, headers: {
    ...(opciones.body && typeof opciones.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
    ...(cookie ? { Cookie: cookie } : {}), ...(opciones.headers ?? {}) } });
  const c = res.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  const t = await res.text();
  let datos; try { datos = t ? JSON.parse(t) : null; } catch { datos = t; }
  return { status: res.status, datos, headers: res.headers };
}
async function derivar(password, email) {
  const enc = new TextEncoder();
  const m = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode('gg:v1:' + email.trim().toLowerCase()),
    iterations: 210_000, hash: 'SHA-256' }, m, 256);
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const b64url = (buf) => Buffer.from(buf).toString('base64url');
async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge };
}

/** Aprueba con la sesión y devuelve el código. */
async function aprobar(clientId, challenge, extra = {}) {
  const form = new URLSearchParams({
    client_id: clientId, redirect_uri: VUELTA, state: 'xyz', code_challenge: challenge,
    code_challenge_method: 'S256', response_type: 'code', decision: 'aprobar', ...extra,
  });
  const r = await pedir('/oauth/authorize', { method: 'POST', body: form.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE } });
  const loc = r.headers.get('location') ?? '';
  return { r, loc, code: loc ? new URL(loc).searchParams.get('code') : null };
}
async function canjear(params) {
  return pedir('/oauth/token', { method: 'POST', body: new URLSearchParams(params).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
}
let id = 1;
async function mcp(token, method, params) {
  const r = await fetch(BASE + '/mcp', { method: 'POST', headers: {
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, ...(params ? { params } : {}) }) });
  const t = await r.text();
  let datos; try { datos = JSON.parse(t); } catch { datos = t; }
  return { status: r.status, datos, headers: r.headers };
}
async function herramienta(token, name, args = {}) {
  const r = await mcp(token, 'tools/call', { name, arguments: args });
  const res = r.datos.result;
  let valor = res?.content?.[0]?.text;
  try { valor = JSON.parse(valor); } catch { /* texto */ }
  return { error: res?.isError === true, valor };
}

async function main() {
  console.log(`\nProbando contra ${BASE}\n`);
  const email = `mcp+${Date.now()}@ejemplo.test`;
  const alta = await pedir('/api/setup', { method: 'POST', body: JSON.stringify({
    email, password: await derivar('contraseña-larga', email), displayName: 'Abrinay',
    householdName: 'Casa', currency: 'USD', setupKey: 'clave-de-prueba' }) });
  if (alta.status !== 200) { console.log('MAL alta:', alta.status, JSON.stringify(alta.datos)); process.exit(1); }
  const cookieApp = cookie;
  const banco = (await pedir('/api/accounts', { method: 'POST', body: JSON.stringify({
    name: 'Banco', category: 2, currency: 'USD', initialBalanceMinor: 50_000 }) })).datos.account;
  const ahorro = (await pedir('/api/accounts', { method: 'POST', body: JSON.stringify({
    name: 'Ahorro', category: 4, currency: 'USD', initialBalanceMinor: 0 }) })).datos.account;

  console.log('1. Descubrimiento');
  const sinToken = await mcp(null, 'initialize', {});
  ok('sin token: 401', sinToken.status === 401, sinToken.status);
  ok('con la pista resource_metadata', (sinToken.headers.get('www-authenticate') ?? '').includes('/.well-known/oauth-protected-resource'));
  const recurso = await pedir('/.well-known/oauth-protected-resource');
  ok('metadatos del recurso', recurso.datos?.resource === `${BASE}/mcp`, recurso.datos);
  const meta = await pedir('/.well-known/oauth-authorization-server');
  ok('metadatos del servidor, solo S256', meta.datos?.code_challenge_methods_supported?.join() === 'S256', meta.datos);
  const pre = await fetch(BASE + '/mcp', { method: 'OPTIONS' });
  ok('preflight CORS', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*');

  console.log('2. Registro');
  const malo = await pedir('/oauth/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['javascript:alert(1)'] }) });
  ok('rechaza redirect_uri rara', malo.status === 400, malo.datos);
  const reg = await pedir('/oauth/register', { method: 'POST', body: JSON.stringify({
    client_name: 'Claude <script>', redirect_uris: [VUELTA] }) });
  ok('registra', reg.status === 201 && reg.datos.client_id, reg.datos);
  const clientId = reg.datos.client_id;

  console.log('3. Aprobación');
  const { verifier, challenge } = await pkce();
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: VUELTA, response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' });
  cookie = '';
  const sinSesion = await pedir(`/oauth/authorize?${q}`);
  const loc = sinSesion.headers.get('location') ?? '';
  ok('sin sesión manda a iniciar sesión y volver', sinSesion.status === 302 && loc.includes('continuar=%2Foauth%2Fauthorize'), loc);
  cookie = cookieApp;
  const pag = await pedir(`/oauth/authorize?${q}`);
  ok('con sesión muestra la aprobación', pag.status === 200 && String(pag.datos).includes('Conectar'), pag.status);
  ok('escapa el nombre de la IA', !String(pag.datos).includes('<script>'));
  ok('no se deja enmarcar', pag.headers.get('x-frame-options') === 'DENY');
  const otraUri = await pedir(`/oauth/authorize?${new URLSearchParams({ ...Object.fromEntries(q), redirect_uri: 'https://malo.test/cb' })}`);
  ok('redirect_uri distinta: no redirige', otraUri.status === 400 && !otraUri.headers.get('location'));
  const sinPkce = await pedir(`/oauth/authorize?${new URLSearchParams({ ...Object.fromEntries(q), code_challenge_method: 'plain' })}`);
  ok('sin S256: vuelve con error', (sinPkce.headers.get('location') ?? '').includes('error=invalid_request'));

  const ajeno = await pedir('/oauth/authorize', { method: 'POST', headers: {
    'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://malo.test' },
    body: new URLSearchParams({ ...Object.fromEntries(q), decision: 'aprobar' }).toString() });
  ok('aprobar desde otro sitio: 403', ajeno.status === 403, ajeno.status);

  const cancel = await aprobar(clientId, challenge, { decision: 'cancelar' });
  ok('cancelar vuelve con access_denied', cancel.loc.includes('error=access_denied') && cancel.loc.includes('state=xyz'), cancel.loc);

  // Primero solo con permiso de ver (sin marcar «escribir»).
  const soloVer = await pkce();
  const a1 = await aprobar(clientId, soloVer.challenge);
  ok('aprobar devuelve code y state', a1.code && a1.loc.includes('state=xyz'), a1.loc);
  const t1 = await canjear({ grant_type: 'authorization_code', code: a1.code, code_verifier: soloVer.verifier,
    client_id: clientId, redirect_uri: VUELTA });
  ok('canje: token solo de lectura', t1.status === 200 && t1.datos.scope === 'leer', t1.datos);
  const sinCliente = await canjear({ grant_type: 'authorization_code', code: a1.code, code_verifier: soloVer.verifier });
  ok('sin client_id: invalid_client', sinCliente.status === 401 && sinCliente.datos.error === 'invalid_client', sinCliente.datos);
  const reuso = await canjear({ grant_type: 'authorization_code', code: a1.code, code_verifier: soloVer.verifier, client_id: clientId });
  ok('el código no se puede usar dos veces', reuso.status === 400 && reuso.datos.error === 'invalid_grant', reuso.datos);
  const lista1 = await mcp(t1.datos.access_token, 'tools/list');
  const nombres1 = lista1.datos.result.tools.map((t) => t.name);
  ok('solo lectura: no ve herramientas de escribir', nombres1.includes('ver_cuentas') && !nombres1.includes('registrar_gasto'), nombres1);
  const prohibido = await herramienta(t1.datos.access_token, 'registrar_gasto', { monto: '1', cuenta_id: banco.id, descripcion: 'x' });
  ok('y si la llama igual, se niega', prohibido.error && String(prohibido.valor).includes('permiso'), prohibido.valor);

  // Verifier equivocado.
  const otro = await pkce();
  const a2 = await aprobar(clientId, otro.challenge, { escribir: 'si' });
  const malVerif = await canjear({ grant_type: 'authorization_code', code: a2.code, code_verifier: verifier, client_id: clientId });
  ok('verifier equivocado: invalid_grant', malVerif.status === 400 && malVerif.datos.error === 'invalid_grant', malVerif.datos);

  const a3 = await aprobar(clientId, challenge, { escribir: 'si' });
  const t3 = await canjear({ grant_type: 'authorization_code', code: a3.code, code_verifier: verifier, client_id: clientId });
  ok('token de lectura y escritura', t3.status === 200 && t3.datos.scope === 'leer escribir', t3.datos);
  let token = t3.datos.access_token;

  console.log('4. Protocolo');
  const ini = await mcp(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } });
  ok('initialize', ini.datos.result?.serverInfo?.name === 'economy' && ini.datos.result.protocolVersion === '2025-06-18', ini.datos);
  const notif = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  ok('notificación: 202', notif.status === 202, notif.status);
  const lista = await mcp(token, 'tools/list');
  const nombres = lista.datos.result.tools.map((t) => t.name);
  ok('con escribir ve registrar pero no borrar', nombres.includes('registrar_gasto') && !nombres.includes('borrar_movimiento'), nombres);
  const desconocido = await mcp(token, 'algo/raro');
  ok('método desconocido: -32601', desconocido.datos.error?.code === -32601);
  const recursoLeido = await mcp(token, 'resources/read', { uri: 'economy://estado' });
  ok('recurso economy://estado', String(recursoLeido.datos.result?.contents?.[0]?.text ?? '').includes('invariantes'), recursoLeido.datos);
  const prompt = await mcp(token, 'prompts/get', { name: 'cuadrar_cuenta', arguments: { cuenta: 'Banco' } });
  ok('prompt cuadrar_cuenta', String(prompt.datos.result?.messages?.[0]?.content?.text ?? '').includes('saldo_corrido'));

  console.log('5. Herramientas');
  const cuentas = await herramienta(token, 'ver_cuentas');
  ok('ver_cuentas con saldo en dólares', cuentas.valor.find((c) => c.nombre === 'Banco')?.saldo === '500.00', cuentas.valor);
  const personas = await herramienta(token, 'ver_personas');
  ok('ver_personas marca quién conectó', personas.valor[0]?.es_quien_conecto === true, personas.valor);
  const cats = await herramienta(token, 'ver_categorias');
  const comida = cats.valor.find((c) => c.tipo === 'gasto');

  const g = await herramienta(token, 'registrar_gasto', { monto: '12,50', cuenta_id: banco.id, descripcion: 'Super',
    categoria_id: comida.id, fecha: '2026-12-10' });
  ok('registrar_gasto con 12,50', !g.error && g.valor.monto === '12.50' && g.valor.fecha === '2026-12-10', g.valor);
  ok('trae código de 5', /^[0-9A-Z]{5}$/.test(g.valor.codigo ?? ''), g.valor);
  const rep = await herramienta(token, 'registrar_gasto', { monto: 12.5, cuenta_id: banco.id, descripcion: 'Super otra vez', fecha: '2026-12-11' });
  ok('lo repetido se frena', rep.error && String(rep.valor).includes('Parece repetido'), rep.valor);
  const rep2 = await herramienta(token, 'registrar_gasto', { monto: 12.5, cuenta_id: banco.id, descripcion: 'Super otra vez', fecha: '2026-12-11', aunque_parezca_repetido: true });
  ok('...salvo que se diga que no lo es', !rep2.error, rep2.valor);
  const malMonto = await herramienta(token, 'registrar_gasto', { monto: '12.505', cuenta_id: banco.id, descripcion: 'x' });
  ok('tres decimales: no', malMonto.error, malMonto.valor);
  const ambiguo = await herramienta(token, 'registrar_gasto', { monto: '1,250', cuenta_id: banco.id, descripcion: 'x' });
  ok('1,250 es ambiguo: no adivina', ambiguo.error, ambiguo.valor);
  const malFecha = await herramienta(token, 'registrar_gasto', { monto: '1', cuenta_id: banco.id, descripcion: 'x', fecha: '2026-02-30' });
  ok('fecha inexistente: no', malFecha.error, malFecha.valor);
  const ajena = await herramienta(token, 'registrar_gasto', { monto: '1', cuenta_id: 'no-existe', descripcion: 'x' });
  ok('cuenta que no existe: la app lo rechaza', ajena.error && String(ajena.valor).includes('no existe'), ajena.valor);

  const tr = await herramienta(token, 'registrar_transferencia', { cuenta_id: banco.id, hacia_cuenta_id: ahorro.id, monto: '100', fecha: '2026-12-12' });
  ok('transferencia', !tr.error && tr.valor.tipo === 'transferencia' && tr.valor.cuenta_destino === 'Ahorro', tr.valor);

  const ed = await herramienta(token, 'editar_movimiento', { codigo: g.valor.codigo.toLowerCase(), monto: '15', nota: 'con propina' });
  ok('editar solo lo indicado (código en minúsculas sirve)', !ed.error && ed.valor.monto === '15.00' && ed.valor.descripcion === 'Super' && ed.valor.nota === 'con propina', ed.valor);
  const sinCat = await herramienta(token, 'editar_movimiento', { codigo: g.valor.codigo, categoria_id: null });
  ok('null quita la categoría', !sinCat.error && sinCat.valor.categoria === null, sinCat.valor);


  const lote = await herramienta(token, 'registrar_lote', { movimientos: [
    { tipo: 'gasto', monto: '3.25', cuenta_id: banco.id, descripcion: 'Café', fecha: '2026-12-13' },
    { tipo: 'ingreso', monto: '200', cuenta_id: banco.id, descripcion: 'Venta', fecha: '2026-12-13' },
    { tipo: 'gasto', monto: '3.25', cuenta_id: banco.id, descripcion: 'Café repetido', fecha: '2026-12-13' },
    { tipo: 'otro', monto: '1', cuenta_id: banco.id },
  ] });
  ok('lote: guarda 2, frena el repetido y el inválido', lote.valor.guardados?.length === 2 && lote.valor.no_guardados?.length === 2, lote.valor);

  const grande = await herramienta(token, 'registrar_lote', { movimientos: Array.from({ length: 6 }, (_, i) => (
    { tipo: 'gasto', monto: String(i + 1), cuenta_id: banco.id, descripcion: `x${i}` })) });
  ok('lote de más de 5: se pide en partes', grande.error && String(grande.valor).includes('5'), grande.valor);

  const jarras = await herramienta(token, 'ver_jarras');
  const unaJarra = jarras.valor[0];
  const ing = await herramienta(token, 'registrar_ingreso', { monto: '50', cuenta_id: ahorro.id, descripcion: 'Regalo', jarra_id: unaJarra.id, fecha: '2026-12-01' });
  const rep3 = await herramienta(token, 'editar_movimiento', { codigo: ing.valor.codigo, repartir_en_jarras: true });
  ok('de una jarra a repartir, sin mandar jarra_id: null', !rep3.error, rep3.valor);

  const busca = await herramienta(token, 'buscar_movimientos', { texto: 'cafe', desde: '2026-12-13', hasta: '2026-12-13' });
  ok('buscar sin acentos y por día', busca.valor.total_encontrados === 1, busca.valor);
  const corr = await herramienta(token, 'saldo_corrido', { cuenta_id: banco.id });
  // 500 - 15 - 12.50 - 100 - 3.25 + 200 = 569.25
  ok('saldo corrido termina en el saldo real', corr.valor.saldo_actual === '569.25' && corr.valor.filas[0].saldo_despues === '569.25', corr.valor);
  const res = await herramienta(token, 'ver_resumen');
  ok('ver_resumen', !res.error && res.valor.hoy && res.valor.comoLeerlo, Object.keys(res.valor ?? {}));
  const borrarSinPermiso = await herramienta(token, 'borrar_movimiento', { codigo: g.valor.codigo, motivo: 'x' });
  ok('borrar sin permiso sensible: no', borrarSinPermiso.error, borrarSinPermiso.valor);

  console.log('6. Permiso sensible');
  const s = await pkce();
  const a4 = await aprobar(clientId, s.challenge, { escribir: 'si', sensible: 'si' });
  const t4 = await canjear({ grant_type: 'authorization_code', code: a4.code, code_verifier: s.verifier, client_id: clientId });
  ok('token con sensible', t4.datos.scope === 'leer escribir sensible', t4.datos);
  const tk4 = t4.datos.access_token;
  const sinMotivo = await herramienta(tk4, 'borrar_movimiento', { codigo: rep2.valor.codigo });
  ok('borrar exige motivo', sinMotivo.error, sinMotivo.valor);
  const borr = await herramienta(tk4, 'borrar_movimiento', { codigo: rep2.valor.codigo, motivo: 'Era repetido' });
  ok('borrar', !borr.error && borr.valor.borrado.codigo === rep2.valor.codigo, borr.valor);
  const ya = await herramienta(tk4, 'ver_movimiento', { codigo: rep2.valor.codigo });
  ok('ya no está', ya.error, ya.valor);
  const ajuste = await herramienta(tk4, 'corregir_saldo', { cuenta_id: banco.id, saldo: '580.00', nota: 'Cuadre con el banco' });
  ok('corregir saldo', !ajuste.error && ajuste.valor.antes === '581.75' && ajuste.valor.ahora === '580.00', ajuste.valor);
  const sinNota = await herramienta(tk4, 'corregir_saldo', { cuenta_id: banco.id, saldo: '1.00', nota: '' });
  ok('corregir saldo sin nota no se deja', Boolean(sinNota.error), sinNota);
  const conFecha = await herramienta(tk4, 'corregir_saldo', { cuenta_id: banco.id, saldo: '450.00', nota: 'Comisión vieja', fecha: '2026-12-01' });
  ok('corregir saldo con fecha pasada', !conFecha.error && conFecha.valor.ahora === '450.00' && conFecha.valor.antes === '500.00', conFecha.valor);
  const corrido = await herramienta(tk4, 'saldo_corrido', { cuenta_id: banco.id, limite: 200 });
  const filaCorr = corrido.valor?.filas?.find((f) => f.correccion && f.descripcion.startsWith('Comisión vieja'));
  ok('la corrección aparece en el saldo corrido, en su fecha', Boolean(filaCorr) && filaCorr.fecha === '2026-12-01', corrido.valor?.filas?.slice(-4));

  console.log('7. Renovación');
  const ren = await canjear({ grant_type: 'refresh_token', refresh_token: t3.datos.refresh_token, client_id: clientId });
  ok('renovar da tokens nuevos', ren.status === 200 && ren.datos.access_token !== token, ren.datos);
  const ren2 = await canjear({ grant_type: 'refresh_token', refresh_token: t3.datos.refresh_token, client_id: clientId });
  ok('el de renovar viejo ya no sirve', ren2.status === 400, ren2.datos);
  token = ren.datos.access_token;
  ok('el token nuevo funciona', !(await herramienta(token, 'ver_cuentas')).error);

  console.log('8. En la app');
  cookie = cookieApp;
  const cons = await pedir('/api/mcp/conexiones');
  ok('Ajustes lista las conexiones', cons.datos.conexiones?.length === 3, cons.datos);
  const bit = await pedir('/api/mcp/bitacora');
  const borrado = bit.datos.entradas.find((e) => e.herramienta === 'borrar_movimiento' && e.ok);
  ok('la bitácora guarda lo borrado completo', borrado && borrado.detalle.includes('Super otra vez'), borrado);
  ok('y los intentos que fallaron', bit.datos.entradas.some((e) => !e.ok));
  const snap = (await pedir('/api/snapshot')).datos;
  const tx = snap.transactions.find((t) => t.code === g.valor.codigo);
  ok('lo de la IA queda a nombre de quien la conectó', tx && tx.createdBy === snap.members[0].id, tx);
  const conLectura = cons.datos.conexiones.find((c) => c.permisos.length === 1);
  const otroCookie = cookie; cookie = '';
  const sinSesionApp = await pedir(`/api/mcp/conexiones/${conLectura.id}`, { method: 'DELETE' });
  ok('desconectar exige sesión', sinSesionApp.status === 401);
  cookie = otroCookie;
  const des = await pedir(`/api/mcp/conexiones/${conLectura.id}`, { method: 'DELETE' });
  ok('desconectar', des.status === 200, des.datos);
  const muerto = await mcp(t1.datos.access_token, 'tools/list');
  ok('...y el token deja de servir al instante', muerto.status === 401, muerto.status);
  const renMuerto = await canjear({ grant_type: 'refresh_token', refresh_token: t1.datos.refresh_token, client_id: clientId });
  ok('...también el de renovar', renMuerto.status === 400, renMuerto.datos);
  const cambio = await pedir('/api/password', { method: 'POST', body: JSON.stringify({
    currentPassword: await derivar('contraseña-larga', email), newPassword: await derivar('otra-contraseña-larga', email) }) });
  ok('cambiar la contraseña', cambio.status === 200, cambio.datos);
  const trasCambio = await mcp(tk4, 'tools/list');
  ok('...desconecta las IA de esa persona', trasCambio.status === 401, trasCambio.status);
  const quedan = await pedir('/api/mcp/conexiones');
  ok('...y ya no figuran', quedan.datos.conexiones?.length === 0, quedan.datos);

  console.log(fallos.length ? `\n${fallos.length} fallo(s): ${fallos.join(' | ')}\n` : '\nTodo bien.\n');
  process.exit(fallos.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
