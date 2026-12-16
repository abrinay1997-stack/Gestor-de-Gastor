/**
 * El aniversario de la pareja: el 23 de cada mes.
 *
 * Reglas puras, sin base ni red, para poder probarlas: qué apodo toca cada
 * mes y qué mensaje ve cada uno. Los apodos y quién aprueba los mensajes NO
 * están acá: viven en la base de cada hogar (el repositorio es público).
 */

/** El mensaje que se muestra el 23 si nadie aprobó uno. */
export const MENSAJE_RESPALDO = 'Feliz aniversario, mi amor ❤️';

/** Desde cuándo rotan los apodos: diciembre de 2026 es el primero. */
const INICIO = { anio: 2026, mes: 12 };

/** «2027-03» → meses desde diciembre de 2026 (puede ser negativo). */
export function mesesDesdeInicio(mes: string): number {
  const [a, m] = mes.split('-').map(Number);
  return (a - INICIO.anio) * 12 + (m - INICIO.mes);
}

/**
 * El apodo de este mes y los demás. Cada 23 sale otro: el índice es los
 * meses transcurridos módulo la cantidad de apodos.
 */
export function apodoDelMes(apodos: string[], mes: string): { apodo: string | null; otros: string[] } {
  if (apodos.length === 0) return { apodo: null, otros: [] };
  const n = apodos.length;
  const i = ((mesesDesdeInicio(mes) % n) + n) % n;
  return { apodo: apodos[i], otros: apodos.filter((_, j) => j !== i) };
}

export interface FilaMensaje {
  mes: string;
  texto: string;
  estado: 'borrador' | 'aprobado';
}

export interface VistaMensaje {
  /** Lo que se muestra en la tarjeta del 23 (aprobado o el de respaldo). */
  mensaje: string | null;
  /** Si el mensaje es el de respaldo porque no hay uno aprobado. */
  respaldo: boolean;
  /** Solo para quien aprueba: el borrador pendiente de este mes. */
  borrador: { texto: string } | null;
}

/**
 * Qué mensaje ve una persona.
 *
 * - Quien aprueba ve el borrador pendiente (para revisarlo) y el aprobado.
 * - El otro no ve nada antes del 23: es sorpresa. El 23 ve el aprobado o, si
 *   no hay, el de respaldo. Nunca ve un borrador ni un texto sin aprobar.
 */
export function vistaMensaje(
  fila: FilaMensaje | null, esAprobador: boolean, diaPanama: number,
): VistaMensaje {
  const aprobado = fila?.estado === 'aprobado' ? fila.texto : null;
  const borrador = esAprobador && fila?.estado === 'borrador' ? { texto: fila.texto } : null;
  if (diaPanama === 23) {
    return { mensaje: aprobado ?? MENSAJE_RESPALDO, respaldo: !aprobado, borrador };
  }
  return { mensaje: esAprobador ? aprobado : null, respaldo: false, borrador };
}
