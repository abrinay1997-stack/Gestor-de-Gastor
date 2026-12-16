/**
 * El objetivo del mes: conciliar, elegir a qué apuntan, y el plan.
 *
 * El orden es la regla:
 *
 * 1. CONCILIAR. Ellos dicen «ya registramos todo y las cuentas cuadran con el
 *    banco». Queda constancia, con el saldo de cada cuenta en ese momento.
 * 2. OBJETIVO. Qué quieren lograr este mes: ahorrar, levantar capital, cumplir
 *    un presupuesto, pagar una deuda u otra cosa, con un monto si lo hay.
 * 3. PLAN. Recién con las dos cosas, el consejero propone traspasos entre
 *    jarras y misiones. Sin conciliación no hay plan: proponer sobre números
 *    que no están al día es adivinar.
 *
 * Nada de esto toca cuentas ni movimientos. Un traspaso entre jarras es un
 * cambio de plan, no de plata (ver jarTransfers.ts), y cada uno se aplica solo
 * si ellos tocan «Aplicar».
 */

import Anthropic from '@anthropic-ai/sdk';
import type { Sesion } from '../auth.ts';
import { snapshot } from '../db.ts';
import type { Env } from '../env.ts';
import { ahora, cuerpo, entero, error, json, nuevoId, texto, textoOpcional } from '../http.ts';
import { resumenDelHogar } from './resumen.ts';
import { offsetDe, proveedoresDe, sistemaPara } from './consejo.ts';

export const TIPOS_OBJETIVO = ['ahorrar', 'capital', 'presupuesto', 'deudas', 'otro'] as const;
const TIPOS_MISION = ['tope', 'jarra', 'accion'] as const;
const ESTADOS_MISION = ['activa', 'cumplida', 'descartada'] as const;

interface TraspasoPlan {
  desdeId: string; haciaId: string; montoMinor: number; motivo: string; aplicado: boolean;
}
interface PlanGuardado { resumen: string; traspasos: TraspasoPlan[] }

const mesValido = (v: unknown): string => {
  const m = String(v ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new Error('Mes inválido');
  return m;
};

async function estadoDelMes(env: Env, householdId: string, mes: string) {
  const conc = await env.DB.prepare(
    `SELECT c.id, c.member_id, c.saldos, c.created_at FROM conciliacion c
     WHERE c.household_id = ?1 AND c.mes = ?2 ORDER BY c.created_at DESC LIMIT 1`,
  ).bind(householdId, mes).first<{ id: string; member_id: string; saldos: string; created_at: number }>();

  // Lo que se registró después de conciliar: si hay, la conciliación sigue
  // valiendo pero conviene saberlo.
  const despues = conc ? (await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM tx WHERE household_id = ?1 AND created_at > ?2',
  ).bind(householdId, conc.created_at).first<{ n: number }>())?.n ?? 0 : 0;

  const obj = await env.DB.prepare(
    'SELECT * FROM objetivo_mes WHERE household_id = ?1 AND mes = ?2',
  ).bind(householdId, mes).first<Record<string, unknown>>();

  const { results: misiones } = await env.DB.prepare(
    `SELECT * FROM mision WHERE household_id = ?1 AND mes = ?2 AND estado != 'descartada'
     ORDER BY created_at ASC`,
  ).bind(householdId, mes).all<Record<string, unknown>>();

  let plan: PlanGuardado | null = null;
  if (obj?.plan) { try { plan = JSON.parse(String(obj.plan)) as PlanGuardado; } catch { plan = null; } }

  return {
    mes,
    conciliacion: conc ? {
      id: conc.id, memberId: conc.member_id, fecha: conc.created_at,
      movimientosDespues: despues,
    } : null,
    objetivo: obj ? {
      tipo: String(obj.tipo), detalle: (obj.detalle as string | null) ?? null,
      metaMinor: (obj.meta_minor as number | null) ?? null,
      memberId: String(obj.member_id), planEn: (obj.plan_at as number | null) ?? null,
    } : null,
    plan,
    misiones: misiones.map((m) => ({
      id: String(m.id), titulo: String(m.titulo), detalle: (m.detalle as string | null) ?? null,
      tipo: String(m.tipo), categoryId: (m.category_id as string | null) ?? null,
      jarId: (m.jar_id as string | null) ?? null, metaMinor: (m.meta_minor as number | null) ?? null,
      estado: String(m.estado),
    })),
  };
}

export async function traer(req: Request, env: Env, s: Sesion): Promise<Response> {
  let mes: string;
  try { mes = mesValido(new URL(req.url).searchParams.get('mes')); } catch { return error('Mes inválido', 400); }
  return json(await estadoDelMes(env, s.householdId, mes));
}

/** «Ya registramos todo y cuadra con el banco». */
export async function conciliar(req: Request, env: Env, s: Sesion): Promise<Response> {
  const body = await cuerpo(req);
  let mes: string;
  try { mes = mesValido(body.mes); } catch { return error('Mes inválido', 400); }
  const snap = await snapshot(env, s.householdId, s.memberId);
  if (!snap) return error('Hogar no encontrado', 404);
  const saldos = snap.accounts
    .filter((a) => !a.archived && a.trashedAt === null)
    .map((a) => ({ id: a.id, nombre: a.name, saldoMinor: a.balanceMinor }));
  await env.DB.prepare(
    `INSERT INTO conciliacion (id, household_id, mes, member_id, saldos, created_at)
     VALUES (?1,?2,?3,?4,?5,?6)`,
  ).bind(nuevoId(), s.householdId, mes, s.memberId, JSON.stringify(saldos), ahora()).run();
  return json(await estadoDelMes(env, s.householdId, mes));
}

/** El objetivo del mes. Cambiarlo borra el plan: era para el objetivo anterior. */
export async function guardarObjetivo(req: Request, env: Env, s: Sesion): Promise<Response> {
  const body = await cuerpo(req);
  let mes: string;
  try { mes = mesValido(body.mes); } catch { return error('Mes inválido', 400); }
  const tipo = String(body.tipo ?? '');
  if (!(TIPOS_OBJETIVO as readonly string[]).includes(tipo)) return error('Ese objetivo no existe', 400);
  const detalle = textoOpcional(body.detalle, 'detalle', 300);
  const metaMinor = body.metaMinor === null || body.metaMinor === undefined
    ? null : entero(body.metaMinor, 'metaMinor', { min: 1, max: 999_999_999_999 });
  const t = ahora();
  await env.DB.prepare(
    `INSERT INTO objetivo_mes (household_id, mes, tipo, detalle, meta_minor, member_id, plan, plan_at, created_at, updated_at)
     VALUES (?1,?2,?3,?4,?5,?6,NULL,NULL,?7,?7)
     ON CONFLICT(household_id, mes) DO UPDATE SET tipo = excluded.tipo, detalle = excluded.detalle,
       meta_minor = excluded.meta_minor, member_id = excluded.member_id, plan = NULL, plan_at = NULL,
       updated_at = excluded.updated_at`,
  ).bind(s.householdId, mes, tipo, detalle, metaMinor, s.memberId, t).run();
  return json(await estadoDelMes(env, s.householdId, mes));
}

const NOMBRE_OBJETIVO: Record<string, string> = {
  ahorrar: 'ahorrar', capital: 'levantar capital', presupuesto: 'cumplir un presupuesto',
  deudas: 'pagar deudas', otro: 'otro',
};

/** Lee el JSON del plan aunque venga con texto alrededor. */
function leerJson(crudo: string): Record<string, unknown> | null {
  const a = crudo.indexOf('{');
  const b = crudo.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(crudo.slice(a, b + 1)) as Record<string, unknown>; } catch { return null; }
}

/** El consejero arma el plan. Solo con conciliación y objetivo de este mes. */
export async function generar(req: Request, env: Env, s: Sesion): Promise<Response> {
  const body = await cuerpo(req);
  let mes: string;
  try { mes = mesValido(body.mes); } catch { return error('Mes inválido', 400); }
  const offsetMin = offsetDe(body.offset);

  const estado = await estadoDelMes(env, s.householdId, mes);
  if (!estado.conciliacion) {
    return error('Primero concilien: confirmen que registraron todo y que las cuentas cuadran con el banco.', 409);
  }
  if (!estado.objetivo) return error('Primero elijan el objetivo del mes.', 409);
  if (estado.objetivo.planEn && Date.now() - estado.objetivo.planEn < 2 * 60_000) {
    return error('El plan se acaba de armar. Espera un par de minutos para pedir otro.', 429);
  }

  const proveedores = proveedoresDe(env);
  if (proveedores.length === 0) return error('El consejero no está configurado.', 503);

  const snap = await snapshot(env, s.householdId, s.memberId);
  const resumen = await resumenDelHogar(env, s.householdId, s.memberId, offsetMin);
  if (!snap || !resumen) return error('Hogar no encontrado', 404);
  delete resumen.quienPregunta;

  const jarras = snap.jars;
  const categorias = snap.categories.filter((c) => c.trashedAt === null && !c.archived);
  const o = estado.objetivo;
  const pedido = [
    `Ya conciliaron ${mes}: registraron todo y las cuentas cuadran con el banco.`,
    `Su objetivo este mes es ${NOMBRE_OBJETIVO[o.tipo] ?? o.tipo}`
      + `${o.metaMinor ? ` (meta: ${o.metaMinor} centavos)` : ''}${o.detalle ? `. En sus palabras: «${o.detalle}»` : ''}.`,
    'Arma un plan para cumplirlo SOLO con las jarras: traspasos entre jarras (no tocan cuentas ni movimientos) y misiones para el mes.',
    'Reglas de los traspasos: entre jarras de la MISMA economía; nunca más de lo que la jarra de origen tiene hoy; '
      + 'no vacíes una jarra de necesidades que todavía tiene pagos del mes; máximo 4, y si no conviene mover nada, ninguno.',
    'Misiones: entre 2 y 4, concretas y medibles. tipo "tope" = no pasar de meta_minor en una categoría de gasto este mes; '
      + '"jarra" = llevar una jarra a meta_minor; "accion" = algo que se hace una vez.',
    'Responde SOLO con JSON, sin nada antes ni después:',
    '{"resumen":"una o dos frases cortas","traspasos":[{"desde":"nombre de jarra","hacia":"nombre de jarra",'
      + '"monto_minor":0,"motivo":"una frase"}],"misiones":[{"titulo":"máx 6 palabras con un emoji",'
      + '"detalle":"una frase","tipo":"tope|jarra|accion","categoria":"nombre o vacío","jarra":"nombre o vacío","meta_minor":0}]}',
  ].join('\n');

  let datos: Record<string, unknown> | null = null;
  for (const p of proveedores) {
    try {
      const r = await p.cliente.messages.create({
        model: p.modelo,
        max_tokens: 4000,
        ...p.extras('medium'),
        system: sistemaPara(resumen, p.esMeta),
        messages: [{ role: 'user', content: pedido }],
      });
      const crudo = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('');
      datos = leerJson(crudo);
      if (datos) break;
    } catch (e) {
      console.error('No se pudo armar el plan con', p.modelo, e);
    }
  }
  if (!datos) return error('El consejero no pudo armar el plan esta vez. Prueba de nuevo.', 502);

  const porNombre = <T extends { name: string }>(lista: T[], n: unknown) =>
    lista.find((x) => x.name.trim().toLowerCase() === String(n ?? '').trim().toLowerCase());
  const montoOk = (v: unknown) => Number.isInteger(v) && Number(v) > 0 && Number(v) < 1e12;

  // Lo que proponga se valida acá: jarras que existan, de la misma economía y
  // sin pasar lo que la de origen tiene. Lo que no cumple se descarta.
  const usado = new Map<string, number>();
  const traspasos: TraspasoPlan[] = [];
  for (const x of (Array.isArray(datos.traspasos) ? datos.traspasos : []).slice(0, 4)) {
    const t = x as Record<string, unknown>;
    const desde = porNombre(jarras, t.desde);
    const hacia = porNombre(jarras, t.hacia);
    if (!desde || !hacia || desde.id === hacia.id || desde.entityId !== hacia.entityId) continue;
    if (!montoOk(t.monto_minor)) continue;
    const monto = Number(t.monto_minor);
    const yaSale = usado.get(desde.id) ?? 0;
    if (monto > desde.balanceMinor - yaSale) continue;
    usado.set(desde.id, yaSale + monto);
    traspasos.push({
      desdeId: desde.id, haciaId: hacia.id, montoMinor: monto,
      motivo: String(t.motivo ?? '').trim().slice(0, 200), aplicado: false,
    });
  }

  const misiones = (Array.isArray(datos.misiones) ? datos.misiones : []).slice(0, 4).flatMap((x) => {
    const m = x as Record<string, unknown>;
    const tipo = String(m.tipo ?? '');
    const titulo = String(m.titulo ?? '').trim().slice(0, 80);
    if (!titulo || !(TIPOS_MISION as readonly string[]).includes(tipo)) return [];
    const cat = tipo === 'tope' ? porNombre(categorias, m.categoria) : undefined;
    const jar = tipo === 'jarra' ? porNombre(jarras, m.jarra) : undefined;
    const meta = montoOk(m.meta_minor) ? Number(m.meta_minor) : null;
    // Una misión medible sin lo que mide no se puede seguir: pasa a ser una acción.
    const tipoFinal = (tipo === 'tope' && (!cat || !meta)) || (tipo === 'jarra' && (!jar || !meta)) ? 'accion' : tipo;
    return [{
      titulo, detalle: String(m.detalle ?? '').trim().slice(0, 300) || null, tipo: tipoFinal,
      categoryId: tipoFinal === 'tope' ? cat!.id : null, jarId: tipoFinal === 'jarra' ? jar!.id : null,
      metaMinor: tipoFinal === 'accion' ? null : meta,
    }];
  });

  const t = ahora();
  const plan: PlanGuardado = { resumen: String(datos.resumen ?? '').trim().slice(0, 400), traspasos };
  // Un plan nuevo reemplaza las misiones activas del anterior. Las cumplidas quedan.
  await env.DB.batch([
    env.DB.prepare('UPDATE objetivo_mes SET plan = ?1, plan_at = ?2, updated_at = ?2 WHERE household_id = ?3 AND mes = ?4')
      .bind(JSON.stringify(plan), t, s.householdId, mes),
    env.DB.prepare(`DELETE FROM mision WHERE household_id = ?1 AND mes = ?2 AND estado = 'activa'`)
      .bind(s.householdId, mes),
    ...misiones.map((m) => env.DB.prepare(
      `INSERT INTO mision (id, household_id, mes, titulo, detalle, tipo, category_id, jar_id, meta_minor, estado, created_at, updated_at)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'activa',?10,?10)`,
    ).bind(nuevoId(), s.householdId, mes, m.titulo, m.detalle, m.tipo, m.categoryId, m.jarId, m.metaMinor, t)),
  ]);
  return json(await estadoDelMes(env, s.householdId, mes));
}

/** Marca un traspaso del plan como aplicado (el traspaso en sí lo hace la app). */
export async function marcarTraspaso(req: Request, env: Env, s: Sesion): Promise<Response> {
  const body = await cuerpo(req);
  let mes: string;
  try { mes = mesValido(body.mes); } catch { return error('Mes inválido', 400); }
  const i = entero(body.indice, 'indice', { min: 0, max: 10 });
  const fila = await env.DB.prepare('SELECT plan FROM objetivo_mes WHERE household_id = ?1 AND mes = ?2')
    .bind(s.householdId, mes).first<{ plan: string | null }>();
  if (!fila?.plan) return error('No hay plan este mes', 404);
  const plan = JSON.parse(fila.plan) as PlanGuardado;
  if (!plan.traspasos[i]) return error('Ese traspaso no está en el plan', 404);
  plan.traspasos[i].aplicado = true;
  await env.DB.prepare('UPDATE objetivo_mes SET plan = ?1, updated_at = ?2 WHERE household_id = ?3 AND mes = ?4')
    .bind(JSON.stringify(plan), ahora(), s.householdId, mes).run();
  return json(await estadoDelMes(env, s.householdId, mes));
}

/** Cumplida, descartada o de nuevo activa. */
export async function estadoMision(req: Request, env: Env, s: Sesion, id: string): Promise<Response> {
  const body = await cuerpo(req);
  const estado = texto(body.estado, 'estado', { max: 20, min: 1 });
  if (!(ESTADOS_MISION as readonly string[]).includes(estado)) return error('Estado inválido', 400);
  const fila = await env.DB.prepare('SELECT mes FROM mision WHERE id = ?1 AND household_id = ?2')
    .bind(id, s.householdId).first<{ mes: string }>();
  if (!fila) return error('Esa misión no existe', 404);
  await env.DB.prepare('UPDATE mision SET estado = ?1, updated_at = ?2 WHERE id = ?3')
    .bind(estado, ahora(), id).run();
  return json(await estadoDelMes(env, s.householdId, fila.mes));
}
