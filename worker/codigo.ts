/**
 * Reservar codigos de movimiento que no esten usados.
 *
 * El alfabeto, generar y normalizar viven en shared/codigo.ts, que es dominio
 * puro. Aca queda lo unico que necesita la base: comprobar que el codigo este
 * libre antes de escribirlo.
 */

import { generarCodigo } from '../shared/codigo.ts';
import type { Env } from './env.ts';

/**
 * `cuantos` codigos que hoy no esta usando nadie.
 *
 * Con 24.300.000 combinaciones y unos cientos de movimientos, chocar es
 * rarisimo; aun asi se comprueba, porque el indice unico de la migracion 0014
 * haria fallar el alta entera, y perder un movimiento por un codigo repetido
 * vale infinitamente menos que una consulta.
 *
 * Los candidatos se miran todos juntos y en UNA sola variable: van como un
 * arreglo JSON y SQLite lo abre con json_each. Antes iba un `?` por candidato,
 * y D1 no acepta más de 100 variables por consulta: con 108 movimientos sin
 * código la consulta fallaba entera y el relleno no avanzaba nunca.
 */
export async function nuevosCodigos(env: Env, cuantos: number): Promise<string[]> {
  if (cuantos <= 0) return [];

  const listos: string[] = [];

  for (let vuelta = 0; vuelta < 5 && listos.length < cuantos; vuelta++) {
    const faltan = cuantos - listos.length;
    const candidatos = new Set<string>();
    while (candidatos.size < faltan) candidatos.add(generarCodigo());

    const lista = [...candidatos];
    const { results } = await env.DB
      .prepare('SELECT code FROM tx WHERE code IN (SELECT value FROM json_each(?1))')
      .bind(JSON.stringify(lista))
      .all<{ code: string }>();

    const tomados = new Set(results.map((r) => r.code));
    for (const c of lista) if (!tomados.has(c)) listos.push(c);
  }

  // Cinco vueltas sin encontrar un hueco no es mala suerte: es que algo anda
  // mal. Mejor que el alta falle diciendolo que guardar un movimiento mudo.
  if (listos.length < cuantos) {
    throw new Error('No se pudo generar un código único para el movimiento');
  }

  return listos;
}

/** El caso de siempre: un movimiento, un codigo. */
export async function nuevoCodigo(env: Env): Promise<string> {
  const [c] = await nuevosCodigos(env, 1);
  return c;
}

/**
 * Ponerle código a los movimientos que no lo tienen.
 *
 * La migración 0014 los rellenó a todos, pero entre el 22 de septiembre y el
 * 25 de octubre de 2026 hubo altas que se guardaron sin código. Sin código no
 * se los puede nombrar ni buscar, así que se completan acá. Solo se escriben
 * filas con `code IS NULL`: un código que ya existe no se toca jamás.
 *
 * Corre al pedir el snapshot y en el disparador diario. Cuando no falta
 * ninguno es una consulta sobre el índice y nada más.
 */
export async function rellenarCodigos(env: Env, householdId?: string): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM tx
      WHERE (code IS NULL OR code = '') ${householdId ? 'AND household_id = ?1' : ''}
      ORDER BY created_at, id LIMIT 300`,
  ).bind(...(householdId ? [householdId] : [])).all<{ id: string }>();
  if (results.length === 0) return 0;

  const codigos = await nuevosCodigos(env, results.length);
  // Por tandas, para que un lote grande no choque con los límites de D1.
  let rellenados = 0;
  for (let i = 0; i < results.length; i += TANDA) {
    const tanda = results.slice(i, i + TANDA);
    const res = await env.DB.batch(tanda.map((r, j) => env.DB
      .prepare("UPDATE tx SET code = ?1 WHERE id = ?2 AND (code IS NULL OR code = '')")
      .bind(codigos[i + j], r.id)));
    rellenados += res.reduce((s, r) => s + (r.meta?.changes ?? 0), 0);
  }
  return rellenados;
}

const TANDA = 50;

/** Cuántos movimientos siguen sin código. Debería ser siempre cero. */
export async function contarSinCodigo(env: Env, householdId?: string): Promise<number> {
  const fila = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM tx WHERE (code IS NULL OR code = '') ${householdId ? 'AND household_id = ?1' : ''}`,
  ).bind(...(householdId ? [householdId] : [])).first<{ n: number }>();
  return fila?.n ?? 0;
}

/**
 * Relleno con su informe: dice cuántos completó y cuántos siguen faltando, y
 * si algo falla deja el error entero en el registro en vez de tragárselo.
 */
export async function rellenarCodigosConInforme(env: Env, householdId?: string): Promise<void> {
  try {
    const rellenados = await rellenarCodigos(env, householdId);
    if (rellenados > 0) console.log(`Códigos: se rellenaron ${rellenados} movimiento(s)`);
  } catch (e) {
    console.error('Falló el relleno de códigos:', e instanceof Error ? `${e.message}\n${e.stack}` : e);
  }
  try {
    const faltan = await contarSinCodigo(env, householdId);
    if (faltan > 0) console.error(`Códigos: siguen ${faltan} movimiento(s) sin código`);
  } catch (e) {
    console.error('No se pudo contar los movimientos sin código:', e);
  }
}
