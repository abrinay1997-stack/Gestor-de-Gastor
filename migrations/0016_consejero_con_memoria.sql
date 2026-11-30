-- El consejero deja de empezar de cero cada vez.
--
-- Cuatro tablas, todas del hogar y ninguna toca la plata:
--
--   nota_consejero          lo que le pidieron recordar: acuerdos entre los
--                           dos y metas. Va en el contexto de cada pregunta.
--   conversacion_consejero  las conversaciones, de cada persona, para
--                           retomarlas otro dia.
--   consejo_generado        lo que el consejero escribio solo: el consejo de la
--                           semana y el comentario del cierre de cada mes. Se
--                           guarda para no pagar dos veces por el mismo texto.
--   aviso_descartado        los avisos que alguno marco como «esta bien asi»,
--                           para que no vuelvan a aparecer en ningun telefono.

CREATE TABLE nota_consejero (
  id            TEXT PRIMARY KEY,
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  tipo          TEXT NOT NULL CHECK (tipo IN ('acuerdo','meta')),
  texto         TEXT NOT NULL,
  created_by    TEXT REFERENCES member(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_nota_consejero_hogar ON nota_consejero(household_id, created_at);

CREATE TABLE conversacion_consejero (
  id            TEXT PRIMARY KEY,
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  member_id     TEXT NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  titulo        TEXT NOT NULL,
  -- [{ "rol": "yo" | "claude", "texto": "..." }]
  mensajes      TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_conversacion_persona ON conversacion_consejero(member_id, updated_at DESC);

CREATE TABLE consejo_generado (
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  -- 'semana:2026-W48' o 'cierre:2026-11'
  clave         TEXT NOT NULL,
  texto         TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (household_id, clave)
);

CREATE TABLE aviso_descartado (
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  clave         TEXT NOT NULL,
  member_id     TEXT REFERENCES member(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (household_id, clave)
);

-- La tarjeta nueva del consejero en el Inicio. Quien ya ordeno su Inicio a
-- mano no la veria nunca (su lista guardada no la conoce), asi que se agrega
-- una vez, debajo del balance del mes. Si despues la quitan, queda quitada.
UPDATE member
   SET home_layout = replace(home_layout, '"resumen",', '"resumen","consejero",')
 WHERE home_layout LIKE '%"resumen",%'
   AND home_layout NOT LIKE '%"consejero"%';
