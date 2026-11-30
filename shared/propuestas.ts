/**
 * Lo que el consejero puede proponer, y nada más.
 *
 * El consejero no toca la base: arma una propuesta validada (con ids reales,
 * no nombres) y el teléfono la dibuja como una tarjeta con «Sí». Recién ahí se
 * ejecuta, con las mismas acciones que usa la pantalla. Así no hay un segundo
 * camino para cambiar la plata que se pueda saltar las reglas de siempre.
 *
 * Viajan dentro del texto de la respuesta entre dos SEPARADOR (U+001E). Los
 * avisos de «estoy buscando…» viajan entre dos ESTADO (U+001F) y la pantalla
 * los muestra solo mientras no llegó el texto siguiente.
 */

export const SEPARADOR = '\u001e';
export const ESTADO = '\u001f';

export interface DatosMovimiento {
  type: number;
  amountMinor: number;
  accountId: string;
  /** Solo en una transferencia. */
  destAccountId?: string | null;
  categoryId: string | null;
  description: string;
  date: number;
}

export interface DatosHabitual {
  name: string;
  type: number;
  amountMinor: number;
  accountId: string;
  categoryId: string | null;
  frequency: string;
  dayOfMonth: number | null;
  dayOfMonth2: number | null;
  dayOfWeek: number | null;
  monthOfYear: number | null;
}

export type Propuesta = {
  resumen: string;
  /** Borrar o cambiar algo que ya existe: el botón va en rojo. */
  peligro?: boolean;
  estado?: 'hecho' | 'no' | 'vencida';
} & (
  | { tipo: 'movimiento'; datos: DatosMovimiento }
  | { tipo: 'editar'; txId: string; cambios: Partial<Pick<DatosMovimiento, 'amountMinor' | 'description' | 'date' | 'categoryId' | 'accountId'>> }
  | { tipo: 'borrar'; txId: string }
  | { tipo: 'confirmar'; txId: string }
  | { tipo: 'traspaso'; fromJarId: string; toJarId: string; amountMinor: number }
  | { tipo: 'saldo'; accountId: string; saldoMinor: number }
  | { tipo: 'pagado'; recurringId: string; ciclo: 'pendiente' | 'proximo' }
  | { tipo: 'desmarcar'; recurringId: string; txId: string }
  | { tipo: 'habitual'; datos: DatosHabitual }
);

/** Saca del texto las propuestas y los estados: lo que queda es la charla. */
export function soloTexto(texto: string): string {
  return texto
    .split(SEPARADOR).filter((_, i) => i % 2 === 0).join('')
    .split(ESTADO).filter((_, i) => i % 2 === 0).join('');
}
