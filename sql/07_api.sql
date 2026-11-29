-- =====================================================================
-- ITIID Connect · 07_api.sql
-- Lo que necesita la API (Node.js en Railway) dentro de la base:
--   - agenda_docente(id, fecha): clases y citas activas de un docente en
--     un día, juntas (UNION ALL). Es la "línea del día" de la página.
--   - vw_resumen_citas: cuántas citas hay en cada estado.
--   - rol_api y el usuario api_itiid, con el mínimo de permisos.
--
-- La API NO entra como postgres. api_itiid puede:
--   leer catálogos y citas, crear citas SOLO con registrar_cita,
--   cambiar estado y observaciones, y borrar citas.
-- No puede: cambiar fecha u hora de una cita, ver correos de
-- estudiantes, ni tocar docentes o reportes.
--
-- IMPORTANTE: api_itiid se crea SIN contraseña. Pónsela a mano en el
-- SQL Editor (no la subas a GitHub):
--   ALTER ROLE api_itiid PASSWORD 'tu_clave';
-- Se corre después de 06 y antes de 08.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid;

-- ---------------------------------------------------------------------
-- agenda_docente: qué horas tiene ocupadas un docente en una fecha.
-- Es pública (la ve cualquier estudiante), por eso de las citas solo
-- regresa la hora, nunca quién la pidió ni para qué.
-- SECURITY DEFINER para que cuente TODAS las citas, no solo las que la
-- RLS deja ver a quien la llama.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION agenda_docente(p_id_docente INT, p_fecha DATE)
RETURNS TABLE (tipo TEXT, hora_inicio TIME, hora_fin TIME, detalle TEXT)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    SELECT 'clase', h.hora_inicio, h.hora_fin,
           m.nombre || ' (' || g.nombre_grupo || CASE WHEN g.carrera <> 'ITIID'
                                                      THEN ' ' || g.carrera ELSE '' END || ')'
    FROM horarios h
    JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
    JOIN periodos pe    ON pe.id_periodo   = a.id_periodo
    JOIN materias m     ON m.id_materia    = a.id_materia
    JOIN grupos g       ON g.id_grupo      = a.id_grupo
    WHERE a.id_docente = p_id_docente
      AND p_fecha BETWEEN pe.fecha_inicio AND pe.fecha_fin
      AND h.dia = EXTRACT(ISODOW FROM p_fecha)
    UNION ALL
    SELECT 'cita', c.hora_inicio, c.hora_fin, 'Ocupado'
    FROM citas c
    WHERE c.id_docente = p_id_docente
      AND c.fecha = p_fecha
      AND c.estado IN ('pendiente', 'confirmada')
    ORDER BY 2, 3;
$$;

-- ---------------------------------------------------------------------
-- Resumen de citas por estado (GET /api/resumen). Solo números.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_resumen_citas AS
SELECT e.estado, COUNT(c.id_cita) AS total
FROM (VALUES (1, 'pendiente'), (2, 'confirmada'), (3, 'atendida'), (4, 'cancelada'))
     AS e (orden, estado)
LEFT JOIN citas c ON c.estado = e.estado
GROUP BY e.orden, e.estado
ORDER BY e.orden;

-- ---------------------------------------------------------------------
-- Vistas que usa la API (se actualizan, no se borran)
--   vw_citas: se le agregan al final id_docente, hora_inicio y hora_fin
--             para que la API pueda filtrar por docente y ordenar por hora.
--             (CREATE OR REPLACE VIEW solo deja agregar columnas al final.)
--   vw_carga_docente: el grupo ahora dice la carrera cuando no es ITIID
--             (hay un 7A de ITIID, otro de IN y otro de IAS).
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_citas WITH (security_invoker = true) AS
SELECT c.id_cita,
       c.fecha,
       to_char(c.hora_inicio, 'HH24:MI') || '-' || to_char(c.hora_fin, 'HH24:MI') AS horario,
       d.nombre || ' ' || d.apellidos  AS docente,
       e.matricula,
       e.nombre || ' ' || e.apellidos  AS estudiante,
       c.motivo,
       c.estado,
       c.observaciones,
       c.id_docente,
       c.hora_inicio,
       c.hora_fin
FROM citas c
JOIN docentes d    ON d.id_docente    = c.id_docente
JOIN estudiantes e ON e.id_estudiante = c.id_estudiante;

CREATE OR REPLACE VIEW vw_carga_docente AS
SELECT d.id_docente,
       d.nombre || ' ' || d.apellidos AS docente,
       m.nombre                       AS materia,
       (g.nombre_grupo || CASE WHEN g.carrera <> 'ITIID' THEN ' ' || g.carrera ELSE '' END)::VARCHAR(10) AS grupo,
       (ARRAY['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])[h.dia] AS dia,
       to_char(h.hora_inicio, 'HH24:MI') || '-' || to_char(h.hora_fin, 'HH24:MI') AS horario,
       h.aula,
       h.dia AS num_dia,
       h.hora_inicio
FROM asignaciones a
JOIN docentes d ON d.id_docente = a.id_docente
JOIN materias m ON m.id_materia = a.id_materia
JOIN grupos   g ON g.id_grupo   = a.id_grupo
JOIN periodos p ON p.id_periodo = a.id_periodo AND p.estado = 'activo'
JOIN horarios h ON h.id_asignacion = a.id_asignacion;

-- ---------------------------------------------------------------------
-- Rol y usuario de la API
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rol_api') THEN
        CREATE ROLE rol_api NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_itiid') THEN
        CREATE ROLE api_itiid LOGIN;             -- sin contraseña: se pone a mano
    END IF;
END $$;

GRANT rol_api TO api_itiid;

-- Máximo 30 conexiones y 8 segundos por consulta
ALTER ROLE api_itiid CONNECTION LIMIT 30;
ALTER ROLE api_itiid SET statement_timeout = '8s';
ALTER ROLE api_itiid SET search_path = itiid;

GRANT USAGE ON SCHEMA itiid TO rol_api;

-- Catálogos: solo lectura
GRANT SELECT ON docentes, materias, grupos, periodos, asignaciones, horarios TO rol_api;
GRANT SELECT ON vw_carga_docente, vw_resumen_citas TO rol_api;

-- Estudiantes: todo menos el correo (vw_citas necesita estas columnas)
GRANT SELECT (id_estudiante, matricula, nombre, apellidos, estado) ON estudiantes TO rol_api;

-- Citas: leer, cambiar estado/observaciones y borrar. Crear solo con la función.
GRANT SELECT ON citas, vw_citas TO rol_api;
GRANT UPDATE (estado, observaciones) ON citas TO rol_api;
GRANT DELETE ON citas TO rol_api;

GRANT EXECUTE ON FUNCTION registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR) TO rol_api;
GRANT EXECUTE ON FUNCTION proximo(INT) TO rol_api;

-- agenda_docente la puede usar cualquiera de la aplicación
REVOKE EXECUTE ON FUNCTION agenda_docente(INT, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agenda_docente(INT, DATE)
    TO rol_api, rol_admin, rol_docente, rol_estudiante, rol_consulta;
GRANT SELECT ON vw_resumen_citas TO rol_admin, rol_docente, rol_estudiante, rol_consulta;

-- RLS: la API atiende a todos, así que ve todas las citas.
-- (Quién puede ver qué lo decide la API: las rutas de docente piden clave
--  y GET /api/citas sin clave exige la matrícula.)
DROP POLICY IF EXISTS citas_api ON citas;
CREATE POLICY citas_api ON citas
    FOR ALL TO rol_api USING (true) WITH CHECK (true);

COMMIT;

-- ---------------------------------------------------------------------
-- Pruebas rápidas (un bloque a la vez; los ERROR son lo esperado)
-- ---------------------------------------------------------------------
-- GRANT api_itiid TO CURRENT_USER;    -- solo la primera vez, para usar SET ROLE
--
-- SET ROLE api_itiid;
-- SELECT * FROM itiid.agenda_docente(1, '2026-12-01');           -- clases + citas del día
-- SELECT * FROM itiid.vw_resumen_citas;
-- SELECT correo FROM itiid.estudiantes;                          -- ERROR: permission denied
-- UPDATE itiid.citas SET fecha = '2026-12-24' WHERE id_cita = 1; -- ERROR: permission denied
-- SELECT * FROM itiid.reportes;                                  -- ERROR: permission denied
-- RESET ROLE;