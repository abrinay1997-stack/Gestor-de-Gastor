/**
 * Las herramientas que una IA conectada por MCP puede usar.
 *
 * Regla de esta capa: NO escribe en la base por su cuenta. Toda escritura
 * pasa por los mismos handlers de /api/* que usa la app (transactions.ts,
 * adjustments.ts, jarTransfers.ts...), con la sesion de la persona que aprobo
 * la conexion. Asi una IA tiene exactamente las mismas validaciones, codigos,
 * reparto en jarras y aviso en vivo a los telefonos que un toque en pantalla,
 * y no existe un segundo camino que se pueda desincronizar.
 *
 * Montos y fechas se hablan como una persona: «12.50» y «2026-12-16». Por
 * dentro siguen siendo centavos enteros y epoch al mediodia del dia.
 */

import type { Sesion } from '../auth.ts';
import type { Env } from '../env.ts';
import { ErrorValidacion } from '../http.ts';
import {
  aAdjustment, aTransaction, listarCategorias, listarCuentas, listarEntidades, listarJarras,
  listarMiembros, listarMovimientos, listarPresupuestos, listarRecurrentes,
} from '../db.ts';
import * as tx from '../routes/transactions.ts';
import * as adjustments from '../routes/adjustments.ts';
import * as jarTransfers from '../routes/jarTransfers.ts';
import * as recurring from '../routes/recurring.ts';
import * as data from '../routes/data.ts';
import { resumenDelHogar } from '../routes/resumen.ts';
import { saldoCorrido } from '../../shared/domain.ts';
import { normalizarCodigo } from '../../shared/codigo.ts';
import {
  ACCOUNT_CATEGORY_LABEL, TX_TYPE_LABEL, TxType,
  type Account, type Category, type Member, type Transaction,
} from '../../shared/types.ts';
import type { Permiso } from './oauth.ts';

/**
 * Minutos detras de UTC del hogar (Panama, UTC-5, sin horario de verano).
 * La app usa el reloj del telefono; aca no hay telefono. Un movimiento se
 * guarda al mediodia de su dia, asi que este numero solo decide en que dia
 * cae «hoy» y donde empieza y termina cada dia al filtrar.
 */
const ZONA_MIN = 300;

export class ErrorHerramienta extends Error {}

export interface Contexto {
  env: Env;
  sesion: Sesion;
}

type Esquema = Record<string, unknown>;

export interface Herramienta {
  nombre: string;
  titulo: string;
  descripcion: string;
  permiso: Permiso;
  /** Cambia datos: cuenta para el limite de escrituras y se anota completa. */
  escribe: boolean;
  destructiva?: boolean;
  entrada: Esquema;
  correr: (a: Record<string, unknown>, c: Contexto) => Promise<unknown>;
}

// ---------------------------------------------------------------------------
// Entrada: lo que manda la IA, validado
// ---------------------------------------------------------------------------

function falla(m: string): never {
  throw new ErrorHerramienta(m);
}

function txt(v: unknown, campo: string, max = 200): string {
  if (typeof v !== 'string' || !v.trim()) falla(`Falta ${campo}`);
  const s = (v as string).trim();
  if (s.length > max) falla(`${campo} supera los ${max} caracteres`);
  return s;
}

const txtOpc = (v: unknown, campo: string, max = 200): string | null =>
  v === undefined || v === null || v === '' ? null : txt(v, campo, max);

/**
 * «12.50», «12,50», 12.5 o «1,250.00» → 1250 centavos. Nunca pasa por float
 * para el resultado: se parte el texto en entero y decimales.
 */
export function aCentavos(v: unknown, campo = 'monto', permitirNegativo = false): number {
  let s: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) falla(`${campo} no es un número`);
    s = v.toFixed(2);
    if (Math.abs(Number(s) - v) > 1e-9) falla(`${campo} tiene más de dos decimales`);
  } else if (typeof v === 'string') {
    s = v.trim().replace(/[$\s]/g, '');
  } else {
    return falla(`Falta ${campo}`);
  }
  const negativo = s.startsWith('-');
  if (negativo) s = s.slice(1);
  // Solo formas sin ambiguedad. «12.505» o «1,250» pueden ser mil y pico o
  // doce y pico segun el pais: en vez de adivinar (y multiplicar por mil un
  // gasto), se rechazan.
  let enteroTxt: string;
  let decTxt = '';
  let m: RegExpExecArray | null;
  if ((m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(s))) {
    [enteroTxt, decTxt = ''] = [m[1], m[2]];
  } else if ((m = /^(\d{1,3}(?:,\d{3})+)\.(\d{1,2})$/.exec(s)) || (m = /^(\d{1,3}(?:\.\d{3})+),(\d{1,2})$/.exec(s))) {
    [enteroTxt, decTxt] = [m[1].replace(/[.,]/g, ''), m[2]];
  } else {
    return falla(`${campo} no tiene un formato claro. Escríbelo como 1250.00`);
  }
  if (s.length > 1 && /^0\d/.test(enteroTxt)) falla(`${campo} no tiene un formato claro. Escríbelo como 1250.00`);
  const entero = Number(enteroTxt);
  const cent = Number(decTxt.padEnd(2, '0'));
  const total = entero * 100 + cent;
  if (!Number.isSafeInteger(total) || total > 999_999_999_999) falla(`${campo} es demasiado grande`);
  if (negativo && !permitirNegativo) falla(`${campo} debe ser positivo`);
  if (!negativo && total === 0 && !permitirNegativo) falla(`${campo} no puede ser cero`);
  return negativo ? -total : total;
}

/** «2026-12-16» → epoch al mediodia de ese dia en el hogar. Sin fecha: hoy. */
export function aFecha(v: unknown, campo = 'fecha'): number {
  if (v === undefined || v === null || v === '') v = hoy();
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim()) : null;
  if (!m) return falla(`${campo} debe tener formato AAAA-MM-DD`);
  const [y, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const epoch = Date.UTC(y, mes - 1, d, 12) + ZONA_MIN * 60_000;
  if (fechaTexto(epoch) !== m[0]) falla(`${campo} no es una fecha real`);
  if (y < 2000 || y > 2100) falla(`${campo} está fuera de rango`);
  return epoch;
}

/** Comienzo del dia en el hogar (para filtrar desde/hasta). */
function inicioDelDia(v: unknown, campo: string): number {
  return aFecha(v, campo) - 12 * 3_600_000;
}

/** El final de ese día en el hogar: el saldo que el banco muestra al cerrar el día. */
function finDeDia(epochMediodia: number): number {
  return Math.min(epochMediodia + 12 * 3_600_000 - 1000, Date.now());
}

function limite(v: unknown, porDefecto: number, max: number): number {
  if (v === undefined || v === null) return porDefecto;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) falla('limite debe ser un entero positivo');
  return Math.min(n, max);
}

// ---------------------------------------------------------------------------
// Salida: como se le muestran las cosas a la IA
// ---------------------------------------------------------------------------

export function montoTexto(c: number): string {
  const abs = Math.abs(c);
  return `${c < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export const fechaTexto = (epoch: number): string =>
  new Date(epoch - ZONA_MIN * 60_000).toISOString().slice(0, 10);

const hoy = () => fechaTexto(Date.now());

const TIPO_TEXTO: Record<number, string> = {
  [TxType.AJUSTE]: 'ajuste', [TxType.INGRESO]: 'ingreso',
  [TxType.GASTO]: 'gasto', [TxType.TRANSFERENCIA]: 'transferencia',
};

interface Catalogo {
  cuentas: Map<string, Account>;
  categorias: Map<string, Category>;
  personas: Map<string, Member>;
}

const catalogos = new WeakMap<Contexto, Promise<Catalogo>>();

function catalogo(c: Contexto): Promise<Catalogo> {
  let p = catalogos.get(c);
  if (!p) {
    p = (async () => {
      const [cuentas, categorias, personas] = await Promise.all([
        listarCuentas(c.env, c.sesion.householdId),
        listarCategorias(c.env, c.sesion.householdId),
        listarMiembros(c.env, c.sesion.householdId),
      ]);
      return {
        cuentas: new Map(cuentas.map((x) => [x.id, x])),
        categorias: new Map(categorias.map((x) => [x.id, x])),
        personas: new Map(personas.map((x) => [x.id, x])),
      };
    })();
    catalogos.set(c, p);
  }
  return p;
}

function movVista(t: Transaction, k: Catalogo) {
  const cat = t.categoryId ? k.categorias.get(t.categoryId) : undefined;
  const padre = cat?.parentId ? k.categorias.get(cat.parentId) : undefined;
  return {
    codigo: t.code,
    id: t.id,
    fecha: fechaTexto(t.date),
    tipo: TIPO_TEXTO[t.type],
    monto: montoTexto(t.amountMinor),
    descripcion: t.description,
    cuenta: k.cuentas.get(t.accountId)?.name ?? t.accountId,
    cuenta_id: t.accountId,
    ...(t.destAccountId ? {
      cuenta_destino: k.cuentas.get(t.destAccountId)?.name ?? t.destAccountId,
      cuenta_destino_id: t.destAccountId,
    } : {}),
    categoria: cat ? (padre ? `${padre.name} › ${cat.name}` : cat.name) : null,
    quien: k.personas.get(t.paidBy ?? t.createdBy ?? '')?.displayName ?? null,
    cargado_por: k.personas.get(t.createdBy ?? '')?.displayName ?? null,
    ...(t.notes ? { nota: t.notes } : {}),
    ...(t.recurringId ? { de_pago_habitual: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Llamar a los handlers de la app
// ---------------------------------------------------------------------------

type Handler = (req: Request, env: Env, s: Sesion) => Promise<Response>;
type HandlerId = (req: Request, env: Env, s: Sesion, id: string) => Promise<Response>;

async function llamar(
  c: Contexto, metodo: string, h: Handler | HandlerId, cuerpo?: unknown, id?: string, query = '',
): Promise<Record<string, unknown>> {
  const req = new Request(`https://interno/api${query}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  let r: Response;
  try {
    r = id === undefined
      ? await (h as Handler)(req, c.env, c.sesion)
      : await (h as HandlerId)(req, c.env, c.sesion, id);
  } catch (e) {
    if (e instanceof ErrorValidacion) throw new ErrorHerramienta(e.message);
    throw e;
  }
  const datos = await r.json().catch(() => ({})) as Record<string, unknown>;
  if (!r.ok) throw new ErrorHerramienta(String(datos.error ?? `La app respondió ${r.status}`));
  return datos;
}

async function movimientoPorCodigo(c: Contexto, v: unknown): Promise<Transaction> {
  const crudo = txt(v, 'codigo', 64);
  const fila = await c.env.DB.prepare(
    'SELECT * FROM tx WHERE household_id = ?1 AND (code = ?2 OR id = ?3) LIMIT 1',
  ).bind(c.sesion.householdId, normalizarCodigo(crudo), crudo).first<Record<string, unknown>>();
  if (!fila) falla(`No hay ningún movimiento con el código ${crudo}`);
  return aTransaction(fila!);
}

/** Un movimiento igual (cuenta, tipo y monto) a menos de 36 horas. */
async function parecidos(
  c: Contexto, tipo: number, cuentaId: string, montoMinor: number, fecha: number,
): Promise<string[]> {
  const { results } = await c.env.DB.prepare(
    `SELECT code, date, description FROM tx
      WHERE household_id = ?1 AND account_id = ?2 AND type = ?3 AND amount_minor = ?4
        AND date BETWEEN ?5 AND ?6 LIMIT 3`,
  ).bind(c.sesion.householdId, cuentaId, tipo, montoMinor, fecha - 36 * 3_600_000, fecha + 36 * 3_600_000)
    .all<{ code: string; date: number; description: string }>();
  return results.map((r) => `${r.code} (${fechaTexto(r.date)}, «${r.description}»)`);
}

// ---------------------------------------------------------------------------
// Esquemas reutilizados
// ---------------------------------------------------------------------------

const MONTO = { type: ['string', 'number'], description: 'Monto en dólares, positivo, con hasta dos decimales. Ej. "12.50".' };
const FECHA = { type: 'string', description: 'AAAA-MM-DD. Si no se indica, hoy.' };
const ID = (que: string) => ({ type: 'string', description: `id de ${que} (sale de ver_${que === 'la cuenta' ? 'cuentas' : que === 'la categoría' ? 'categorias' : que === 'la jarra' ? 'jarras' : 'personas'}).` });
const CODIGO = { type: 'string', description: 'Código de 5 caracteres del movimiento (ej. BJZ36).' };

const objeto = (props: Record<string, unknown>, requeridos: string[] = []): Esquema => ({
  type: 'object', properties: props, required: requeridos, additionalProperties: false,
});

const camposMovimiento = {
  monto: MONTO,
  cuenta_id: ID('la cuenta'),
  descripcion: { type: 'string', description: 'Texto corto, como lo escribiría la persona.' },
  fecha: FECHA,
  categoria_id: ID('la categoría'),
  quien_id: { type: 'string', description: 'id de la persona que gastó o trajo la plata (ver_personas). Si no se indica, la persona que conectó la IA.' },
  nota: { type: 'string' },
  jarra_id: ID('la jarra'),
  repartir_en_jarras: { type: 'boolean', description: 'Solo ingresos: repartirlo entre las jarras según sus porcentajes.' },
  economia_id: { type: 'string', description: 'id de la economía (ver_economias) si no es la de la categoría.' },
};

/** De los argumentos de la IA al cuerpo que espera /api/transactions. */
function cuerpoMovimiento(a: Record<string, unknown>, tipo: number) {
  const b: Record<string, unknown> = {
    type: tipo,
    amountMinor: aCentavos(a.monto),
    accountId: txt(a.cuenta_id, 'cuenta_id', 64),
    description: txtOpc(a.descripcion, 'descripcion') ?? '',
    notes: txtOpc(a.nota, 'nota', 2000),
    date: aFecha(a.fecha),
    categoryId: txtOpc(a.categoria_id, 'categoria_id', 64),
    jarId: txtOpc(a.jarra_id, 'jarra_id', 64),
    paidBy: txtOpc(a.quien_id, 'quien_id', 64),
    entityId: txtOpc(a.economia_id, 'economia_id', 64),
    distributeToJars: a.repartir_en_jarras === true,
  };
  if (tipo === TxType.TRANSFERENCIA) {
    b.destAccountId = txt(a.hacia_cuenta_id, 'hacia_cuenta_id', 64);
    b.destAmountMinor = a.monto_destino === undefined ? null : aCentavos(a.monto_destino, 'monto_destino');
    b.categoryId = null;
    b.jarId = null;
    b.distributeToJars = false;
  }
  return b;
}

/**
 * Movimientos por llamada a registrar_lote. Cada uno son varias consultas a
 * D1, y Cloudflare corta en 50 por pedido en el plan gratuito.
 */
const MAX_LOTE = 5;

const TIPOS_ALTA: Record<string, number> = {
  gasto: TxType.GASTO, ingreso: TxType.INGRESO, transferencia: TxType.TRANSFERENCIA,
};

async function registrarUno(
  c: Contexto, a: Record<string, unknown>, tipo: number,
): Promise<Record<string, unknown>> {
  const b = cuerpoMovimiento(a, tipo);
  if (a.aunque_parezca_repetido !== true) {
    const p = await parecidos(c, tipo, b.accountId as string, b.amountMinor as number, b.date as number);
    if (p.length) {
      falla(`Parece repetido: ya hay ${p.join(', ')}. Si de verdad es otro, vuelve a llamar con aunque_parezca_repetido: true.`);
    }
  }
  const r = await llamar(c, 'POST', tx.crear, b);
  const t = r.transaction as Transaction;
  return movVista(t, await catalogo(c));
}

// ---------------------------------------------------------------------------
// Las herramientas
// ---------------------------------------------------------------------------

export const HERRAMIENTAS: Herramienta[] = [
  // --- lectura ------------------------------------------------------------
  {
    nombre: 'ver_resumen',
    titulo: 'Resumen de la economía',
    descripcion: 'Todo lo calculado en un solo lugar: patrimonio, saldo de cada cuenta y jarra, ingresos y gastos de los últimos meses, presupuestos, próximos pagos habituales, avisos y las reglas para interpretar los números (los montos de aquí vienen en CENTAVOS enteros). Empieza por aquí.',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => {
      const r = await resumenDelHogar(c.env, c.sesion.householdId, c.sesion.memberId, ZONA_MIN);
      if (!r) falla('No se encontró el hogar');
      return { hoy: hoy(), quien_conecto: c.sesion.displayName, ...r };
    },
  },
  {
    nombre: 'ver_cuentas',
    titulo: 'Cuentas y saldos',
    descripcion: 'Las cuentas con su saldo actual, tipo, dueño y economía. No incluye las que están en la papelera.',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => {
      const k = await catalogo(c);
      return [...k.cuentas.values()].filter((x) => x.trashedAt === null).map((x) => ({
        id: x.id,
        nombre: x.name,
        tipo: ACCOUNT_CATEGORY_LABEL[x.category],
        saldo: montoTexto(x.balanceMinor),
        moneda: x.currency,
        de: x.owner === 'compartida' ? 'compartida' : (k.personas.get(x.owner)?.displayName ?? x.owner),
        economia_id: x.entityId,
        ...(x.archived ? { archivada: true } : {}),
      }));
    },
  },
  {
    nombre: 'ver_categorias',
    titulo: 'Categorías',
    descripcion: 'Categorías de gasto e ingreso (dos niveles: categoría › subcategoría).',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => {
      const k = await catalogo(c);
      return [...k.categorias.values()].filter((x) => x.trashedAt === null).map((x) => ({
        id: x.id, nombre: x.name, tipo: x.type,
        ...(x.parentId ? { dentro_de: k.categorias.get(x.parentId)?.name ?? x.parentId, padre_id: x.parentId } : {}),
        economia_id: x.entityId,
        ...(x.archived ? { archivada: true } : {}),
      }));
    },
  },
  {
    nombre: 'ver_jarras',
    titulo: 'Jarras',
    descripcion: 'Las jarras (frascos) con su saldo, cómo se llenan y a qué economía pertenecen.',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => (await listarJarras(c.env, c.sesion.householdId)).map((j) => ({
      id: j.id, nombre: j.name, saldo: montoTexto(j.balanceMinor), economia_id: j.entityId,
      se_llena: j.fillKind === 'porcentaje' ? `${j.percentageBp / 100}% de cada ingreso`
        : j.fillKind === 'fijo' ? `fijo ${montoTexto(j.fillMinor ?? 0)} por ingreso` : 'con el resto',
    })),
  },
  {
    nombre: 'ver_habituales',
    titulo: 'Pagos habituales',
    descripcion: 'Pagos y cobros que se repiten (sueldo, alquiler, suscripciones). La app los registra sola el día que tocan.',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => {
      const k = await catalogo(c);
      return (await listarRecurrentes(c.env, c.sesion.householdId)).map((r) => ({
        id: r.id, nombre: r.name, tipo: TIPO_TEXTO[r.type], monto: montoTexto(r.amountMinor),
        cuenta: k.cuentas.get(r.accountId)?.name ?? r.accountId,
        frecuencia: r.frequency, activo: r.active,
        proxima_vez: fechaTexto(r.nextRun),
        ...(r.lastRun ? { ultima_vez: fechaTexto(r.lastRun) } : {}),
        ...(r.esperandoDesde ? { pendiente_desde: fechaTexto(r.esperandoDesde) } : {}),
      }));
    },
  },
  {
    nombre: 'ver_presupuestos',
    titulo: 'Presupuestos',
    descripcion: 'Topes mensuales (globales o por categoría) y presupuestos de eventos.',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => {
      const k = await catalogo(c);
      return (await listarPresupuestos(c.env, c.sesion.householdId)).map((b) => ({
        id: b.id,
        clase: b.name ? 'evento' : 'tope mensual',
        nombre: b.name ?? (b.categoryId ? k.categorias.get(b.categoryId)?.name ?? b.categoryId : 'Todo el mes'),
        monto: montoTexto(b.amountMinor), periodo: b.period,
        ...(b.closedAt ? { cerrado: fechaTexto(b.closedAt) } : {}),
      }));
    },
  },
  {
    nombre: 'ver_economias',
    titulo: 'Economías',
    descripcion: 'La casa y cada negocio. Las jarras y categorías pertenecen a una economía.',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => (await listarEntidades(c.env, c.sesion.householdId))
      .filter((e) => e.trashedAt === null)
      .map((e) => ({ id: e.id, nombre: e.name, clase: e.kind })),
  },
  {
    nombre: 'ver_personas',
    titulo: 'Personas del hogar',
    descripcion: 'Quiénes forman el hogar, con su id (para quien_id).',
    permiso: 'leer', escribe: false,
    entrada: objeto({}),
    correr: async (_a, c) => [...(await catalogo(c)).personas.values()].map((m) => ({
      id: m.id, nombre: m.displayName, ...(m.id === c.sesion.memberId ? { es_quien_conecto: true } : {}),
    })),
  },
  {
    nombre: 'buscar_movimientos',
    titulo: 'Buscar movimientos',
    descripcion: 'Movimientos del más nuevo al más viejo, con filtros opcionales. Cada uno trae su código, que sirve para ver, editar o borrar.',
    permiso: 'leer', escribe: false,
    entrada: objeto({
      desde: { type: 'string', description: 'AAAA-MM-DD, inclusive.' },
      hasta: { type: 'string', description: 'AAAA-MM-DD, inclusive.' },
      cuenta_id: { type: 'string' },
      categoria_id: { type: 'string', description: 'Incluye sus subcategorías.' },
      quien_id: { type: 'string' },
      tipo: { type: 'string', enum: ['gasto', 'ingreso', 'transferencia', 'ajuste'] },
      texto: { type: 'string', description: 'Busca en descripción y nota.' },
      limite: { type: 'integer', description: 'Por defecto 50, máximo 300.' },
    }),
    correr: async (a, c) => {
      const desde = a.desde ? inicioDelDia(a.desde, 'desde') : undefined;
      const hasta = a.hasta ? inicioDelDia(a.hasta, 'hasta') + 24 * 3_600_000 : undefined;
      const k = await catalogo(c);
      const tipo = a.tipo ? Object.entries(TIPO_TEXTO).find(([, v]) => v === a.tipo)?.[0] : undefined;
      const cat = typeof a.categoria_id === 'string' ? a.categoria_id : null;
      const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const texto = typeof a.texto === 'string' && a.texto.trim() ? norm(a.texto.trim()) : null;
      const max = limite(a.limite, 50, 300);

      const todos = await listarMovimientos(c.env, c.sesion.householdId, 5000, desde);
      const salen: Transaction[] = [];
      let total = 0;
      for (const t of todos) {
        if (hasta !== undefined && t.date >= hasta) continue;
        if (a.cuenta_id && t.accountId !== a.cuenta_id && t.destAccountId !== a.cuenta_id) continue;
        if (cat && t.categoryId !== cat && k.categorias.get(t.categoryId ?? '')?.parentId !== cat) continue;
        if (a.quien_id && (t.paidBy ?? t.createdBy) !== a.quien_id) continue;
        if (tipo && t.type !== Number(tipo)) continue;
        if (texto && !norm(`${t.description} ${t.notes ?? ''} ${t.code}`).includes(texto)) continue;
        total++;
        if (salen.length < max) salen.push(t);
      }
      return {
        total_encontrados: total,
        mostrando: salen.length,
        movimientos: salen.map((t) => movVista(t, k)),
      };
    },
  },
  {
    nombre: 'ver_movimiento',
    titulo: 'Ver un movimiento',
    descripcion: 'Un movimiento por su código.',
    permiso: 'leer', escribe: false,
    entrada: objeto({ codigo: CODIGO }, ['codigo']),
    correr: async (a, c) => movVista(await movimientoPorCodigo(c, a.codigo), await catalogo(c)),
  },
  {
    nombre: 'saldo_corrido',
    titulo: 'Saldo después de cada movimiento',
    descripcion: 'Los movimientos de una cuenta, del más nuevo al más viejo, con el saldo que quedó después de cada uno. Sirve para comparar línea a línea con el estado del banco y encontrar dónde se descuadró.',
    permiso: 'leer', escribe: false,
    entrada: objeto({ cuenta_id: ID('la cuenta'), limite: { type: 'integer', description: 'Por defecto 40, máximo 200.' } }, ['cuenta_id']),
    correr: async (a, c) => {
      const k = await catalogo(c);
      const cuenta = k.cuentas.get(txt(a.cuenta_id, 'cuenta_id', 64));
      if (!cuenta) falla('Esa cuenta no existe');
      const movs = await listarMovimientos(c.env, c.sesion.householdId, 5000);
      const aj = await llamar(c, 'GET', adjustments.listar, undefined, undefined,
        `?account=${encodeURIComponent(cuenta!.id)}`);
      const filas = saldoCorrido(movs, cuenta!.id, cuenta!.balanceMinor,
        aj.adjustments as ReturnType<typeof aAdjustment>[]).slice(0, limite(a.limite, 40, 200));
      return {
        cuenta: cuenta!.name,
        saldo_actual: montoTexto(cuenta!.balanceMinor),
        filas: filas.map((f) => (f.tx
          ? {
            codigo: f.tx.code, fecha: fechaTexto(f.fecha), descripcion: f.tx.description,
            efecto: montoTexto(f.efectoMinor), saldo_despues: montoTexto(f.saldoMinor),
          }
          : {
            correccion: true, fecha: fechaTexto(f.fecha), descripcion: f.ajuste.note ?? 'Corrección sin nota',
            efecto: montoTexto(f.efectoMinor), saldo_despues: montoTexto(f.saldoMinor),
          })),
      };
    },
  },
  {
    nombre: 'ver_correcciones',
    titulo: 'Correcciones de saldo',
    descripcion: 'Las veces que alguien igualó el saldo de una cuenta con el banco, con nota y autor.',
    permiso: 'leer', escribe: false,
    entrada: objeto({ cuenta_id: ID('la cuenta') }, ['cuenta_id']),
    correr: async (a, c) => {
      const k = await catalogo(c);
      const r = await llamar(c, 'GET', adjustments.listar, undefined, undefined,
        `?account=${encodeURIComponent(txt(a.cuenta_id, 'cuenta_id', 64))}`);
      return (r.adjustments as ReturnType<typeof aAdjustment>[]).map((x) => ({
        fecha: fechaTexto(x.date), de: montoTexto(x.fromMinor), a: montoTexto(x.toMinor),
        diferencia: montoTexto(x.deltaMinor), nota: x.note,
        quien: k.personas.get(x.memberId ?? '')?.displayName ?? null,
      }));
    },
  },

  // --- escritura -----------------------------------------------------------
  {
    nombre: 'registrar_gasto',
    titulo: 'Registrar un gasto',
    descripcion: 'Registra un gasto igual que el formulario de la app. Si ya hay uno igual (misma cuenta y monto, ±36 h) no lo guarda y avisa.',
    permiso: 'escribir', escribe: true,
    entrada: objeto({ ...camposMovimiento, aunque_parezca_repetido: { type: 'boolean' } }, ['monto', 'cuenta_id', 'descripcion']),
    correr: (a, c) => registrarUno(c, a, TxType.GASTO),
  },
  {
    nombre: 'registrar_ingreso',
    titulo: 'Registrar un ingreso',
    descripcion: 'Registra un ingreso. Con repartir_en_jarras lo reparte entre las jarras; con jarra_id va entero a una. Si ya hay uno igual (±36 h) no lo guarda y avisa.',
    permiso: 'escribir', escribe: true,
    entrada: objeto({ ...camposMovimiento, aunque_parezca_repetido: { type: 'boolean' } }, ['monto', 'cuenta_id', 'descripcion']),
    correr: (a, c) => registrarUno(c, a, TxType.INGRESO),
  },
  {
    nombre: 'registrar_transferencia',
    titulo: 'Transferir entre cuentas',
    descripcion: 'Pasa plata de una cuenta propia a otra. No es ingreso ni gasto.',
    permiso: 'escribir', escribe: true,
    entrada: objeto({
      cuenta_id: { type: 'string', description: 'Cuenta de la que sale (ver_cuentas).' },
      hacia_cuenta_id: { type: 'string', description: 'Cuenta a la que entra.' },
      monto: MONTO,
      monto_destino: { ...MONTO, description: 'Solo si las cuentas tienen monedas distintas.' },
      descripcion: { type: 'string' }, fecha: FECHA, nota: { type: 'string' },
      quien_id: camposMovimiento.quien_id,
      aunque_parezca_repetido: { type: 'boolean' },
    }, ['cuenta_id', 'hacia_cuenta_id', 'monto']),
    correr: (a, c) => registrarUno(c, a, TxType.TRANSFERENCIA),
  },
  {
    nombre: 'registrar_lote',
    titulo: 'Registrar varios movimientos',
    descripcion: `Hasta ${MAX_LOTE} gastos, ingresos o transferencias de una vez (por ejemplo, de una captura del banco); para más, llámala varias veces. Cada uno se valida aparte: los que parecen repetidos o fallan se informan y no se guardan; los demás sí.`,
    permiso: 'escribir', escribe: true,
    entrada: objeto({
      movimientos: {
        type: 'array', maxItems: MAX_LOTE,
        items: {
          type: 'object',
          properties: {
            tipo: { type: 'string', enum: ['gasto', 'ingreso', 'transferencia'] },
            ...camposMovimiento,
            hacia_cuenta_id: { type: 'string' },
            aunque_parezca_repetido: { type: 'boolean' },
          },
          required: ['tipo', 'monto', 'cuenta_id'],
        },
      },
    }, ['movimientos']),
    correr: async (a, c) => {
      const lista = a.movimientos;
      if (!Array.isArray(lista) || lista.length === 0) falla('movimientos debe ser una lista con al menos uno');
      if ((lista as unknown[]).length > MAX_LOTE) {
        falla(`Como máximo ${MAX_LOTE} por llamada (es lo que Cloudflare deja hacer en un pedido). Manda el resto en otra.`);
      }
      const no_guardados: { indice: number; motivo: string }[] = [];
      const listos: { indice: number; cuerpo: Record<string, unknown> }[] = [];
      for (const [i, m] of (lista as unknown[]).entries()) {
        try {
          if (typeof m !== 'object' || m === null) falla('No es un objeto');
          const it = m as Record<string, unknown>;
          const tipo = TIPOS_ALTA[String(it.tipo)];
          if (!tipo) falla('tipo debe ser gasto, ingreso o transferencia');
          const cuerpo = { ...cuerpoMovimiento(it, tipo), id: crypto.randomUUID(), _aunque: it.aunque_parezca_repetido === true };
          listos.push({ indice: i, cuerpo });
        } catch (e) {
          if (!(e instanceof ErrorHerramienta)) throw e;
          no_guardados.push({ indice: i, motivo: e.message });
        }
      }

      // Los repetidos, con UNA consulta para todo el lote: contra lo que ya
      // esta guardado y contra los anteriores del mismo lote.
      const parecido = (x: Record<string, unknown>, y: { type: number; account_id: string; amount_minor: number; date: number }) =>
        x.type === y.type && x.accountId === y.account_id && x.amountMinor === y.amount_minor
        && Math.abs((x.date as number) - y.date) <= 36 * 3_600_000;
      const fechas = listos.map((l) => l.cuerpo.date as number);
      const { results: cerca } = listos.length ? await c.env.DB.prepare(
        `SELECT code, type, account_id, amount_minor, date, description FROM tx
          WHERE household_id = ?1 AND date BETWEEN ?2 AND ?3`,
      ).bind(c.sesion.householdId, Math.min(...fechas) - 36 * 3_600_000, Math.max(...fechas) + 36 * 3_600_000)
        .all<{ code: string; type: number; account_id: string; amount_minor: number; date: number; description: string }>()
        : { results: [] };
      const aGuardar: typeof listos = [];
      for (const l of listos) {
        const { _aunque, ...cuerpo } = l.cuerpo;
        if (!_aunque) {
          const ya = cerca.filter((y) => parecido(cuerpo, y));
          const enLote = aGuardar.some((o) => parecido(o.cuerpo, {
            type: cuerpo.type as number, account_id: cuerpo.accountId as string,
            amount_minor: cuerpo.amountMinor as number, date: cuerpo.date as number,
          }));
          if (ya.length || enLote) {
            const cuales = ya.map((y) => `${y.code} (${fechaTexto(y.date)}, «${y.description}»)`).join(', ') || 'otro de este mismo lote';
            no_guardados.push({ indice: l.indice, motivo: `Parece repetido: ya hay ${cuales}. Si de verdad es otro, mándalo con aunque_parezca_repetido: true.` });
            continue;
          }
        }
        aGuardar.push({ indice: l.indice, cuerpo });
      }

      if (aGuardar.length === 0) return { guardados: [], no_guardados };

      // Todo en un solo pedido a la app, por el mismo camino que la cola sin
      // conexion: una lectura de jarras y codigos para todo el lote.
      let r: Record<string, unknown>;
      try {
        r = await llamar(c, 'POST', tx.crearLote, { transactions: aGuardar.map((l) => l.cuerpo) });
      } catch (e) {
        // A medio camino puede haber quedado una parte: decir cuales, nunca
        // «no se guardo nada».
        const ids = aGuardar.map((l) => l.cuerpo.id as string);
        let quedaron: string[] = [];
        try {
          const { results } = await c.env.DB.prepare(
            `SELECT code FROM tx WHERE household_id = ?1 AND id IN (${ids.map((_, k) => `?${k + 2}`).join(',')})`,
          ).bind(c.sesion.householdId, ...ids).all<{ code: string }>();
          quedaron = results.map((x) => x.code);
        } catch { /* sin forma de saberlo */ }
        const motivo = e instanceof ErrorHerramienta ? e.message : 'Algo salió mal de nuestro lado';
        throw new ErrorHerramienta(quedaron.length
          ? `${motivo}. Se alcanzaron a guardar ${quedaron.join(', ')}; revisa con buscar_movimientos antes de reintentar el resto.`
          : `${motivo}. Revisa con buscar_movimientos antes de reintentar: puede que una parte se haya guardado.`);
      }

      const k = await catalogo(c);
      const rechazados = (r.rechazados as { indice: number; motivo: string }[] | undefined) ?? [];
      for (const x of rechazados) {
        let motivo = x.motivo;
        try { motivo = JSON.parse(x.motivo).error ?? motivo; } catch { /* texto */ }
        no_guardados.push({ indice: aGuardar[x.indice]?.indice ?? x.indice, motivo });
      }
      no_guardados.sort((x, y) => x.indice - y.indice);
      return { guardados: (r.transactions as Transaction[]).map((t) => movVista(t, k)), no_guardados };
    },
  },
  {
    nombre: 'editar_movimiento',
    titulo: 'Editar un movimiento',
    descripcion: 'Cambia solo los campos que se indiquen; el resto queda igual. El código no cambia. Para quitar la categoría o la jarra, manda null.',
    permiso: 'escribir', escribe: true,
    entrada: objeto({
      codigo: CODIGO,
      monto: MONTO, cuenta_id: { type: 'string' }, hacia_cuenta_id: { type: 'string' },
      descripcion: { type: 'string' }, fecha: FECHA, nota: { type: ['string', 'null'] },
      categoria_id: { type: ['string', 'null'] }, quien_id: { type: ['string', 'null'] },
      jarra_id: { type: ['string', 'null'] }, repartir_en_jarras: { type: 'boolean' },
      economia_id: { type: ['string', 'null'] },
    }, ['codigo']),
    correr: async (a, c) => {
      const t = await movimientoPorCodigo(c, a.codigo);
      if (t.type === TxType.AJUSTE) falla('Los ajustes de saldo se editan desde la app');
      const tiene = (k: string) => Object.prototype.hasOwnProperty.call(a, k);
      const idONull = (k: string) => (a[k] === null ? null : txt(a[k], k, 64));
      const b: Record<string, unknown> = {
        type: t.type,
        amountMinor: tiene('monto') ? aCentavos(a.monto) : t.amountMinor,
        accountId: tiene('cuenta_id') ? txt(a.cuenta_id, 'cuenta_id', 64) : t.accountId,
        destAccountId: tiene('hacia_cuenta_id') ? txt(a.hacia_cuenta_id, 'hacia_cuenta_id', 64) : t.destAccountId,
        destAmountMinor: t.destAmountMinor,
        description: tiene('descripcion') ? (txtOpc(a.descripcion, 'descripcion') ?? '') : t.description,
        notes: tiene('nota') ? txtOpc(a.nota, 'nota', 2000) : t.notes,
        date: tiene('fecha') ? aFecha(a.fecha) : t.date,
        categoryId: tiene('categoria_id') ? idONull('categoria_id') : t.categoryId,
        paidBy: tiene('quien_id') ? idONull('quien_id') : t.paidBy,
        jarId: tiene('jarra_id') ? idONull('jarra_id') : t.jarId,
        distributeToJars: tiene('repartir_en_jarras') ? a.repartir_en_jarras === true : t.distributeToJars,
        entityId: tiene('economia_id') ? idONull('economia_id') : t.entityId,
        budgetId: t.budgetId,
        // Si alguien lo cambio en el medio, la app lo rechaza en vez de pisarlo.
        versionVista: t.updatedAt,
      };
      if (b.jarId && tiene('jarra_id')) b.distributeToJars = false;
      // Y al reves: repartir entre todas deja de ir a una sola.
      if (a.repartir_en_jarras === true && !tiene('jarra_id')) b.jarId = null;
      const r = await llamar(c, 'PUT', tx.editar, b, t.id);
      return movVista(r.transaction as Transaction, await catalogo(c));
    },
  },
  {
    nombre: 'registrar_pago_habitual',
    titulo: 'Registrar un pago habitual',
    descripcion: 'Registra ya un pago o cobro habitual (por ejemplo, «ya me pagaron el sueldo»), con su monto o uno distinto. La app no deja registrar dos iguales el mismo día.',
    permiso: 'escribir', escribe: true,
    entrada: objeto({ habitual_id: { type: 'string', description: 'id de ver_habituales.' }, monto: MONTO, fecha: FECHA }, ['habitual_id']),
    correr: async (a, c) => {
      const b: Record<string, unknown> = { date: aFecha(a.fecha) };
      if (a.monto !== undefined) b.amountMinor = aCentavos(a.monto);
      const r = await llamar(c, 'POST', recurring.cobrar, b, txt(a.habitual_id, 'habitual_id', 64));
      return movVista(r.tx as Transaction, await catalogo(c));
    },
  },
  {
    nombre: 'mover_entre_jarras',
    titulo: 'Mover plata entre jarras',
    descripcion: 'Pasa plata de una jarra a otra. No toca ninguna cuenta ni movimiento.',
    permiso: 'escribir', escribe: true,
    entrada: objeto({
      desde_jarra_id: { type: 'string' }, hacia_jarra_id: { type: 'string' },
      monto: MONTO, nota: { type: 'string' }, fecha: FECHA,
    }, ['desde_jarra_id', 'hacia_jarra_id', 'monto']),
    correr: async (a, c) => {
      const r = await llamar(c, 'POST', jarTransfers.crear, {
        fromJarId: txt(a.desde_jarra_id, 'desde_jarra_id', 64),
        toJarId: txt(a.hacia_jarra_id, 'hacia_jarra_id', 64),
        amountMinor: aCentavos(a.monto),
        note: txtOpc(a.nota, 'nota'),
        date: aFecha(a.fecha),
      });
      const jarras = r.jars as { id: string; name: string; balanceMinor: number }[];
      const ids = new Set([a.desde_jarra_id, a.hacia_jarra_id]);
      return {
        hecho: true,
        jarras: jarras.filter((j) => ids.has(j.id)).map((j) => ({ nombre: j.name, saldo: montoTexto(j.balanceMinor) })),
      };
    },
  },
  {
    nombre: 'crear_categoria',
    titulo: 'Crear una categoría',
    descripcion: 'Crea una categoría o subcategoría. Antes revisa ver_categorias para no duplicar.',
    permiso: 'escribir', escribe: true,
    entrada: objeto({
      nombre: { type: 'string' }, tipo: { type: 'string', enum: ['gasto', 'ingreso'] },
      padre_id: { type: 'string', description: 'Para crearla como subcategoría.' },
    }, ['nombre', 'tipo']),
    correr: async (a, c) => {
      const r = await llamar(c, 'POST', data.crearCategoria, {
        name: txt(a.nombre, 'nombre', 60), type: a.tipo, parentId: txtOpc(a.padre_id, 'padre_id', 64),
      });
      const cat = r.category as Category | undefined;
      return cat ? { id: cat.id, nombre: cat.name, tipo: cat.type } : r;
    },
  },

  // --- sensibles -------------------------------------------------------------
  {
    nombre: 'borrar_movimiento',
    titulo: 'Borrar un movimiento',
    descripcion: 'Borra un movimiento, igual que en la app: su efecto en saldos y jarras se deshace. Queda una copia completa en la bitácora de Conexiones de IA. Pide confirmación a la persona antes de usarla.',
    permiso: 'sensible', escribe: true, destructiva: true,
    entrada: objeto({ codigo: CODIGO, motivo: { type: 'string', description: 'Por qué se borra. Obligatorio.' } }, ['codigo', 'motivo']),
    correr: async (a, c) => {
      const motivo = txt(a.motivo, 'motivo', 300);
      const t = await movimientoPorCodigo(c, a.codigo);
      const vista = movVista(t, await catalogo(c));
      await llamar(c, 'DELETE', tx.borrar, undefined, t.id);
      return { borrado: vista, motivo };
    },
  },
  {
    nombre: 'desmarcar_pago_habitual',
    titulo: 'Desmarcar un pago habitual',
    descripcion: '«Todavía no se pagó»: borra el último movimiento de ese pago habitual y lo deja pendiente. Pide confirmación a la persona antes de usarla.',
    permiso: 'sensible', escribe: true, destructiva: true,
    entrada: objeto({ habitual_id: { type: 'string' }, motivo: { type: 'string' } }, ['habitual_id', 'motivo']),
    correr: async (a, c) => {
      txt(a.motivo, 'motivo', 300);
      const id = txt(a.habitual_id, 'habitual_id', 64);
      // Guardar antes que se borra, para la bitacora.
      const fila = await c.env.DB.prepare(
        `SELECT * FROM tx WHERE household_id = ?1 AND recurring_id = ?2
          ORDER BY date DESC, created_at DESC LIMIT 1`,
      ).bind(c.sesion.householdId, id).first<Record<string, unknown>>();
      const vista = fila ? movVista(aTransaction(fila), await catalogo(c)) : null;
      await llamar(c, 'POST', recurring.deshacerCobro, {}, id);
      return { borrado: vista, queda_pendiente: true };
    },
  },
  {
    nombre: 'corregir_saldo',
    titulo: 'Igualar una cuenta con el banco',
    descripcion: 'Deja el saldo de una cuenta en el número que dice el banco, sin tocar ningún movimiento. Queda como una corrección con fecha y nota, que aparece como un renglón en saldo_corrido. Úsala solo después de buscar la diferencia con saldo_corrido. La nota es obligatoria. Pide confirmación a la persona antes de usarla.',
    permiso: 'sensible', escribe: true, destructiva: true,
    entrada: objeto({
      cuenta_id: ID('la cuenta'),
      saldo: { type: ['string', 'number'], description: 'Saldo que dice el banco. Puede ser negativo.' },
      nota: { type: 'string', description: 'Por qué no cuadraba. Obligatoria.' },
      fecha: { type: 'string', description: 'AAAA-MM-DD: el día en que el banco decía ese saldo. Por defecto, hoy.' },
    }, ['cuenta_id', 'saldo', 'nota']),
    correr: async (a, c) => {
      const r = await llamar(c, 'POST', adjustments.crear, {
        accountId: txt(a.cuenta_id, 'cuenta_id', 64),
        balanceMinor: aCentavos(a.saldo, 'saldo', true),
        note: `${txt(a.nota, 'nota', 180)} (vía IA)`,
        ...(a.fecha === undefined || a.fecha === null || a.fecha === '' ? {} : { date: finDeDia(aFecha(a.fecha, 'fecha')) }),
      });
      const cuenta = r.account as Account;
      const aj = r.adjustment as ReturnType<typeof aAdjustment> | null;
      return aj
        ? { cuenta: cuenta.name, antes: montoTexto(aj.fromMinor), ahora: montoTexto(aj.toMinor), diferencia: montoTexto(aj.deltaMinor) }
        : { cuenta: cuenta.name, sin_cambios: true, saldo: montoTexto(cuenta.balanceMinor) };
    },
  },
];

export const TIPO_LABEL = TX_TYPE_LABEL;
