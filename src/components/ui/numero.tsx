/**
 * Números que cuentan.
 *
 * Cuando cambia un monto (otro período, otro filtro, un movimiento nuevo) el
 * número no salta: recorre el camino del valor viejo al nuevo en un segundo,
 * casi todo en el primer tercio y frenando largo al final (ease-out expo), que
 * es lo que lo hace sentir suave y no mecánico. Al aparecer por
 * primera vez cuenta desde cero. Así se ve que el número se recalculó.
 *
 * Quien pidió menos movimiento en el sistema ve el valor final directo.
 */

import { useEffect, useRef, useState } from 'react';
import { formatMonto } from '@shared/money';

const DURACION = 1000;

const sinMovimiento = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** El valor que se muestra en cada cuadro mientras va hacia `valor`. */
export function useConteo(valor: number, duracion = DURACION): number {
  const [mostrado, setMostrado] = useState(() => (sinMovimiento() ? valor : 0));
  const actual = useRef(mostrado);

  useEffect(() => {
    if (sinMovimiento() || actual.current === valor) {
      actual.current = valor;
      setMostrado(valor);
      return;
    }
    // Si cambia a mitad de camino, sigue desde donde iba, no desde el viejo.
    const desde = actual.current;
    const inicio = performance.now();
    let cuadro = 0;
    const paso = (ahora: number) => {
      const t = Math.min((ahora - inicio) / duracion, 1);
      const suave = t === 1 ? 1 : 1 - 2 ** (-10 * t);
      const v = t === 1 ? valor : Math.round(desde + (valor - desde) * suave);
      actual.current = v;
      setMostrado(v);
      if (t < 1) cuadro = requestAnimationFrame(paso);
    };
    cuadro = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(cuadro);
  }, [valor, duracion]);

  return mostrado;
}

/** Un monto que cuenta hasta su valor. Se usa igual que `formatMonto`. */
export function MontoAnimado({ minor, moneda, compacto, signo }: {
  minor: number;
  moneda: string;
  compacto?: boolean;
  signo?: boolean;
}) {
  const v = useConteo(minor);
  return <>{formatMonto(v, moneda, { compacto, signo })}</>;
}

/** Un entero cualquiera (porcentajes, cantidades) que cuenta igual. */
export function NumeroAnimado({ valor, sufijo = '' }: { valor: number; sufijo?: string }) {
  const v = useConteo(valor);
  return <>{v}{sufijo}</>;
}
