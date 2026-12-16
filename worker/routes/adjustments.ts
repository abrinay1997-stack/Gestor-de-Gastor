/**
 * Ajuste manual del saldo de una cuenta.
 *
 * El saldo que se ve es derivado: saldo inicial + efecto de los movimientos.
 * Ajustarlo mueve el saldo INICIAL por la diferencia; los movimientos quedan
 * exactamente como estaban y los que vengan despues lo siguen modificando.
 *
 * La cuenta se hace con SQL, contra el saldo que la base tiene en ese
 * instante, y no con el numero que el navegador traia en pantalla. Si mientras
 * alguien abre la hoja de ajuste la otra persona carga un gasto, el saldo que
 * el navegador conocia ya es viejo: confiar en el dejaria la cuenta en un
 * valor que nadie pidio. Con esta forma, el saldo final es el pedido aunque
 * haya entrado un movimiento un segundo antes.
 */

import type { Sesion } from '../auth.ts';
import { aAdjustment, cuentaPorId, sumaDeMovimientos } from '../db.ts';
import type { Env } from '../env.ts';
import { efectoEnCuenta } from '../../shared/domain.ts';
import type { Transaction } from '../../shared/types.ts';
import {
  ahora, cuerpo, difundir, entero, error, json, nuevoId, texto,
} from '../http.ts';

const MAX_SALDO = 999_999_999_999;

/** Historial de ajustes de una cuenta. Se pide al abrir su detalle. */
export async function listar(req: Request, env: Env, sesion: Sesion): Promise<Response> {
  const accountId = new URL(req.url).searchParams.get('account');
  if (!accountId) return error('Falta la cuenta', 400);

  const { results } = await env.DB.prepare(
    `SELECT * FROM account_adjustment
      WHERE household_id = ?1 AND account_id = ?2
      ORDER BY COALESCE(date, created_at) DESC, created_at DESC LIMIT 100`,
  ).bind(sesion.householdId, accountId).all<Record<string, unknown>>();

  return json({ adjustments: results.map(aAdjustment) });
}

export async function crear(req: Request, env: Env, sesion: Sesion): Promise<Response> {
  const body = await cuerpo(req);

  const accountId = String(body.accountId ?? '');
  const antes = await cuentaPorId(env, sesion.householdId, accountId);
  if (!antes) return error('La cuenta no existe', 404);

  const objetivo = entero(body.balanceMinor, 'balanceMinor', {
    min: -MAX_SALDO, max: MAX_SALDO,
  });
  // El porqué es obligatorio: una corrección sin nota es un número que dentro
  // de tres meses nadie sabe explicar.
  const note = texto(body.note, 'note', { min: 1, max: 200 });

  const t = ahora();
  // El día en que el banco decía ese saldo. Por defecto, ahora. No puede ser
  // futuro. Sí puede ser antes de que la cuenta se creara en la app: los
  // movimientos viejos se cargan con su fecha real.
  const fecha = body.date === undefined || body.date === null
    ? t
    : entero(body.date, 'date', { min: 0, max: t + 86_400_000 });

  // Lo que pasó DESPUÉS de esa fecha: movimientos y correcciones posteriores.
  // El saldo de ese día es el de hoy menos todo eso.
  const { results: movs } = await env.DB.prepare(
    `SELECT type, amount_minor, account_id, dest_account_id, dest_amount_minor FROM tx
      WHERE household_id = ?1 AND (account_id = ?2 OR dest_account_id = ?2) AND date > ?3`,
  ).bind(sesion.householdId, accountId, fecha).all<Record<string, unknown>>();
  const { results: ajustes } = await env.DB.prepare(
    `SELECT delta_minor FROM account_adjustment
      WHERE household_id = ?1 AND account_id = ?2 AND COALESCE(date, created_at) > ?3`,
  ).bind(sesion.householdId, accountId, fecha).all<{ delta_minor: number }>();

  let posteriores = 0;
  for (const m of movs) {
    posteriores += efectoEnCuenta({
      type: Number(m.type), amountMinor: Number(m.amount_minor), accountId: String(m.account_id),
      destAccountId: m.dest_account_id === null ? null : String(m.dest_account_id),
      destAmountMinor: m.dest_amount_minor === null ? null : Number(m.dest_amount_minor),
    } as Transaction, accountId);
  }
  for (const x of ajustes) posteriores += x.delta_minor;

  const saldoEseDia = antes.balanceMinor - posteriores;

  // Sin cambio no se guarda nada: un historial lleno de ajustes de cero
  // esconderia los que si importan.
  if (objetivo === saldoEseDia) return json({ account: antes, adjustment: null });

  const id = nuevoId();

  // saldo de hoy = inicial + movimientos, y el inicial ya lleva adentro todas
  // las correcciones. Para que ese día dé `objetivo`, hoy tiene que dar
  // objetivo + posteriores. La resta va adentro del UPDATE, con la misma
  // expresión que calcula el saldo al leerlo: un movimiento que entre en el
  // medio no deja la cuenta en un número que nadie pidió.
  await env.DB.prepare(
    `UPDATE account
        SET initial_balance_minor = ?1 - (${sumaDeMovimientos('account.id')}),
            updated_at = ?2
      WHERE id = ?3 AND household_id = ?4`,
  ).bind(objetivo + posteriores, t, accountId, sesion.householdId).run();

  const account = await cuentaPorId(env, sesion.householdId, accountId);
  if (!account) return error('No se pudo ajustar el saldo', 500);

  await env.DB.prepare(
    `INSERT INTO account_adjustment (id, household_id, account_id, member_id,
                                     from_minor, to_minor, delta_minor, note, created_at, date)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`,
  ).bind(
    id, sesion.householdId, accountId, sesion.memberId,
    saldoEseDia, objetivo, account.balanceMinor - antes.balanceMinor,
    note, t, fecha,
  ).run();

  // La otra persona ve el saldo nuevo sin recargar.
  await difundir(env, sesion.householdId, {
    kind: 'account:upsert', account, by: sesion.memberId,
  });

  const adjustment = await env.DB.prepare('SELECT * FROM account_adjustment WHERE id = ?1')
    .bind(id).first<Record<string, unknown>>();

  // Y la conciliacion misma: el otro telefono la necesita para calcular
  // cuanto habia en fechas pasadas (patrimonio al empezar el mes).
  if (adjustment) {
    await difundir(env, sesion.householdId, {
      kind: 'adjustment:add', adjustment: aAdjustment(adjustment), by: sesion.memberId,
    });
  }

  return json({ account, adjustment: adjustment ? aAdjustment(adjustment) : null }, { status: 201 });
}
