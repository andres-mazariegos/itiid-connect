-- =====================================================================
-- ITIID Connect · 09_bitacora_postgres_opcional.sql
-- OPCIONAL. La bitácora de peticiones vive en MongoDB Atlas
-- (nosql/bitacora.mongodb.js). Este script solo hace falta si se corre
-- la API SIN la variable MONGODB_URI (por ejemplo, para probar en la
-- compu sin Atlas): entonces la API guarda la bitácora en esta tabla.
-- Se corre después de 07_api.sql.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid;

CREATE TABLE IF NOT EXISTS bitacora_api (
    id_registro  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    id_peticion  UUID          NOT NULL,
    metodo       VARCHAR(8)    NOT NULL,
    ruta         VARCHAR(200)  NOT NULL,
    estado_http  SMALLINT      NOT NULL CHECK (estado_http BETWEEN 100 AND 599),
    duracion_ms  NUMERIC(10,2) NOT NULL CHECK (duracion_ms >= 0),
    ip           VARCHAR(64),
    agente       VARCHAR(200)
);
CREATE INDEX IF NOT EXISTS idx_bitacora_fecha ON bitacora_api (fecha DESC);

-- La API solo escribe y lee; no puede cambiar ni borrar registros
GRANT INSERT, SELECT ON bitacora_api TO rol_api;
GRANT SELECT ON bitacora_api TO rol_admin, rol_consulta;

COMMIT;
