/**
 * El aniversario: el 23 de cada mes.
 *
 * - GET  /api/aniversario             lo que ve quien pregunta este mes.
 * - POST /api/aniversario/mensaje     aprobar (y de paso editar) el mensaje.
 *                                     Solo quien aprueba; los demás, 403.
 * - POST /api/aniversario/foto        subir la foto del mes (cuerpo binario).
 * - GET  /api/aniversario/foto/<mes>  leerla, solo del propio hogar.
 *
 * Unos días antes del 23 el disparador diario le pide al consejero un
 * borrador (generarBorradores). Nadie lo ve salvo quien aprueba, y el 23, si
 * no hay uno aprobado, sale un mensaje de respaldo fijo.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Sesion } from '../auth.ts';
import type { Env } from '../env.ts';
import { cuerpo, difundir, error, json } from '../http.ts';
import { proveedoresDe } from './consejo.ts';
import { apodoDelMes, vistaMensaje, type FilaMensaje } from '../../shared/aniversario.ts';
import { hoyEnPanama, mesPanama } from '../../shared/panama.ts';

const MES_VALIDO = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_MENSAJE = 280;
const MAX_FOTO = 5 * 1024 * 1024;
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];

export const claveFoto = (householdId: string, mes: string) => `hogar/${householdId}/aniversario/${mes}.webp`;

async function aprobadorDe(env: Env, householdId: string): Promise<string | null> {
  const f = await env.DB.prepare('SELECT aprobador_id FROM aniversario_config WHERE household_id = ?1')
    .bind(householdId).first<{ aprobador_id: string }>();
  return f?.aprobador_id ?? null;
}

async function apodosDe(env: Env, householdId: string, memberId: string): Promise<string[]> {
  const f = await env.DB.prepare('SELECT apodos FROM aniversario_apodo WHERE household_id = ?1 AND member_id = ?2')
    .bind(householdId, memberId).first<{ apodos: string }>();
  try {
    const lista = JSON.parse(f?.apodos ?? '[]') as unknown;
    return Array.isArray(lista) ? lista.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

async function mensajeDe(env: Env, householdId: string, mes: string): Promise<FilaMensaje | null> {
  return env.DB.prepare(
    'SELECT mes, texto, estado FROM aniversario_mensaje WHERE household_id = ?1 AND mes = ?2',
  ).bind(householdId, mes).first<FilaMensaje>();
}

/** La foto de este mes o, si no hay, la última anterior. */
async function fotoHasta(env: Env, householdId: string, mes: string): Promise<string | null> {
  const f = await env.DB.prepare(
    'SELECT mes FROM aniversario_foto WHERE household_id = ?1 AND mes <= ?2 ORDER BY mes DESC LIMIT 1',
  ).bind(householdId, mes).first<{ mes: string }>();
  return f?.mes ?? null;
}

export async function traer(_req: Request, env: Env, sesion: Sesion): Promise<Response> {
  const hoy = hoyEnPanama();
  const mes = mesPanama(hoy);
  const aprobador = await aprobadorDe(env, sesion.householdId);
  const esAprobador = aprobador === sesion.memberId;
  const [apodos, fila, fotoMes] = await Promise.all([
    apodosDe(env, sesion.householdId, sesion.memberId),
    mensajeDe(env, sesion.householdId, mes),
    fotoHasta(env, sesion.householdId, mes),
  ]);
  return json({
    mes,
    esAprobador,
    ...apodoDelMes(apodos, mes),
    ...vistaMensaje(fila, esAprobador, hoy.dia),
    fotoMes: env.FOTOS_PRIVADAS ? fotoMes : null,
    fotosDisponibles: Boolean(env.FOTOS_PRIVADAS),
  });
}

/**
 * Aprobar el mensaje del mes, con el texto que venga (editado o el mismo
 * borrador). La identidad se comprueba acá, en el servidor: esconder el
 * botón no alcanza.
 */
export async function aprobar(req: Request, env: Env, sesion: Sesion): Promise<Response> {
  const aprobador = await aprobadorDe(env, sesion.householdId);
  if (!aprobador || aprobador !== sesion.memberId) {
    return error('Solo quien aprueba los mensajes del aniversario puede hacerlo', 403);
  }
  const body = await cuerpo(req);
  const mes = typeof body.mes === 'string' && MES_VALIDO.test(body.mes) ? body.mes : mesPanama(hoyEnPanama());
  const texto = String(body.texto ?? '').trim();
  if (!texto) return error('El mensaje no puede ir vacío', 400);
  if (texto.length > MAX_MENSAJE) return error(`El mensaje puede tener hasta ${MAX_MENSAJE} caracteres`, 400);

  const ahora = Date.now();
  await env.DB.prepare(
    `INSERT INTO aniversario_mensaje (id, household_id, mes, texto, estado, propuesto_at, aprobado_at, aprobado_por)
     VALUES (?1, ?2, ?3, ?4, 'aprobado', ?5, ?5, ?6)
     ON CONFLICT(household_id, mes) DO UPDATE SET
       texto = excluded.texto, estado = 'aprobado', aprobado_at = excluded.aprobado_at,
       aprobado_por = excluded.aprobado_por`,
  ).bind(crypto.randomUUID(), sesion.householdId, mes, texto, ahora, sesion.memberId).run();

  await difundir(env, sesion.householdId, { kind: 'setting:upsert', clave: 'aniversario', by: sesion.memberId });
  return json({ ok: true, mes, texto });
}

export async function subirFoto(req: Request, env: Env, sesion: Sesion): Promise<Response> {
  if (!env.FOTOS_PRIVADAS) return error('Las fotos todavía no están activadas', 503);
  const tipo = (req.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (!TIPOS_FOTO.includes(tipo)) return error('La foto tiene que ser JPEG, PNG o WebP', 415);
  const largo = Number(req.headers.get('Content-Length') ?? '0');
  if (largo > MAX_FOTO) return error('La foto puede pesar hasta 5 MB', 413);
  const datos = await req.arrayBuffer();
  if (datos.byteLength === 0) return error('Falta la foto', 400);
  if (datos.byteLength > MAX_FOTO) return error('La foto puede pesar hasta 5 MB', 413);

  const pedido = new URL(req.url).searchParams.get('mes');
  const mes = pedido && MES_VALIDO.test(pedido) ? pedido : mesPanama(hoyEnPanama());
  const clave = claveFoto(sesion.householdId, mes);
  await env.FOTOS_PRIVADAS.put(clave, datos, { httpMetadata: { contentType: tipo } });
  await env.DB.prepare(
    `INSERT INTO aniversario_foto (household_id, mes, clave_r2, subida_por, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(household_id, mes) DO UPDATE SET clave_r2 = excluded.clave_r2,
       subida_por = excluded.subida_por, updated_at = excluded.updated_at`,
  ).bind(sesion.householdId, mes, clave, sesion.memberId, Date.now()).run();

  await difundir(env, sesion.householdId, { kind: 'setting:upsert', clave: 'aniversario', by: sesion.memberId });
  return json({ ok: true, mes });
}

/**
 * La foto de un mes. La clave se arma con el hogar de la sesión, así que no
 * hay forma de pedir la de otro hogar. Nunca hay URL pública.
 */
export async function leerFoto(_req: Request, env: Env, sesion: Sesion, mes: string): Promise<Response> {
  if (!env.FOTOS_PRIVADAS) return error('Las fotos todavía no están activadas', 503);
  if (!MES_VALIDO.test(mes)) return error('Mes no válido', 400);
  const fila = await env.DB.prepare(
    'SELECT clave_r2 FROM aniversario_foto WHERE household_id = ?1 AND mes = ?2',
  ).bind(sesion.householdId, mes).first<{ clave_r2: string }>();
  if (!fila || !fila.clave_r2.startsWith(`hogar/${sesion.householdId}/`)) return error('No hay foto', 404);
  const obj = await env.FOTOS_PRIVADAS.get(fila.clave_r2);
  if (!obj) return error('No hay foto', 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'image/webp',
      'Cache-Control': 'private, no-store',
    },
  });
}

/**
 * Los borradores del mes. Corre en el disparador diario: del 19 al 22 (hora
 * de Panamá), en cada hogar que tenga quien apruebe y todavía no tenga
 * mensaje este mes, le pide uno al consejero. Si la IA falla, deja el
 * borrador vacío para que lo escriba a mano quien aprueba.
 */
export async function generarBorradores(env: Env, ahora = new Date()): Promise<number> {
  const hoy = hoyEnPanama(ahora);
  if (hoy.dia < 19 || hoy.dia > 22) return 0;
  const mes = mesPanama(hoy);
  const { results } = await env.DB.prepare(
    `SELECT c.household_id FROM aniversario_config c
      WHERE NOT EXISTS (SELECT 1 FROM aniversario_mensaje m WHERE m.household_id = c.household_id AND m.mes = ?1)`,
  ).bind(mes).all<{ household_id: string }>();

  let hechos = 0;
  for (const { household_id: hogar } of results) {
    const { results: filas } = await env.DB.prepare(
      'SELECT apodos FROM aniversario_apodo WHERE household_id = ?1',
    ).bind(hogar).all<{ apodos: string }>();
    const apodos = filas.flatMap((f) => { try { return JSON.parse(f.apodos) as string[]; } catch { return []; } });
    const texto = await pedirMensaje(env, apodos);
    await env.DB.prepare(
      `INSERT INTO aniversario_mensaje (id, household_id, mes, texto, estado, propuesto_at)
       VALUES (?1, ?2, ?3, ?4, 'borrador', ?5) ON CONFLICT(household_id, mes) DO NOTHING`,
    ).bind(crypto.randomUUID(), hogar, mes, texto, Date.now()).run();
    await difundir(env, hogar, { kind: 'setting:upsert', clave: 'aniversario', by: 'sistema' });
    hechos++;
  }
  return hechos;
}

async function pedirMensaje(env: Env, apodos: string[]): Promise<string> {
  const pedido = [
    'Escribe UN mensaje de amor para el aniversario mensual de una pareja (lo celebran el 23 de cada mes).',
    `Corto: máximo ${MAX_MENSAJE} caracteres. Romántico, tierno, en español neutro de Panamá.`,
    apodos.length ? `Puedes usar alguno de estos apodos de cariño: ${apodos.join(', ')}.` : '',
    'No cuentes meses ni años juntos. Devuelve solo el mensaje, sin comillas ni explicaciones.',
  ].filter(Boolean).join('\n');
  for (const proveedor of proveedoresDe(env)) {
    try {
      const r = await proveedor.cliente.messages.create({
        model: proveedor.modelo,
        max_tokens: 400,
        messages: [{ role: 'user', content: pedido }],
      });
      if (r.stop_reason === 'refusal') continue;
      const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text).join('').trim().replace(/^["«“]|["»”]$/g, '');
      if (texto) return texto.slice(0, MAX_MENSAJE);
    } catch (e) {
      console.error('No se pudo escribir el borrador del aniversario con', proveedor.modelo, e);
    }
  }
  return '';
}
