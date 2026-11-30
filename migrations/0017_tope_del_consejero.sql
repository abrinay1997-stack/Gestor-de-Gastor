-- Cuantas preguntas le hicieron al consejero cada dia, por hogar. Es el tope
-- que evita que un error o un telefono olvidado repitiendo se vuelva una
-- factura sorpresa. Una fila por dia; no guarda que se pregunto.
CREATE TABLE uso_consejero (
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  dia           TEXT NOT NULL,
  preguntas     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (household_id, dia)
);
