-- =====================================================================
-- ITIID Connect · 08_integridad_auditoria.sql
-- Dos cosas que viven en la propia base, sin depender de la API:
--
--   1. Integridad: dos restricciones EXCLUDE en citas. Son como un UNIQUE,
--      pero comparan rangos de tiempo: dos citas activas (pendiente o
--      confirmada) del mismo docente, o del mismo estudiante, no se pueden
--      encimar, aunque alguien las inserte a mano sin pasar por registrar_cita.
--
--   2. Auditoría: la tabla historial_citas y su trigger. Cada INSERT, UPDATE
--      o DELETE de una cita deja un renglón. No tiene llave foránea a
--      propósito: si la cita se borra, su historial se queda como prueba.
--
-- Se corre después de 06 (y de 07_api.sql si ya existe rol_api).
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid;

-- ---------------------------------------------------------------------
-- btree_gist deja mezclar "=" sobre enteros con "&&" sobre rangos en el
-- mismo índice GiST. En Supabase las extensiones van al esquema extensions.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
        CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
    ELSE
        CREATE EXTENSION IF NOT EXISTS btree_gist;
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 1) Restricciones EXCLUDE
--    tsrange(..., '[)') = incluye el inicio y no el fin: una cita de
--    10:00-10:30 y otra de 10:30-11:00 NO se enciman.
-- ---------------------------------------------------------------------
ALTER TABLE citas DROP CONSTRAINT IF EXISTS citas_docente_sin_traslape;
ALTER TABLE citas DROP CONSTRAINT IF EXISTS citas_estudiante_sin_traslape;

ALTER TABLE citas ADD CONSTRAINT citas_docente_sin_traslape
    EXCLUDE USING gist (
        id_docente WITH =,
        tsrange(fecha + hora_inicio, fecha + hora_fin, '[)') WITH &&
    )
    WHERE (estado IN ('pendiente', 'confirmada'));

ALTER TABLE citas ADD CONSTRAINT citas_estudiante_sin_traslape
    EXCLUDE USING gist (
        id_estudiante WITH =,
        tsrange(fecha + hora_inicio, fecha + hora_fin, '[)') WITH &&
    )
    WHERE (estado IN ('pendiente', 'confirmada'));

-- ---------------------------------------------------------------------
-- 2) Historial de cambios
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS historial_citas (
    id_historial   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_cita        INT         NOT NULL,            -- sin FK a propósito
    operacion      VARCHAR(6)  NOT NULL CHECK (operacion IN ('INSERT', 'UPDATE', 'DELETE')),
    estado_antes   VARCHAR(12),
    estado_despues VARCHAR(12),
    usuario_bd     NAME        NOT NULL,
    fecha          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_historial_cita ON historial_citas (id_cita, fecha);

-- SECURITY DEFINER: escribe en el historial aunque quien cambia la cita
-- (la API, un docente) no tenga permiso de escribir ahí.
-- usuario_bd: el usuario real que hizo el cambio. Dentro de SECURITY DEFINER
-- current_user es el dueño de la función, así que (igual que en
-- registrar_cita) se usa el rol activo o el usuario que inició sesión.
CREATE OR REPLACE FUNCTION fn_historial_citas()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
DECLARE
    v_usuario NAME := CASE WHEN current_setting('role') <> 'none'
                           THEN current_setting('role') ELSE session_user END;
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO historial_citas (id_cita, operacion, estado_despues, usuario_bd)
        VALUES (NEW.id_cita, TG_OP, NEW.estado, v_usuario);
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW IS DISTINCT FROM OLD THEN          -- un UPDATE que no cambia nada no se anota
            INSERT INTO historial_citas (id_cita, operacion, estado_antes, estado_despues, usuario_bd)
            VALUES (NEW.id_cita, TG_OP, OLD.estado, NEW.estado, v_usuario);
        END IF;
    ELSE
        INSERT INTO historial_citas (id_cita, operacion, estado_antes, usuario_bd)
        VALUES (OLD.id_cita, TG_OP, OLD.estado, v_usuario);
    END IF;
    RETURN NULL;                                  -- trigger AFTER: el valor no se usa
END;
$$;

DROP TRIGGER IF EXISTS trg_historial_citas ON citas;
CREATE TRIGGER trg_historial_citas
    AFTER INSERT OR UPDATE OR DELETE ON citas
    FOR EACH ROW EXECUTE FUNCTION fn_historial_citas();

-- ---------------------------------------------------------------------
-- Permisos: el historial solo se lee. Nadie de la aplicación puede
-- insertar, cambiar o borrar renglones (ni siquiera rol_admin).
-- El estudiante no lo ve.
-- ---------------------------------------------------------------------
REVOKE ALL ON historial_citas FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION fn_historial_citas() FROM PUBLIC;
GRANT SELECT ON historial_citas TO rol_admin, rol_docente, rol_consulta;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rol_api') THEN
        GRANT SELECT ON itiid.historial_citas TO rol_api;
    END IF;
END $$;

COMMIT;

-- ---------------------------------------------------------------------
-- Pruebas rápidas (selecciona un bloque a la vez; los ERROR son lo esperado)
-- ---------------------------------------------------------------------

-- a) Cita encimada insertada a mano (10:15-10:45 contra la de 10:00-10:30
--    del martes 1 de diciembre de MVRL).
--    Esperado: ERROR conflicting key value violates exclusion constraint "citas_docente_sin_traslape"
-- INSERT INTO itiid.citas (id_estudiante, id_docente, fecha, hora_inicio, hora_fin, motivo)
-- VALUES (4, 1, '2026-12-01', '10:15', '10:45', 'Prueba de traslape');

-- b) Una cita cancelada no cuenta: esto SÍ se guarda (y deja historial)
-- BEGIN;
-- INSERT INTO itiid.citas (id_estudiante, id_docente, fecha, hora_inicio, hora_fin, motivo, estado)
-- VALUES (4, 1, '2026-12-01', '10:15', '10:45', 'Cancelada no choca', 'cancelada');
-- SELECT * FROM itiid.historial_citas ORDER BY id_historial DESC LIMIT 1;
-- ROLLBACK;

-- c) Crear, cambiar y borrar una cita deja tres renglones (prueba P-11)
-- BEGIN;
-- SELECT itiid.registrar_cita('243702', 1, '2026-12-05', '09:00', '09:30', 'Prueba historial');
-- UPDATE itiid.citas SET estado = 'confirmada' WHERE motivo = 'Prueba historial';
-- DELETE FROM itiid.citas WHERE motivo = 'Prueba historial';
-- SELECT h.operacion, h.estado_antes, h.estado_despues, h.usuario_bd
-- FROM itiid.historial_citas h
-- WHERE h.id_cita = (SELECT max(id_cita) FROM itiid.historial_citas)
-- ORDER BY h.id_historial;
-- ROLLBACK;