/**
 * Los temas de la app, en un solo lugar.
 *
 * Agregar un tema es agregarlo acá (y a TEMAS en shared/types.ts, que es lo
 * que el servidor acepta) y escribir su CSS en src/temas/. Los de temporada
 * se ponen solos en sus fechas, encima de lo que cada uno eligió, y no se
 * pueden apagar. Fuera de su fecha se pueden elegir a mano para verlos.
 */
import type { Tema } from '@shared/types';
import type { FechaPanama } from './fechas.ts';

export interface DefTema {
  id: Tema;
  nombre: string;
  /** Un ícono de la app o, si empieza con un emoji, ese emoji. */
  icono: string;
  emoji?: string;
  /** Sobre qué modo está hecho. 'auto' sigue al teléfono. */
  base: 'claro' | 'oscuro' | 'auto';
  /** De temporada: se pone solo en sus fechas. */
  temporada?: {
    /** Si está en su fecha, en hora de Panamá. */
    activo: (f: FechaPanama) => boolean;
    /** Más alto gana si dos coinciden. */
    prioridad: number;
    /** Hasta cuándo, para explicarlo en Ajustes. */
    hasta: (f: FechaPanama) => string;
  };
  /** Nadie lo puede elegir: solo se pone en su fecha (el aniversario). */
  oculto?: boolean;
}

/** El 23 de cada mes, todo el día. */
export function esAniversario(f: FechaPanama): boolean {
  return f.dia === 23;
}

/** Desde las 00:00 del 24 de diciembre hasta las 00:00 del 1 de enero. */
export function esNavidad(f: FechaPanama): boolean {
  return f.mes === 12 && f.dia >= 24;
}

export const REGISTRO: DefTema[] = [
  { id: 'auto', nombre: 'Automático', icono: 'sun-moon', base: 'auto' },
  { id: 'claro', nombre: 'Claro', icono: 'sun', base: 'claro' },
  { id: 'oscuro', nombre: 'Oscuro', icono: 'moon', base: 'oscuro' },
  {
    id: 'navidad', nombre: 'Navideño', icono: 'tree-pine', emoji: '🎄', base: 'claro',
    temporada: { activo: esNavidad, prioridad: 10, hasta: () => 'hasta el 1 de enero' },
  },
  {
    id: 'aniversario', nombre: 'Aniversario', icono: 'heart', emoji: '❤️', base: 'claro', oculto: true,
    temporada: { activo: esAniversario, prioridad: 20, hasta: () => 'hoy, día 23' },
  },
];

export const DEF: Record<Tema, DefTema> = Object.fromEntries(REGISTRO.map((t) => [t.id, t])) as Record<Tema, DefTema>;

export interface Efectivo {
  tema: Tema;
  /** Por qué se ve: lo puso la fecha o lo eligió la persona. */
  motivo: 'temporada' | 'elegido';
}

/**
 * Qué tema se ve. Función pura: la fecha entra ya en hora de Panamá.
 *
 * Prioridad: aniversario (el 23) > navideño (24 al 31 de diciembre) > lo
 * elegido. Lo elegido puede ser también un tema de temporada fuera de fecha.
 */
export function temaEfectivo(preferencia: Tema, f: FechaPanama): Efectivo {
  const enFecha = REGISTRO
    .filter((t) => t.temporada?.activo(f))
    .sort((a, b) => b.temporada!.prioridad - a.temporada!.prioridad);
  if (enFecha.length) return { tema: enFecha[0].id, motivo: 'temporada' };
  return { tema: DEF[preferencia] && !DEF[preferencia].oculto ? preferencia : 'auto', motivo: 'elegido' };
}

/** «Navideño · automático hasta el 1 de enero», o solo el nombre. */
export function explicacion(e: Efectivo, f: FechaPanama): string {
  const d = DEF[e.tema];
  if (e.motivo === 'temporada' && d.temporada) return `${d.nombre} · automático ${d.temporada.hasta(f)}`;
  return d.nombre;
}
