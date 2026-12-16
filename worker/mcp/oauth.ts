/**
 * OAuth 2.1 para conectar otras IA por MCP.
 *
 * Es lo que piden Claude y los demas clientes MCP: la IA se registra sola
 * (Dynamic Client Registration, RFC 7591), manda a la persona a esta app a
 * aprobarla, y recibe un token. Sin la aprobacion de alguien del hogar, con
 * su sesion abierta, una IA registrada no puede ver nada.
 *
 * - Solo codigo de autorizacion con PKCE S256. Nada de flujos implicitos.
 * - Clientes publicos (sin secreto): el PKCE es lo que protege el codigo.
 * - Codigos de un solo uso y 5 minutos. Tokens de acceso de 1 hora; los de
 *   renovacion duran 90 dias y se cambian por otros cada vez que se usan.
 * - En la base solo se guarda el SHA-256 de cada codigo y token.
 */

import { sesionActual, sha256Hex, type Sesion } from '../auth.ts';
import type { Env } from '../env.ts';

const DURACION_CODIGO = 5 * 60_000;
const DURACION_ACCESO = 60 * 60_000;
const DURACION_RENOVAR = 90 * 24 * 60 * 60_000;

export type Permiso = 'leer' | 'escribir' | 'sensible';
export const PERMISOS: readonly Permiso[] = ['leer', 'escribir', 'sensible'];

export interface Conexion {
  sesion: Sesion;
  conexionId: string;
  permisos: Set<Permiso>;
  clienteNombre: string;
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function aleatorio(bytes = 32): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return base64url(b);
}

function base64url(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function s256(verifier: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(d));
}

function igualSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
};

export const conCors = (r: Response): Response => {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(CORS)) h.set(k, v);
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
};

export const preflight = (): Response => new Response(null, { status: 204, headers: CORS });

const jsonOAuth = (data: unknown, status = 200): Response =>
  conCors(new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  }));

const errorOAuth = (codigo: string, descripcion: string, status = 400): Response =>
  jsonOAuth({ error: codigo, error_description: descripcion }, status);

/** Los permisos como texto, siempre en el mismo orden y siempre con «leer». */
export function normalizarPermisos(lista: Iterable<string>): string {
  const s = new Set(lista);
  s.add('leer');
  // Borrar o corregir saldos sin poder registrar no tiene sentido.
  if (s.has('sensible')) s.add('escribir');
  return PERMISOS.filter((p) => s.has(p)).join(' ');
}

/**
 * Las direcciones a las que se puede devolver el codigo: https, o http solo en
 * la propia compu (clientes de escritorio). Nada de esquemas raros.
 */
function redirectValida(u: string): boolean {
  try {
    const url = new URL(u);
    if (url.hash) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Metadatos (RFC 8414 y RFC 9728)
// ---------------------------------------------------------------------------

export function metadatosServidor(origen: string): Response {
  return jsonOAuth({
    issuer: origen,
    authorization_endpoint: `${origen}/oauth/authorize`,
    token_endpoint: `${origen}/oauth/token`,
    registration_endpoint: `${origen}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: PERMISOS,
  });
}

export function metadatosRecurso(origen: string): Response {
  return jsonOAuth({
    resource: `${origen}/mcp`,
    authorization_servers: [origen],
    scopes_supported: PERMISOS,
    bearer_methods_supported: ['header'],
    resource_name: 'Economy',
  });
}

// ---------------------------------------------------------------------------
// Registro de clientes (RFC 7591)
// ---------------------------------------------------------------------------

export async function registrar(req: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
    if (typeof body !== 'object' || body === null) throw new Error();
  } catch {
    return errorOAuth('invalid_client_metadata', 'El cuerpo no es JSON válido');
  }

  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
    return errorOAuth('invalid_redirect_uri', 'Hacen falta entre 1 y 10 redirect_uris');
  }
  if (!uris.every((u) => typeof u === 'string' && u.length <= 500 && redirectValida(u))) {
    return errorOAuth('invalid_redirect_uri', 'Las redirect_uris deben ser https (o http en localhost)');
  }

  const nombre = typeof body.client_name === 'string' && body.client_name.trim()
    ? body.client_name.trim().slice(0, 80)
    : 'Una IA sin nombre';

  // El registro es publico (asi lo pide el protocolo), asi que no puede
  // llenar la base: se barren los clientes de mas de un dia que nadie aprobo,
  // y hay un techo.
  const t = Date.now();
  await env.DB.prepare(
    `DELETE FROM mcp_cliente WHERE created_at < ?1
        AND id NOT IN (SELECT cliente_id FROM mcp_conexion)`,
  ).bind(t - 24 * 60 * 60_000).run();
  const cuantos = await env.DB.prepare('SELECT COUNT(*) AS n FROM mcp_cliente').first<{ n: number }>();
  if ((cuantos?.n ?? 0) >= 500) {
    return errorOAuth('temporarily_unavailable', 'Demasiados registros. Prueba más tarde.', 503);
  }

  const id = `ia_${aleatorio(16)}`;
  await env.DB.prepare(
    'INSERT INTO mcp_cliente (id, nombre, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)',
  ).bind(id, nombre, JSON.stringify(uris), t).run();

  return jsonOAuth({
    client_id: id,
    client_id_issued_at: Math.floor(t / 1000),
    client_name: nombre,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, 201);
}

async function clientePorId(env: Env, id: string) {
  const fila = await env.DB.prepare('SELECT id, nombre, redirect_uris FROM mcp_cliente WHERE id = ?1')
    .bind(id).first<{ id: string; nombre: string; redirect_uris: string }>();
  if (!fila) return null;
  let uris: string[] = [];
  try { uris = JSON.parse(fila.redirect_uris); } catch { /* queda vacio */ }
  return { id: fila.id, nombre: fila.nombre, uris };
}

// ---------------------------------------------------------------------------
// Autorizacion: la pantalla donde la persona aprueba
// ---------------------------------------------------------------------------

interface Pedido {
  clientId: string;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  scope: string;
}

/** Lee y valida el pedido. Devuelve una pagina de error si no se puede ni redirigir. */
async function leerPedido(
  p: URLSearchParams, env: Env,
): Promise<{ pedido: Pedido; nombre: string } | Response> {
  const clientId = p.get('client_id') ?? '';
  const redirectUri = p.get('redirect_uri') ?? '';
  const cliente = clientId ? await clientePorId(env, clientId) : null;

  // Si el cliente o la direccion de vuelta no son validos NO se redirige: es
  // la forma clasica de usar un servidor OAuth para mandar a alguien a un
  // sitio falso.
  if (!cliente) return pagina('Conexión no válida', 'Esta IA no está registrada. Vuelve a conectarla desde la IA.', 400);
  if (!cliente.uris.includes(redirectUri)) {
    return pagina('Conexión no válida', 'La dirección de vuelta no coincide con la que registró la IA.', 400);
  }

  const volver = (error: string, descripcion: string) => {
    const u = new URL(redirectUri);
    u.searchParams.set('error', error);
    u.searchParams.set('error_description', descripcion);
    const st = p.get('state');
    if (st) u.searchParams.set('state', st);
    return Response.redirect(u.toString(), 302);
  };

  if (p.get('response_type') !== 'code') return volver('unsupported_response_type', 'Solo se admite code');
  const codeChallenge = p.get('code_challenge') ?? '';
  if (p.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    return volver('invalid_request', 'Hace falta PKCE con S256');
  }

  const pedidos = (p.get('scope') ?? '').split(/\s+/).filter((s) => (PERMISOS as string[]).includes(s));
  return {
    pedido: {
      clientId, redirectUri, codeChallenge,
      state: p.get('state'),
      scope: normalizarPermisos(pedidos.length ? pedidos : ['leer', 'escribir']),
    },
    nombre: cliente.nombre,
  };
}

export async function autorizar(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);

  if (req.method === 'GET') {
    const r = await leerPedido(url.searchParams, env);
    if (r instanceof Response) return r;

    const sesion = await sesionActual(req, env);
    if (!sesion) {
      // Que inicie sesion en la app y vuelva aca solo.
      const destino = new URL('/', url.origin);
      destino.searchParams.set('continuar', url.pathname + url.search);
      return Response.redirect(destino.toString(), 302);
    }
    return paginaDeAprobacion(r.pedido, r.nombre, sesion);
  }

  if (req.method !== 'POST') return new Response('Método no permitido', { status: 405 });

  // Solo desde esta misma pagina. La cookie de sesion ya es SameSite=Lax (no
  // viaja en un POST desde otro sitio); esto lo confirma por las dudas.
  const origen = req.headers.get('Origin');
  if (origen !== url.origin) return pagina('No se pudo aprobar', 'El pedido no salió de esta página.', 403);

  const sesion = await sesionActual(req, env);
  if (!sesion) return pagina('Sesión cerrada', 'Abre Economy, inicia sesión y vuelve a conectar la IA.', 401);

  const form = await req.formData();
  const p = new URLSearchParams();
  for (const k of ['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'response_type']) {
    const v = form.get(k);
    if (typeof v === 'string') p.set(k, v);
  }
  const r = await leerPedido(p, env);
  if (r instanceof Response) return r;
  const { pedido } = r;

  const vuelta = new URL(pedido.redirectUri);
  if (pedido.state) vuelta.searchParams.set('state', pedido.state);
  vuelta.searchParams.set('iss', url.origin);

  if (form.get('decision') !== 'aprobar') {
    vuelta.searchParams.set('error', 'access_denied');
    vuelta.searchParams.set('error_description', 'La persona no aprobó la conexión');
    return Response.redirect(vuelta.toString(), 302);
  }

  // Lo que la persona marco, no lo que la IA pidio.
  const marcados = ['leer'];
  if (form.get('escribir') === 'si') marcados.push('escribir');
  if (form.get('sensible') === 'si') marcados.push('sensible');
  const permisos = normalizarPermisos(marcados);

  const codigo = aleatorio(32);
  await env.DB.prepare(
    `INSERT INTO mcp_codigo (hash, cliente_id, member_id, redirect_uri, code_challenge, permisos, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  ).bind(
    await sha256Hex(codigo), pedido.clientId, sesion.memberId, pedido.redirectUri,
    pedido.codeChallenge, permisos, Date.now() + DURACION_CODIGO,
  ).run();

  vuelta.searchParams.set('code', codigo);
  return Response.redirect(vuelta.toString(), 302);
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

async function emitir(env: Env, conexionId: string, permisos: string): Promise<Response> {
  const acceso = aleatorio(32);
  const renovar = aleatorio(32);
  const t = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO mcp_token (hash, conexion_id, tipo, expires_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(await sha256Hex(acceso), conexionId, 'acceso', t + DURACION_ACCESO),
    env.DB.prepare('INSERT INTO mcp_token (hash, conexion_id, tipo, expires_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(await sha256Hex(renovar), conexionId, 'renovar', t + DURACION_RENOVAR),
    // Los vencidos de esta conexion no sirven para nada.
    env.DB.prepare('DELETE FROM mcp_token WHERE conexion_id = ?1 AND expires_at < ?2').bind(conexionId, t),
  ]);
  return jsonOAuth({
    access_token: acceso,
    token_type: 'Bearer',
    expires_in: DURACION_ACCESO / 1000,
    refresh_token: renovar,
    scope: permisos,
  });
}

export async function token(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return errorOAuth('invalid_request', 'Usa POST', 405);

  let p: URLSearchParams;
  const tipo = req.headers.get('Content-Type') ?? '';
  try {
    if (tipo.includes('application/json')) {
      const j = await req.json() as Record<string, unknown>;
      p = new URLSearchParams();
      for (const [k, v] of Object.entries(j)) if (typeof v === 'string') p.set(k, v);
    } else {
      p = new URLSearchParams(await req.text());
    }
  } catch {
    return errorOAuth('invalid_request', 'Cuerpo ilegible');
  }

  const clientId = p.get('client_id') ?? '';
  const grant = p.get('grant_type');
  const t = Date.now();
  // Clientes publicos: OAuth 2.1 les pide identificarse siempre.
  if (!clientId) return errorOAuth('invalid_client', 'Falta client_id', 401);

  if (grant === 'authorization_code') {
    const codigo = p.get('code') ?? '';
    const verifier = p.get('code_verifier') ?? '';
    if (!codigo || !verifier) return errorOAuth('invalid_request', 'Faltan code o code_verifier');

    // DELETE ... RETURNING: leer y gastar el codigo en un solo paso, asi dos
    // pedidos simultaneos con el mismo codigo no consiguen dos tokens.
    const fila = await env.DB.prepare(
      `DELETE FROM mcp_codigo WHERE hash = ?1
       RETURNING cliente_id, member_id, redirect_uri, code_challenge, permisos, expires_at`,
    ).bind(await sha256Hex(codigo)).first<{
      cliente_id: string; member_id: string; redirect_uri: string;
      code_challenge: string; permisos: string; expires_at: number;
    }>();

    if (!fila || fila.expires_at < t) return errorOAuth('invalid_grant', 'El código no es válido o venció');
    if (clientId !== fila.cliente_id) return errorOAuth('invalid_grant', 'El código es de otra app');
    const redirect = p.get('redirect_uri');
    if (redirect && redirect !== fila.redirect_uri) return errorOAuth('invalid_grant', 'La redirect_uri no coincide');
    if (!igualSeguro(await s256(verifier), fila.code_challenge)) {
      return errorOAuth('invalid_grant', 'El code_verifier no coincide');
    }

    const datos = await env.DB.prepare(
      `SELECT m.household_id, c.nombre FROM member m, mcp_cliente c
        WHERE m.id = ?1 AND c.id = ?2`,
    ).bind(fila.member_id, fila.cliente_id).first<{ household_id: string; nombre: string }>();
    if (!datos) return errorOAuth('invalid_grant', 'La persona o la app ya no existen');

    const conexionId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO mcp_conexion (id, household_id, member_id, cliente_id, cliente_nombre, permisos, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    ).bind(conexionId, datos.household_id, fila.member_id, fila.cliente_id, datos.nombre, fila.permisos, t).run();

    return emitir(env, conexionId, fila.permisos);
  }

  if (grant === 'refresh_token') {
    const renovar = p.get('refresh_token') ?? '';
    if (!renovar) return errorOAuth('invalid_request', 'Falta refresh_token');

    // Rotacion: el token de renovacion se gasta al usarlo.
    const fila = await env.DB.prepare(
      `DELETE FROM mcp_token WHERE hash = ?1 AND tipo = 'renovar' RETURNING conexion_id, expires_at`,
    ).bind(await sha256Hex(renovar)).first<{ conexion_id: string; expires_at: number }>();
    if (!fila || fila.expires_at < t) return errorOAuth('invalid_grant', 'El token de renovación no es válido');

    const con = await env.DB.prepare(
      'SELECT cliente_id, permisos, revoked_at FROM mcp_conexion WHERE id = ?1',
    ).bind(fila.conexion_id).first<{ cliente_id: string; permisos: string; revoked_at: number | null }>();
    if (!con || con.revoked_at !== null) return errorOAuth('invalid_grant', 'La conexión fue desconectada');
    if (clientId !== con.cliente_id) return errorOAuth('invalid_grant', 'El token es de otra app');

    return emitir(env, fila.conexion_id, con.permisos);
  }

  return errorOAuth('unsupported_grant_type', 'Solo authorization_code y refresh_token');
}

/** La conexion detras de un token de acceso, o null. */
export async function conexionDelToken(req: Request, env: Env): Promise<Conexion | null> {
  const auth = req.headers.get('Authorization') ?? '';
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(auth.trim());
  if (!m) return null;

  const t = Date.now();
  const fila = await env.DB.prepare(
    `SELECT c.id AS conexion_id, c.permisos, c.cliente_nombre, c.last_used_at,
            m.id AS member_id, m.household_id, m.email, m.display_name, m.color
       FROM mcp_token k
       JOIN mcp_conexion c ON c.id = k.conexion_id
       JOIN member m ON m.id = c.member_id
      WHERE k.hash = ?1 AND k.tipo = 'acceso' AND k.expires_at > ?2 AND c.revoked_at IS NULL`,
  ).bind(await sha256Hex(m[1]), t).first<{
    conexion_id: string; permisos: string; cliente_nombre: string; last_used_at: number | null;
    member_id: string; household_id: string; email: string; display_name: string; color: string;
  }>();
  if (!fila) return null;

  // «Usada por ultima vez», sin escribir en cada pedido.
  if (!fila.last_used_at || t - fila.last_used_at > 60_000) {
    await env.DB.prepare('UPDATE mcp_conexion SET last_used_at = ?1 WHERE id = ?2')
      .bind(t, fila.conexion_id).run();
  }

  return {
    conexionId: fila.conexion_id,
    clienteNombre: fila.cliente_nombre,
    permisos: new Set(fila.permisos.split(' ') as Permiso[]),
    sesion: {
      memberId: fila.member_id,
      householdId: fila.household_id,
      email: fila.email,
      displayName: fila.display_name,
      color: fila.color,
    },
  };
}

// ---------------------------------------------------------------------------
// Paginas
// ---------------------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!
));

const ESTILO = `
  :root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--txt:#111827;--sub:#6b7280;--borde:#e5e7eb;--verde:#059669}
  @media (prefers-color-scheme:dark){:root{--bg:#0b0f14;--card:#151b23;--txt:#f3f4f6;--sub:#9ca3af;--borde:#273140}}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
  min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px}
  .card{background:var(--card);border:1px solid var(--borde);border-radius:20px;padding:24px;max-width:420px;width:100%}
  .logo{width:48px;height:48px;border-radius:14px;margin-bottom:12px}
  h1{font-size:20px;margin:0 0 6px}p{margin:0 0 14px;color:var(--sub)}
  label{display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid var(--borde);border-radius:14px;margin-bottom:8px;cursor:pointer}
  label b{display:block;color:var(--txt);font-weight:600}label span{color:var(--sub);font-size:13px}
  input[type=checkbox]{width:18px;height:18px;margin-top:2px;accent-color:var(--verde)}
  .botones{display:flex;gap:8px;margin-top:16px}
  button{flex:1;border:0;border-radius:14px;padding:12px;font:inherit;font-weight:600;cursor:pointer}
  .si{background:var(--verde);color:#fff}.no{background:transparent;color:var(--txt);border:1px solid var(--borde)}
  .nota{font-size:12px;margin-top:14px}
`;

function pagina(
  titulo: string, mensaje: string, status = 200, cuerpo = '',
  /** Adonde puede volver el formulario despues del POST (el redirect a la IA). */
  vuelta: string | null = null,
): Response {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)} · Economy</title>
<style>${ESTILO}</style></head><body><div class="card">
<img class="logo" src="/icono.svg" alt=""><h1>${esc(titulo)}</h1><p>${esc(mensaje)}</p>${cuerpo}</div></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      // Que nadie la meta en un iframe para hacer clic por la persona.
      'X-Frame-Options': 'DENY',
      // form-action tambien rige el redirect que sigue al envio: sin el origen
      // de la IA, Chrome y Safari bloquean la vuelta con el codigo.
      'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'${vuelta ? ` ${vuelta}` : ''}; frame-ancestors 'none'`,
      // same-origin y no no-referrer: con no-referrer el POST de esta misma
      // pagina viaja con «Origin: null» y la comprobacion de origen lo rechaza.
      'Referrer-Policy': 'same-origin',
    },
  });
}

function paginaDeAprobacion(p: Pedido, nombre: string, s: Sesion): Response {
  const pide = new Set(p.scope.split(' '));
  const oculto = (k: string, v: string | null) =>
    v === null ? '' : `<input type="hidden" name="${k}" value="${esc(v)}">`;
  const form = `<form method="post" action="/oauth/authorize">
${oculto('client_id', p.clientId)}${oculto('redirect_uri', p.redirectUri)}${oculto('state', p.state)}
${oculto('code_challenge', p.codeChallenge)}${oculto('code_challenge_method', 'S256')}${oculto('response_type', 'code')}
<label><input type="checkbox" checked disabled><div><b>Ver</b><span>Cuentas, saldos, movimientos, jarras, habituales y estadísticas.</span></div></label>
<label><input type="checkbox" name="escribir" value="si" ${pide.has('escribir') ? 'checked' : ''}><div><b>Registrar y editar</b><span>Gastos, ingresos, transferencias, jarras y pagos habituales.</span></div></label>
<label><input type="checkbox" name="sensible" value="si"><div><b>Borrar y corregir saldos</b><span>Borrar movimientos e igualar una cuenta con el banco. Apagado por defecto.</span></div></label>
<div class="botones"><button class="no" name="decision" value="cancelar">Cancelar</button>
<button class="si" name="decision" value="aprobar">Conectar</button></div>
<p class="nota">Todo lo que haga queda en Ajustes → Conexiones de IA, a tu nombre, y la puedes desconectar ahí cuando quieras.</p>
</form>`;
  return pagina(
    `Conectar «${nombre}»`,
    `${s.displayName}, esta IA quiere usar Economy en tu nombre. Elige qué le dejas hacer.`,
    200,
    form,
    new URL(p.redirectUri).origin,
  );
}
