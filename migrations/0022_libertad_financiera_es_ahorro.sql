-- «Libertad financiera» es ahorro, no plata para gastar.
--
-- La 0021 la marcó para gastar junto con Necesidades, Diversión, Donaciones
-- y Educación. Así se sumaba en «cuánto pueden gastar por día» y en «si
-- llega la plata al cobro», como si se pudiera gastar. Solo se cambia esa
-- marca, en la jarra de la economía Familia; ningún monto se toca.
UPDATE jar SET para_gastar = 0
 WHERE name = 'Libertad financiera'
   AND entity_id IN (SELECT id FROM entity WHERE name = 'Familia');
