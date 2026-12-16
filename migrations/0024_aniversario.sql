-- El aniversario de la pareja: el 23 de cada mes. Aditiva.
--
-- Los apodos y quién aprueba los mensajes van en la base y no en el código:
-- el repositorio es público. Se cargan una vez por hogar.

-- Quién aprueba el mensaje de cada mes. Sin fila, nadie: no se genera nada.
CREATE TABLE IF NOT EXISTS aniversario_config (
  household_id TEXT PRIMARY KEY REFERENCES household(id),
  aprobador_id TEXT NOT NULL REFERENCES member(id)
);

-- Los apodos con que la app saluda a cada persona (los que le puso la otra),
-- como arreglo JSON de textos. Rotan uno por mes.
CREATE TABLE IF NOT EXISTS aniversario_apodo (
  household_id TEXT NOT NULL REFERENCES household(id),
  member_id TEXT NOT NULL REFERENCES member(id),
  apodos TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (household_id, member_id)
);

-- Un mensaje por mes: lo propone el consejero como borrador y queda
-- aprobado solo cuando lo aprueba quien corresponde. Es también el historial.
CREATE TABLE IF NOT EXISTS aniversario_mensaje (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES household(id),
  mes TEXT NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL CHECK (estado IN ('borrador', 'aprobado')),
  propuesto_at INTEGER NOT NULL,
  aprobado_at INTEGER,
  aprobado_por TEXT REFERENCES member(id),
  UNIQUE (household_id, mes)
);

-- Una foto por mes. El archivo vive en el bucket privado de R2; acá solo
-- dónde está y quién la subió.
CREATE TABLE IF NOT EXISTS aniversario_foto (
  household_id TEXT NOT NULL REFERENCES household(id),
  mes TEXT NOT NULL,
  clave_r2 TEXT NOT NULL,
  subida_por TEXT REFERENCES member(id),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (household_id, mes)
);
