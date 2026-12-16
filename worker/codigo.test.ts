/**
 * El relleno de códigos con más de 100 movimientos de una vez.
 *
 * D1 no acepta más de 100 variables por consulta. Con un `?` por candidato,
 * 108 movimientos sin código hacían fallar la consulta entera y el relleno no
 * avanzaba nunca. Esta base de mentira se queja igual que D1.
 */

import { describe, expect, it } from 'vitest';
import { contarSinCodigo, nuevosCodigos, rellenarCodigos } from './codigo.ts';
import type { Env } from './env.ts';

function baseFalsa(sinCodigo: number, usados: string[] = []) {
  const filas = Array.from({ length: sinCodigo }, (_, i) => ({ id: `t${i}`, code: null as string | null }));
  const tomados = new Set(usados);
  const consulta = (sql: string, args: unknown[]) => {
    if (args.length > 100) throw new Error('too many SQL variables');
    return {
      async all<T>() {
        if (sql.includes('json_each')) {
          const lista = JSON.parse(String(args[0])) as string[];
          return { results: lista.filter((c) => tomados.has(c)).map((code) => ({ code })) as T[] };
        }
        return { results: filas.filter((f) => !f.code).slice(0, 300).map((f) => ({ id: f.id })) as T[] };
      },
      async first<T>() {
        return { n: filas.filter((f) => !f.code).length } as T;
      },
      exec() {
        const [code, id] = args as [string, string];
        const f = filas.find((x) => x.id === id && !x.code);
        if (f) { f.code = code; tomados.add(code); }
        return { meta: { changes: f ? 1 : 0 } };
      },
    };
  };
  const db = {
    prepare(sql: string) {
      return { bind: (...args: unknown[]) => consulta(sql, args) };
    },
    async batch(stmts: { exec: () => unknown }[]) {
      return stmts.map((s) => s.exec());
    },
  };
  return { env: { DB: db } as unknown as Env, filas };
}

describe('códigos de movimiento', () => {
  it('pide más de 100 códigos de una vez sin pasarse de variables', async () => {
    const { env } = baseFalsa(0);
    const codigos = await nuevosCodigos(env, 250);
    expect(codigos).toHaveLength(250);
    expect(new Set(codigos).size).toBe(250);
  });

  it('rellena 108 movimientos sin código y no queda ninguno', async () => {
    const { env, filas } = baseFalsa(108);
    expect(await rellenarCodigos(env)).toBe(108);
    expect(filas.every((f) => f.code && f.code.length === 5)).toBe(true);
    expect(await contarSinCodigo(env)).toBe(0);
  });
});
