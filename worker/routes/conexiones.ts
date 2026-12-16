/**
 * Ajustes → Conexiones de IA: que IA estan conectadas, que hicieron, y el
 * boton para desconectarlas. Ver worker/mcp/.
 */

import type { Sesion } from '../auth.ts';
import type { Env } from '../env.ts';
import { ahora, error, json } from '../http.ts';

export async function listar(_r: Request, env: Env, s: Sesion): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.cliente_nombre, c.permisos, c.created_at, c.last_used_at, c.member_id,
            m.display_name AS persona,
            (SELECT COUNT(*) FROM bitacora_ia b WHERE b.conexion_id = c.id AND b.escritura = 1 AND b.ok = 1) AS cambios
       FROM mcp_conexion c JOIN member m ON m.id = c.member_id
      WHERE c.household_id = ?1 AND c.revoked_at IS NULL
      ORDER BY c.created_at DESC`,
  ).bind(s.householdId).all<Record<string, unknown>>();

  return json({
    conexiones: results.map((r) => ({
      id: r.id,
      nombre: r.cliente_nombre,
      permisos: String(r.permisos).split(' '),
      persona: r.persona,
      memberId: r.member_id,
      creada: r.created_at,
      usadaUltimaVez: r.last_used_at,
      cambios: r.cambios,
    })),
  });
}

export async function bitacora(req: Request, env: Env, s: Sesion): Promise<Response> {
  const conexion = new URL(req.url).searchParams.get('conexion');
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.herramienta, b.escritura, b.argumentos, b.ok, b.detalle, b.created_at,
            c.cliente_nombre, m.display_name AS persona
       FROM bitacora_ia b
       LEFT JOIN mcp_conexion c ON c.id = b.conexion_id
       LEFT JOIN member m ON m.id = b.member_id
      WHERE b.household_id = ?1 AND (?2 IS NULL OR b.conexion_id = ?2)
      ORDER BY b.created_at DESC LIMIT 100`,
  ).bind(s.householdId, conexion).all<Record<string, unknown>>();

  return json({
    entradas: results.map((r) => ({
      id: r.id,
      herramienta: r.herramienta,
      escritura: r.escritura === 1,
      argumentos: r.argumentos,
      ok: r.ok === 1,
      detalle: r.detalle,
      fecha: r.created_at,
      ia: r.cliente_nombre,
      persona: r.persona,
    })),
  });
}

/** Desconectar: la IA pierde el acceso al instante, con todos sus tokens. */
export async function desconectar(_r: Request, env: Env, s: Sesion, id: string): Promise<Response> {
  const { meta } = await env.DB.prepare(
    'UPDATE mcp_conexion SET revoked_at = ?1 WHERE id = ?2 AND household_id = ?3 AND revoked_at IS NULL',
  ).bind(ahora(), id, s.householdId).run();
  if (!meta.changes) return error('Esa conexión no existe', 404);

  await env.DB.prepare('DELETE FROM mcp_token WHERE conexion_id = ?1').bind(id).run();
  return json({ ok: true });
}
