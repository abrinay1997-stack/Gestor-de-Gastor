-- Dos columnas nuevas. Aditiva: no se borra ni se reescribe ningún monto.
--
-- 1. La fecha de una corrección de saldo.
--
--    Hasta ahora una corrección valía desde el momento en que se tocaba el
--    botón (created_at). Pero lo que se corrige es «el banco decía X tal día»,
--    y ese día puede ser anterior. Con la fecha, el saldo corrido mete la
--    corrección en su lugar y cada renglón vuelve a coincidir con el estado de
--    cuenta del banco. Las que ya existen quedan con la fecha en que se hicieron,
--    que es lo que valían hasta hoy: ningún número cambia.
ALTER TABLE account_adjustment ADD COLUMN date INTEGER;
UPDATE account_adjustment SET date = created_at WHERE date IS NULL;

-- 2. Cuánto dura un presupuesto.
--
--    'evento'   hasta que lo cierren (un viaje, un video, una mudanza)
--    'mes'      un solo mes, el de `period`
--    'mensual'  se renueva cada mes
--    'anual'    se renueva cada año
--
--    Antes la duración salía de si tenía nombre: con nombre era evento, sin
--    nombre era de un mes. Se copia tal cual para que nada cambie al desplegar;
--    cambiarla es decisión de ellos, desde la app.
ALTER TABLE budget ADD COLUMN duracion TEXT;
UPDATE budget SET duracion = CASE WHEN name IS NOT NULL AND name <> '' THEN 'evento' ELSE 'mes' END
 WHERE duracion IS NULL;
