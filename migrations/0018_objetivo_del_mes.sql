-- Conciliar, objetivo del mes y misiones.
--
-- Una conciliacion es la constancia de que ya registraron todo y las cuentas
-- cuadran con el banco. Sin una este mes no se arma el plan: proponer mover
-- jarras sobre numeros que no estan al dia es adivinar.

CREATE TABLE conciliacion (
  id            TEXT PRIMARY KEY,
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  mes           TEXT NOT NULL,
  member_id     TEXT NOT NULL,
  -- Saldo de cada cuenta en ese momento: [{id, nombre, saldoMinor}].
  saldos        TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX conciliacion_mes ON conciliacion (household_id, mes, created_at);

-- El objetivo de cada mes, y el plan que el consejero armo para cumplirlo.
CREATE TABLE objetivo_mes (
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  mes           TEXT NOT NULL,
  tipo          TEXT NOT NULL,
  detalle       TEXT,
  meta_minor    INTEGER,
  member_id     TEXT NOT NULL,
  -- JSON: {resumen, traspasos:[{desdeId, haciaId, montoMinor, motivo, aplicado}]}
  plan          TEXT,
  plan_at       INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (household_id, mes)
);

-- Las misiones para cumplir el objetivo. tipo: tope (no pasar de meta en una
-- categoria), jarra (llevar una jarra a meta) o accion (algo que se hace).
CREATE TABLE mision (
  id            TEXT PRIMARY KEY,
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  mes           TEXT NOT NULL,
  titulo        TEXT NOT NULL,
  detalle       TEXT,
  tipo          TEXT NOT NULL,
  category_id   TEXT,
  jar_id        TEXT,
  meta_minor    INTEGER,
  estado        TEXT NOT NULL DEFAULT 'activa',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX mision_mes ON mision (household_id, mes);
