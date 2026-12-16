-- Conexiones de otras IA por MCP (ver worker/mcp/ y docs/plan-mcp.md).
--
-- Los tokens y codigos se guardan como SHA-256, igual que las sesiones: si
-- alguien leyera la base, no podria usarlos.

-- Apps que se registraron solas (OAuth Dynamic Client Registration). Por si
-- solas no pueden nada: hace falta que una persona del hogar las apruebe.
CREATE TABLE mcp_cliente (
  id            TEXT PRIMARY KEY,
  nombre        TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,             -- JSON: lista de URLs exactas
  created_at    INTEGER NOT NULL
);

-- Codigos de autorizacion: un solo uso, 5 minutos.
CREATE TABLE mcp_codigo (
  hash           TEXT PRIMARY KEY,
  cliente_id     TEXT NOT NULL,
  member_id      TEXT NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  redirect_uri   TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  permisos       TEXT NOT NULL,            -- 'leer' | 'leer escribir' | 'leer escribir sensible'
  expires_at     INTEGER NOT NULL
);

-- Una conexion aprobada: una IA, en nombre de una persona, con permisos.
CREATE TABLE mcp_conexion (
  id            TEXT PRIMARY KEY,
  household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  member_id     TEXT NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  cliente_id    TEXT NOT NULL,
  cliente_nombre TEXT NOT NULL,
  permisos      TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  revoked_at    INTEGER
);
CREATE INDEX idx_mcp_conexion_hogar ON mcp_conexion(household_id, created_at);

-- Tokens de acceso (1 hora) y de renovacion (90 dias, se rotan al usarse).
CREATE TABLE mcp_token (
  hash        TEXT PRIMARY KEY,
  conexion_id TEXT NOT NULL REFERENCES mcp_conexion(id) ON DELETE CASCADE,
  tipo        TEXT NOT NULL CHECK (tipo IN ('acceso', 'renovar')),
  expires_at  INTEGER NOT NULL
);
CREATE INDEX idx_mcp_token_conexion ON mcp_token(conexion_id);

-- Todo lo que hizo cada IA: que herramienta, con que datos, si salio bien.
CREATE TABLE bitacora_ia (
  id           TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
  conexion_id  TEXT NOT NULL,
  member_id    TEXT NOT NULL,
  herramienta  TEXT NOT NULL,
  escritura    INTEGER NOT NULL DEFAULT 0,
  argumentos   TEXT,
  ok           INTEGER NOT NULL,
  detalle      TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_bitacora_ia_hogar ON bitacora_ia(household_id, created_at);
CREATE INDEX idx_bitacora_ia_conexion ON bitacora_ia(conexion_id, created_at);
