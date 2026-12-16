/**
 * Lo del aniversario: apodo del mes, mensaje, borrador pendiente y foto.
 *
 * Se pide al servidor y se vuelve a pedir cuando el otro teléfono aprueba un
 * mensaje o sube una foto (evento 'setting:upsert' del tiempo real).
 */
import { useCallback, useEffect, useState } from 'react';
import { api, type Aniversario } from '../api/client.ts';
import { live } from '../api/live.ts';
import type { LiveEvent } from '@shared/types';

export function useAniversario(activo = true) {
  const [datos, setDatos] = useState<Aniversario | null>(null);
  const recargar = useCallback(async () => {
    try {
      setDatos(await api.aniversario());
    } catch {
      // Sin conexión: se queda con lo último.
    }
  }, []);

  useEffect(() => {
    if (!activo) return;
    void recargar();
    return live.al((ev: LiveEvent) => {
      if (ev.kind === 'setting:upsert' && ev.clave === 'aniversario') void recargar();
    });
  }, [activo, recargar]);

  return { datos, recargar };
}

/** Achica la foto en el teléfono: lado mayor 1280 px, WebP (o JPEG si no hay). */
export async function achicarFoto(archivo: File): Promise<Blob> {
  const bitmap = await createImageBitmap(archivo);
  const escala = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const lienzo = document.createElement('canvas');
  lienzo.width = Math.round(bitmap.width * escala);
  lienzo.height = Math.round(bitmap.height * escala);
  const ctx = lienzo.getContext('2d');
  if (!ctx) throw new Error('No se pudo procesar la imagen');
  ctx.drawImage(bitmap, 0, 0, lienzo.width, lienzo.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/webp', 0.85));
  if (blob && blob.type === 'image/webp') return blob;
  // Safari viejo no sabe escribir WebP y devuelve PNG: mejor JPEG, pesa menos.
  const jpeg = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/jpeg', 0.85));
  if (!jpeg) throw new Error('No se pudo procesar la imagen');
  return jpeg;
}
