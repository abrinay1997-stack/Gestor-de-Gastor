/**
 * Lo que no se puede romper del aniversario: que solo apruebe quien debe y
 * que las fotos no salgan del hogar.
 */
import { describe, expect, it } from 'vitest';
import { aprobar, claveFoto, leerFoto } from './routes/aniversario.ts';
import type { Env } from './env.ts';
import type { Sesion } from './auth.ts';

const AVALON = 'm-avalon';
const ABRINAY = 'm-abrinay';
const sesion = (memberId: string, householdId = 'h1') => ({ memberId, householdId, displayName: 'x' }) as unknown as Sesion;

function entorno(fotos: Record<string, { household: string; mes: string }> = {}) {
  const escritos: unknown[][] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes('aniversario_config')) return (args[0] === 'h1' ? { aprobador_id: AVALON } : null) as T;
              if (sql.includes('FROM aniversario_foto')) {
                const f = Object.entries(fotos).find(([, v]) => v.household === args[0] && v.mes === args[1]);
                return (f ? { clave_r2: f[0] } : null) as T;
              }
              return null as T;
            },
            async run() { escritos.push(args); return { meta: { changes: 1 } }; },
            async all<T>() { return { results: [] as T[] }; },
          };
        },
      };
    },
  };
  const r2 = {
    async get(clave: string) {
      return fotos[clave] ? { body: 'foto', httpMetadata: { contentType: 'image/webp' } } : null;
    },
  };
  const hub = { idFromName: () => 'id', get: () => ({ fetch: async () => new Response('ok') }) };
  return { env: { DB: db, FOTOS_PRIVADAS: r2, HUB: hub } as unknown as Env, escritos };
}

const pedido = (body: unknown) => new Request('https://x/api/aniversario/mensaje', {
  method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
});

describe('aprobar el mensaje del mes', () => {
  it('Abrinay no puede aprobar: 403 y no se escribe nada', async () => {
    const { env, escritos } = entorno();
    const r = await aprobar(pedido({ texto: 'hola' }), env, sesion(ABRINAY));
    expect(r.status).toBe(403);
    expect(escritos).toHaveLength(0);
  });
  it('Avalon sí', async () => {
    const { env, escritos } = entorno();
    const r = await aprobar(pedido({ texto: 'te amo', mes: '2027-01' }), env, sesion(AVALON));
    expect(r.status).toBe(200);
    expect(escritos[0]).toContain('te amo');
  });
});

describe('fotos privadas', () => {
  const fotos = { [claveFoto('h1', '2027-01')]: { household: 'h1', mes: '2027-01' } };
  it('se leen desde el propio hogar', async () => {
    const { env } = entorno(fotos);
    const r = await leerFoto(new Request('https://x'), env, sesion(ABRINAY), '2027-01');
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toContain('no-store');
  });
  it('no se leen desde otro hogar', async () => {
    const { env } = entorno(fotos);
    const r = await leerFoto(new Request('https://x'), env, sesion('otro', 'h2'), '2027-01');
    expect(r.status).toBe(404);
  });
});
