/**
 * GET /api/resumen — la app contada en un solo JSON.
 *
 * Existe para que una inteligencia artificial pueda auditar estas cuentas sin
 * leer el codigo. Sin esto, preguntarle "¿PanaClaw da o no da?" obliga a que
 * lea las migraciones para entender el esquema, el dominio para entender como
 * se calcula un saldo, y despues 44 movimientos crudos para sumarlos: miles de
 * tokens para una respuesta de una linea, y con riesgo de que sume mal.
 *
 * Aca vienen los numeros YA calculados con las mismas funciones que usa la
 * pantalla —asi no hay dos verdades— mas las reglas que hay que conocer para
 * interpretarlos. Los movimientos NO vienen: para eso esta /api/snapshot.
 *
 * Es de lectura y respeta la sesion, como todo lo demas: nadie ve los numeros
 * de este hogar sin estar adentro.
 */

import { snapshot } from '../db.ts';
import type { Env } from '../env.ts';
import type { Sesion } from '../auth.ts';
import { error, json } from '../http.ts';
import {
  balancePorMes, calcularPatrimonio, cambioPatrimonio, claveMes, entidadDe, entidadPorDefecto,
  estadoPresupuestos, flujoDeJarras, gastadoEnEvento, indexarCategorias, jarrasDe, porCategoria,
  rangoMes, resumir, sinAsignar,
} from '../../shared/domain.ts';
import {
  balanceGeneral, indicadoresDelMes, moverClaveMes, primerMes, resultadosPorEconomia,
} from '../../shared/contable.ts';
import { calcularAvisos } from '../../shared/avisos.ts';
import { reglaDe, siguienteFecha } from '../../shared/recurrencia.ts';
import { TxType, type Recurring } from '../../shared/types.ts';

/** Los meses hacia atras que se resumen por defecto. */
const MESES = 12;

/** Que significa cada tabla, para no tener que leer las migraciones. */
const TABLAS: Record<string, string> = {
  household: 'El hogar. Uno solo. Guarda la moneda.',
  member: 'Las personas. Solo dos, sin registro publico.',
  entity: 'Las economias: la casa y cada negocio. kind es personal|negocio.',
  account: 'Las cuentas. balance_minor NO se guarda: se calcula sumando movimientos y ajustes sobre initial_balance_minor.',
  category: 'Las categorias. entity_id dice de que economia son, y el movimiento lo hereda.',
  tx: 'Los movimientos. type: 1 ajuste de saldo, 2 ingreso, 3 gasto, 4 transferencia entre cuentas propias. entity_id en NULL significa "la de mi categoria". bank_confirmed_at con fecha = alguien confirmo que ya esta en el banco.',
  jar: 'Las jarras. fill_kind: porcentaje|fijo|resto. entity_id es duro: una jarra es de una sola economia.',
  jar_imputacion: 'Lo que cada movimiento le hizo a cada jarra, calculado UNA vez al guardar y congelado. Cambiar un porcentaje no reescribe el pasado.',
  jar_transfer: 'Mover plata entre jarras sin tocar ninguna cuenta.',
  jar_aporte: 'Plata puesta a mano en una jarra, sin que venga de repartir un ingreso. Tambien suma al saldo de la jarra.',
  budget: 'Dos cosas distintas en la misma tabla: con name en NULL es un tope mensual (category_id en NULL = tope global del mes); con name es un presupuesto de evento, que solo mide lo que se le carga y no aparta plata.',
  recurring: 'Pagos habituales. frequency: semanal|quincenal|mensual|trimestral|semestral|anual. En trimestral y semestral month_of_year es el ANCLA del ciclo, no el unico mes: con 3 (marzo) una trimestral cae en marzo, junio, septiembre y diciembre. El dia que toca, la app registra el movimiento SOLA y ya lo resta (o suma). esperando_desde con fecha = alguien lo desmarco porque no se hizo: quedo pendiente y todavia hay que pagarlo (o cobrarlo).',
  account_adjustment: 'Correcciones manuales de saldo, con su rastro. No inventan ni borran movimientos.',
  'category/account/entity.trashed_at': 'Si tiene fecha, esta en la papelera y no cuenta para nada de aca. Se restaura de un toque. Lo que no tiene historia se borra solo a los 30 dias; lo que si la tiene no se borra nunca. archived es lo que quedo de antes de unificar archivo y papelera: sigue contando su historia y solo deja de ofrecerse al cargar.',
};

const INVARIANTES = [
  'Todos los montos son enteros en centavos: 55924 es $559.24. Nunca hay decimales ni float.',
  'sumaDeCuentasActivas = sumaDeJarras + sinAsignar. Siempre, y por eso borrar un movimiento devuelve el saldo exacto.',
  'El reparto de un ingreso suma EXACTAMENTE el monto del ingreso, al centavo (metodo del mayor resto, o la jarra de resto absorbiendo el redondeo).',
  'Los porcentajes de las jarras suman 100% dentro de cada economia, no entre todas.',
  'Un cobro de un negocio se reparte solo entre las jarras de ese negocio. Un ingreso sin economia cae en las de la primera, que es la casa.',
  'Las transferencias entre cuentas propias y los ajustes de saldo no son ni ingreso ni gasto: no entran en ningun resultado.',
  'El saldo de una jarra es repartos de ingresos + aportes a mano + traspasos recibidos - lo que se gasto de ella. En negativo significa que salio mas de lo que entro, no que este mal calculado.',
  'Lo que esta en la papelera no aparece en ningun numero de aca. Lo archivado si: sigue sumando su historia, solo que no se ofrece al cargar.',
  'Cada cuenta guarda su moneda, pero el patrimonio las suma sin convertir: hoy solo es correcto si todas las cuentas estan en la moneda del hogar.',
];

/**
 * El resumen como objeto, para reusarlo sin pasar por HTTP.
 *
 * Lo usa la ruta de abajo y tambien el consejero (consejo.ts), que necesita
 * exactamente estos numeros como contexto. Que salga de un solo lugar es lo
 * que evita que la pantalla y la IA cuenten cosas distintas.
 */
export async function resumenDelHogar(
  env: Env, householdId: string, memberId: string,
  /**
   * Minutos que el reloj del teléfono está detrás de UTC (getTimezoneOffset):
   * 300 en Panamá. El Worker corre en UTC, y sin esto la última noche de cada
   * mes, desde las 7 de la tarde, «este mes» ya era el siguiente.
   */
  offsetMin = 0,
): Promise<Record<string, unknown> | null> {
  const snap = await snapshot(env, householdId, memberId);
  if (!snap) return null;

  const { jars, transactions, budgets, recurring } = snap;
  const ahora = Date.now();
  // «Hoy» como lo ve el teléfono. Los movimientos se guardan al mediodía de su
  // día, así que agruparlos por mes no necesita corrección; «ahora» sí.
  const ahoraLocal = ahora - offsetMin * 60_000;
  const mes = claveMes(ahoraLocal);

  // Lo que esta en la papelera no existe para la pantalla, asi que tampoco
  // puede existir aca: si el consejero suma una cuenta tirada, su patrimonio
  // no es el que la persona ve, y esa es la peor forma de equivocarse.
  const accounts = snap.accounts.filter((a) => a.trashedAt === null);
  const categories = snap.categories.filter((c) => c.trashedAt === null);
  const entities = snap.entities.filter((e) => e.trashedAt === null);
  const adjustments = snap.adjustments ?? [];

  const activas = accounts.filter((c) => !c.archived);
  // El indice se arma con TODAS, tiradas incluidas: un movimiento viejo de una
  // categoria tirada sigue heredando su economia, y sin esto caeria en
  // «sin clasificar» y desordenaria los totales por economia.
  const indice = indexarCategorias(snap.categories);
  const porDefecto = entidadPorDefecto(entities);

  const saldosJarras = new Map(jars.map((j) => [j.id, j.balanceMinor]));
  const libre = sinAsignar(activas, saldosJarras);
  const flujoVida = flujoDeJarras(jars, snap.imputaciones, snap.jarTransfers, snap.jarAportes);

  // Los ultimos N meses, del mas viejo al mas nuevo.
  const meses = Array.from({ length: MESES }, (_, i) => moverClaveMes(mes, -(MESES - 1 - i)));
  const desde = primerMes(accounts);

  const nombreEntidad = (id: string | null) =>
    entities.find((e) => e.id === id)?.name ?? null;
  const fecha = (epoch: number) => new Date(epoch - offsetMin * 60_000).toISOString().slice(0, 10);

  const usosPorCategoria = new Map<string, { cantidad: number; totalMinor: number }>();
  for (const t of transactions) {
    if (!t.categoryId) continue;
    const a = usosPorCategoria.get(t.categoryId) ?? { cantidad: 0, totalMinor: 0 };
    a.cantidad += 1;
    a.totalMinor += t.amountMinor;
    usosPorCategoria.set(t.categoryId, a);
  }

  const [iniMes, finMes] = rangoMes(mes);
  const delMes = transactions.filter((t) => t.date >= iniMes && t.date <= finMes);

  const { results: notas } = await env.DB.prepare(
    'SELECT id, tipo, texto, created_by, created_at FROM nota_consejero WHERE household_id = ?1 ORDER BY created_at',
  ).bind(householdId).all<{ id: string; tipo: string; texto: string; created_by: string | null; created_at: number }>();

  const yo = snap.members.find((m) => m.id === memberId);

  // El objetivo del mes y sus misiones (ver routes/plan.ts), para que el
  // consejero los tenga presentes en cada respuesta.
  const objetivo = await env.DB.prepare(
    'SELECT tipo, detalle, meta_minor FROM objetivo_mes WHERE household_id = ?1 AND mes = ?2',
  ).bind(householdId, mes).first<{ tipo: string; detalle: string | null; meta_minor: number | null }>();
  const conciliado = await env.DB.prepare(
    'SELECT MAX(created_at) AS f FROM conciliacion WHERE household_id = ?1 AND mes = ?2',
  ).bind(householdId, mes).first<{ f: number | null }>();
  const { results: misiones } = await env.DB.prepare(
    `SELECT titulo, tipo, meta_minor, estado FROM mision
     WHERE household_id = ?1 AND mes = ?2 AND estado != 'descartada'`,
  ).bind(householdId, mes).all<{ titulo: string; tipo: string; meta_minor: number | null; estado: string }>();

  return {
    objetivoDelMes: objetivo ? {
      tipo: objetivo.tipo, enSusPalabras: objetivo.detalle, metaMinor: objetivo.meta_minor,
      conciliadoEl: conciliado?.f ? fecha(conciliado.f) : null,
      misiones: misiones.map((m) => ({ titulo: m.titulo, tipo: m.tipo, metaMinor: m.meta_minor, estado: m.estado })),
    } : { conciliadoEl: conciliado?.f ? fecha(conciliado.f) : null, nota: 'Todavía no eligieron objetivo este mes.' },
    // Sin la hora: este JSON va al final del system marcado para cache, y un
    // milisegundo distinto en cada pedido hacia que nunca se leyera de cache.
    hoy: fecha(ahora),
    mesEnCurso: mes,
    moneda: snap.household.currency,
    quienPregunta: yo ? { id: yo.id, nombre: yo.displayName } : null,
    personas: snap.members.map((m) => ({ id: m.id, nombre: m.displayName })),

    comoLeerlo: {
      queEsEsto: 'Los numeros de este hogar ya calculados, para responder preguntas sin leer el codigo ni sumar movimientos a mano. Para el detalle movimiento por movimiento esta la herramienta buscar_movimientos.',
      periodos: 'Todo lo que termina en DesdeSiempre es la suma de toda la historia (desde que existen las cuentas). Lo del mes en curso esta en esteMes. No los mezcles: si preguntan por este mes, usa esteMes.',
      invariantes: INVARIANTES,
      tablas: TABLAS,
    },

    // --- lo que pidieron recordar ---
    memoria: notas.map((n) => ({
      id: n.id, tipo: n.tipo, texto: n.texto, fecha: fecha(n.created_at),
      quien: snap.members.find((m) => m.id === n.created_by)?.displayName ?? null,
    })),

    // --- lo que hay que mirar ---
    avisos: calcularAvisos({
      transactions, accounts: activas, adjustments, jars, recurring,
      categorias: snap.categories, entidades: entities, moneda: snap.household.currency,
      descartados: new Set(snap.avisosDescartados ?? []), ahora: ahoraLocal,
    }).map((a) => ({ nivel: a.nivel, texto: a.texto, codigos: a.codigos })),

    // --- el mes en curso ---
    esteMes: {
      mes,
      ...(() => {
        const r = resumir(delMes);
        return { ingresoMinor: r.ingresoMinor, gastoMinor: r.gastoMinor, ingresosMenosGastosMinor: r.flujoMinor };
      })(),
      crecimiento: cambioPatrimonio(activas, transactions, adjustments, iniMes, finMes, ahora),
      indicadores: indicadoresDelMes(transactions, transactions, activas, adjustments, mes, ahora),
      resultadoPorEconomia: resultadosPorEconomia(transactions, snap.categories, mes, 6, desde)
        .map((r) => ({ ...r, economia: nombreEntidad(r.entityId) ?? 'sin economía' })),
      gastoPorCategoria: porCategoria(delMes, categories, 'gasto').map((x) => ({
        categoria: x.category?.name ?? 'Sin categoría',
        economia: nombreEntidad(x.category?.entityId ?? null),
        totalMinor: x.totalMinor, cantidad: x.cantidad,
      })),
    },

    // --- cuanto crecio la plata, mes a mes: patrimonio al empezar y al terminar ---
    crecimientoPorMes: meses.slice(-6).filter((m) => !desde || m >= desde).map((m) => {
      const [i, f] = rangoMes(m);
      const c = cambioPatrimonio(activas, transactions, adjustments, i, f, ahora);
      return {
        mes: m, empezaronConMinor: c.inicioMinor, terminaronConMinor: c.finMinor,
        crecioMinor: c.cambioMinor, ingresosMenosGastosMinor: c.flujoMinor,
        diferenciasConElBancoMinor: c.conciliacionMinor,
      };
    }),

    // --- de quien es la plata (TODA la historia) ---
    economiasDesdeSiempre: entities.map((e) => {
      const suyas = transactions.filter((t) => entidadDe(t, indice) === e.id);
      const r = resumir(suyas);
      return {
        id: e.id,
        nombre: e.name,
        tipo: e.kind,
        archivada: e.archived,
        movimientos: r.cantidad,
        ingresoMinor: r.ingresoMinor,
        gastoMinor: r.gastoMinor,
        resultadoMinor: r.flujoMinor,
        jarras: jarrasDe(jars, e.id).length,
      };
    }),
    // Lo que todavia no tiene economia, para que nada desaparezca del total.
    sinClasificarDesdeSiempre: (() => {
      const sueltos = transactions.filter((t) => entidadDe(t, indice) === null);
      const r = resumir(sueltos);
      return { movimientos: r.cantidad, ingresoMinor: r.ingresoMinor, gastoMinor: r.gastoMinor, resultadoMinor: r.flujoMinor };
    })(),

    // --- donde esta la plata, hoy ---
    patrimonioMinor: calcularPatrimonio(activas),
    loQueTienenYLoQueDeben: (() => {
      const b = balanceGeneral(activas, transactions, adjustments, ahora);
      return {
        efectivoYBancosMinor: b.disponibleMinor, ahorrosMinor: b.ahorroMinor,
        lesDebenMinor: b.lesDebenMinor, debenMinor: b.debenMinor, patrimonioMinor: b.patrimonioMinor,
        lesDeben: b.lesDeben.map((x) => ({ cuenta: x.account.name, minor: x.saldoMinor })),
        deben: b.deben.map((x) => ({ cuenta: x.account.name, minor: x.saldoMinor })),
      };
    })(),
    cuentas: activas.map((c) => ({
      id: c.id, nombre: c.name, tipo: c.category,
      duenio: snap.members.find((m) => m.id === c.owner)?.displayName ?? c.owner,
      saldoMinor: c.balanceMinor, economia: nombreEntidad(c.entityId),
    })),

    // --- para que esta guardada ---
    enJarrasMinor: jars.reduce((s, j) => s + j.balanceMinor, 0),
    sinAsignarMinor: libre,
    jarras: jars.map((j) => {
      const v = flujoVida.get(j.id) ?? { entroMinor: 0, salioMinor: 0 };
      return {
        id: j.id,
        nombre: j.name,
        economia: nombreEntidad(j.entityId),
        regla: j.fillKind === 'resto' ? 'lo que sobre'
          : j.fillKind === 'fijo' ? `${j.fillMinor ?? 0} centavos de cada ingreso`
            : `${j.percentageBp / 100}% de cada ingreso`,
        acumulaDePorVida: j.acumula,
        saldoMinor: j.balanceMinor,
        recibioEnLaVidaMinor: v.entroMinor,
        gastoEnLaVidaMinor: v.salioMinor,
        enRojo: j.balanceMinor < 0,
      };
    }),

    // --- en que se va (TODA la historia) ---
    // Solo las que se usaron alguna vez.
    categoriasDesdeSiempre: categories
      .filter((c) => !c.archived && usosPorCategoria.has(c.id))
      .map((c) => ({
        id: c.id, nombre: c.name, tipo: c.type,
        economia: nombreEntidad(c.entityId),
        usos: usosPorCategoria.get(c.id)?.cantidad ?? 0,
        totalMinor: usosPorCategoria.get(c.id)?.totalMinor ?? 0,
      })),
    categoriasSinUsar: categories.filter(
      (c) => !c.archived && !usosPorCategoria.has(c.id),
    ).length,

    // --- como viene la mano, mes por mes ---
    porMes: balancePorMes(transactions, meses)
      .filter((m) => m.resumen.cantidad > 0)
      .map((m) => ({
        mes: m.periodo,
        ingresoMinor: m.resumen.ingresoMinor,
        gastoMinor: m.resumen.gastoMinor,
        ingresosMenosGastosMinor: m.resumen.flujoMinor,
        movimientos: m.resumen.cantidad,
      })),
    desdeSiempre: resumir(transactions),

    // --- topes y eventos ---
    presupuestosDelMes: estadoPresupuestos(budgets, transactions, mes, categories)
      .map((e) => ({
        categoria: e.budget.name ?? categories.find((c) => c.id === e.budget.categoryId)?.name ?? 'Todo el mes',
        duracion: e.budget.duracion,
        topeMinor: e.budget.amountMinor,
        gastadoMinor: e.gastadoMinor,
        excedido: e.gastadoMinor > e.budget.amountMinor,
      })),
    // Los eventos con nombre: «Viaje a Cancún». Solo miden, no apartan plata.
    presupuestosDeEvento: budgets.filter((b) => b.duracion === 'evento').map((b) => {
      const gastado = gastadoEnEvento(b, transactions);
      return {
        nombre: b.name,
        economia: nombreEntidad(b.entityId),
        topeMinor: b.amountMinor,
        gastadoMinor: gastado,
        restanteMinor: b.amountMinor - gastado,
        cerrado: b.closedAt !== null,
        gastosCargados: transactions.filter((t) => t.budgetId === b.id).length,
      };
    }),

    /**
     * Lo que va a pasar solo en los proximos 30 dias, cobro por cobro.
     *
     * Antes contaba cada pago habitual UNA vez: el sueldo quincenal cae dos
     * veces en 30 dias y solo se sumaba una. Y no contaba los pendientes (los
     * que se desmarcaron), que tambien hay que pagar o cobrar.
     */
    loQueViene: proximos30Dias(recurring, ahora, fecha),

    pagosHabituales: recurring.filter((r) => r.active).map((r) => ({
      nombre: r.name,
      tipo: r.type === TxType.INGRESO ? 'ingreso' : r.type === TxType.GASTO ? 'gasto' : 'otro',
      montoMinor: r.amountMinor,
      frecuencia: r.frequency,
      economia: nombreEntidad(
        r.entityId ?? (r.categoryId ? indice.get(r.categoryId)?.entityId ?? null : null) ?? porDefecto,
      ),
      repartEnJarras: r.distributeToJars,
      proximo: fecha(r.nextRun),
      pendienteDesde: r.esperandoDesde !== null ? fecha(r.esperandoDesde) : null,
    })),
  };
}

/** Cada cobro de los proximos 30 dias, mas los pendientes. */
export function proximos30Dias(
  recurring: Recurring[], ahora: number, fecha: (e: number) => string,
) {
  const limite = ahora + 30 * 86_400_000;
  const detalle: { nombre: string; tipo: string; montoMinor: number; fecha: string; pendiente: boolean }[] = [];
  for (const r of recurring) {
    if (!r.active || (r.type !== TxType.INGRESO && r.type !== TxType.GASTO)) continue;
    const tipo = r.type === TxType.INGRESO ? 'ingreso' : 'gasto';
    if (r.esperandoDesde !== null) {
      detalle.push({ nombre: r.name, tipo, montoMinor: r.amountMinor, fecha: fecha(r.esperandoDesde), pendiente: true });
    }
    const regla = reglaDe(r);
    let f = r.nextRun;
    for (let i = 0; i < 60 && f <= limite; i++) {
      detalle.push({ nombre: r.name, tipo, montoMinor: r.amountMinor, fecha: fecha(f), pendiente: false });
      const sig = siguienteFecha(regla, f);
      if (sig <= f) break;
      f = sig;
    }
  }
  detalle.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const entra = detalle.filter((x) => x.tipo === 'ingreso').reduce((a, x) => a + x.montoMinor, 0);
  const sale = detalle.filter((x) => x.tipo === 'gasto').reduce((a, x) => a + x.montoMinor, 0);
  return { entraMinor: entra, saleMinor: sale, netoMinor: entra - sale, detalle };
}

export async function traer(req: Request, env: Env, sesion: Sesion): Promise<Response> {
  const offset = Number(new URL(req.url).searchParams.get('offset') ?? 0) || 0;
  const resumen = await resumenDelHogar(env, sesion.householdId, sesion.memberId, offset);
  if (!resumen) return error('No se encontro el hogar', 404);
  return json(resumen);
}
