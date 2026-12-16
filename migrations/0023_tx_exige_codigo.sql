-- Ningún movimiento nuevo puede nacer sin código.
--
-- Entre septiembre y octubre de 2026 se guardaron movimientos sin código y el
-- relleno automático se quedó trabado (ver worker/codigo.ts). Para que no
-- vuelva a pasar en silencio, un alta sin código falla acá con un mensaje
-- claro en vez de dejar un movimiento sin nombre. Solo mira las altas: las
-- filas que ya existen no se tocan.
CREATE TRIGGER IF NOT EXISTS tx_exige_codigo
BEFORE INSERT ON tx
WHEN NEW.code IS NULL OR NEW.code = ''
BEGIN
  SELECT RAISE(ABORT, 'Un movimiento nuevo necesita su código');
END;
