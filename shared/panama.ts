/**
 * La fecha y la hora en Panamá, sin importar dónde esté el teléfono o el
 * servidor. La usan el tema (src/temas) y el aniversario (worker).
 *
 * Las temporadas (navideño, aniversario) empiezan y terminan a medianoche de
 * Panamá: si alguien viaja o tiene el reloj en otra zona, el tema cambia a la
 * misma hora que en casa. Panamá no tiene horario de verano, pero igual se
 * pregunta a Intl en vez de restar cinco horas a mano.
 */

export const ZONA = 'America/Panama';

export interface FechaPanama {
  anio: number;
  /** 1 a 12. */
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

const formato = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA,
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric',
  hourCycle: 'h23',
});

export function hoyEnPanama(ahora: Date = new Date()): FechaPanama {
  const p: Record<string, number> = {};
  for (const { type, value } of formato.formatToParts(ahora)) {
    if (type !== 'literal') p[type] = Number(value);
  }
  return { anio: p.year, mes: p.month, dia: p.day, hora: p.hour % 24, minuto: p.minute, segundo: p.second };
}

/** Milisegundos que faltan para la próxima medianoche de Panamá. */
export function msHastaMedianoche(ahora: Date = new Date()): number {
  const f = hoyEnPanama(ahora);
  const pasado = ((f.hora * 60 + f.minuto) * 60 + f.segundo) * 1000 + ahora.getMilliseconds();
  return 24 * 60 * 60 * 1000 - pasado;
}

/** «2026-12» para el mes en curso en Panamá. */
export function mesPanama(f: FechaPanama): string {
  return `${f.anio}-${String(f.mes).padStart(2, '0')}`;
}
