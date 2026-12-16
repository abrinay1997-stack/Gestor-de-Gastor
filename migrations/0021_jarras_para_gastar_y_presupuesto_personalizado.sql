-- Dos cosas nuevas. Aditiva: no se borra ni se reescribe ningún monto.
--
-- 1. Qué jarras son para gastar.
--
--    Casi nada de lo que tienen es para gastárselo: los ahorros, la
--    publicidad, los impuestos y las herramientas ya tienen destino. Las
--    cuentas de «cuánto pueden gastar por día» y «si llega la plata al
--    salario» solo deben contar las jarras que sí son para gastar. Se marcan
--    las cinco que la pareja dijo; cambiarlo es un interruptor en el editor
--    de jarras.
ALTER TABLE jar ADD COLUMN para_gastar INTEGER NOT NULL DEFAULT 0;
UPDATE jar SET para_gastar = 1
 WHERE name IN ('Necesidades', 'Diversión', 'Donaciones', 'Educación', 'Libertad financiera');

-- 2. Presupuestos con fechas elegidas: desde y hasta (epoch ms), solo para
--    la duración 'personalizado'.
ALTER TABLE budget ADD COLUMN desde INTEGER;
ALTER TABLE budget ADD COLUMN hasta INTEGER;
