-- =====================================================================
-- ITIID Connect · 10_identificacion_calendario.sql
-- Parte 1 de la versión final (10 → 11 → 12 → 13).
--
-- Qué agrega:
--   1. grupos.id_tutor .......... cada grupo tiene un docente tutor.
--   2. citas.tipo ............... asesoria | tutoria | revision_calificacion
--   3. Los tres cuatrimestres del Calendario Escolar 2026-2027 de la
--      UP Chiapas en la tabla periodos.
--   4. calendario_escolar ....... cada evento del calendario oficial como
--      un RANGO de fechas (daterange), con una restricción EXCLUDE que
--      impide cargar dos veces el mismo evento encimado.
--   5. Funciones de calendario: periodo_de(fecha), dia_bloqueado(fecha)
--      y fin_de_cuatrimestre(fecha).
--   6. docentes_de_estudiante(): los docentes que le dan clase al grupo
--      del estudiante en el periodo activo, más su tutor.
--
-- Se corre DESPUÉS de 06, 07 y 08. El nombre real de la tutora NO va
-- aquí (repositorio público); va en nombres_docentes_privado.sql.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid, extensions, public;

-- ---------------------------------------------------------------------
-- 1) Tutor del grupo
-- ---------------------------------------------------------------------
ALTER TABLE grupos ADD COLUMN IF NOT EXISTS id_tutor INT REFERENCES docentes (id_docente);
CREATE INDEX IF NOT EXISTS idx_grupos_tutor ON grupos (id_tutor);

INSERT INTO docentes (clave_docente, nombre, apellidos, correo, especialidad)
SELECT 'TUT7C', 'Docente', 'TUT7C', 'tut7c@ejemplo.upchiapas.edu.mx', 'Tutoría académica'
WHERE NOT EXISTS (SELECT 1 FROM docentes WHERE clave_docente = 'TUT7C');

UPDATE grupos
SET id_tutor = (SELECT id_docente FROM docentes WHERE clave_docente = 'TUT7C')
WHERE nombre_grupo = '7C' AND carrera = 'ITIID';

-- El aula de 7C según el horario de SIAUP
UPDATE horarios h SET aula = 'A209-UD1'
FROM asignaciones a JOIN grupos g ON g.id_grupo = a.id_grupo
WHERE h.id_asignacion = a.id_asignacion
  AND g.nombre_grupo = '7C' AND g.carrera = 'ITIID';

-- ---------------------------------------------------------------------
-- 2) Tipo de cita
-- ---------------------------------------------------------------------
ALTER TABLE citas ADD COLUMN IF NOT EXISTS tipo VARCHAR(25) NOT NULL DEFAULT 'asesoria';
ALTER TABLE citas DROP CONSTRAINT IF EXISTS citas_tipo_valido;
ALTER TABLE citas ADD CONSTRAINT citas_tipo_valido
    CHECK (tipo IN ('asesoria', 'tutoria', 'revision_calificacion'));

-- ---------------------------------------------------------------------
-- 3) Cuatrimestres del Calendario Escolar 2026-2027
--    El de agosto termina el 15 de diciembre (fin de cuatrimestre), no
--    el 18 como en la primera versión.
-- ---------------------------------------------------------------------
UPDATE periodos SET fecha_fin = '2026-12-15'
WHERE nombre = 'Agosto-Diciembre 2026';

INSERT INTO periodos (nombre, fecha_inicio, fecha_fin, estado) VALUES
    ('Enero-Abril 2027', '2027-01-04', '2027-04-30', 'planeado'),
    ('Mayo-Agosto 2027', '2027-05-03', '2027-08-13', 'planeado')
ON CONFLICT (nombre) DO NOTHING;

-- ---------------------------------------------------------------------
-- 4) Calendario escolar como rangos de fechas
--    daterange '[2026-12-21,2027-01-02)' = del 21 de diciembre al 1 de
--    enero (el corchete incluye, el paréntesis no).
-- ---------------------------------------------------------------------
DROP TABLE IF EXISTS fechas_academicas CASCADE;   -- tabla de la versión anterior

CREATE TABLE IF NOT EXISTS calendario_escolar (
    id_evento    INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo         VARCHAR(30) NOT NULL CHECK (tipo IN (
                     'inicio_cuatrimestre', 'fin_cuatrimestre', 'suspension',
                     'vacaciones', 'evaluacion_docente', 'estancias_industriales',
                     'reinscripciones', 'actualizacion_docente', 'proceso_admision',
                     'publicacion_convocatoria', 'concluye_preuniversitario')),
    dias         DATERANGE   NOT NULL CHECK (NOT isempty(dias)),
    descripcion  VARCHAR(120) NOT NULL CHECK (btrim(descripcion) <> ''),
    -- Solo las suspensiones y las vacaciones impiden pedir citas
    bloquea_citas BOOLEAN GENERATED ALWAYS AS (tipo IN ('suspension', 'vacaciones')) STORED,
    -- Un mismo tipo de evento no se puede cargar dos veces encimado
    CONSTRAINT calendario_sin_duplicados EXCLUDE USING gist (tipo WITH =, dias WITH &&)
);

CREATE INDEX IF NOT EXISTS idx_calendario_dias ON calendario_escolar USING gist (dias);

-- Fuente: Calendario Escolar 2026-2027, Universidad Politécnica de Chiapas.
TRUNCATE calendario_escolar;
INSERT INTO calendario_escolar (tipo, dias, descripcion) VALUES
    -- Cuatrimestre septiembre-diciembre 2026
    ('inicio_cuatrimestre',       '[2026-08-31,2026-08-31]', 'Inicio de cuatrimestre'),
    ('suspension',                '[2026-09-16,2026-09-16]', 'Suspensión de labores'),
    ('suspension',                '[2026-11-16,2026-11-16]', 'Suspensión de labores'),
    ('concluye_preuniversitario', '[2026-11-27,2026-11-27]', 'Concluye preuniversitario'),
    ('evaluacion_docente',        '[2026-11-30,2026-12-04]', 'Evaluación docente'),
    ('estancias_industriales',    '[2026-12-07,2026-12-14]', 'Estancias industriales'),
    ('fin_cuatrimestre',          '[2026-12-15,2026-12-15]', 'Fin de cuatrimestre: calificaciones en SIAUP'),
    ('estancias_industriales',    '[2026-12-16,2026-12-17]', 'Estancias industriales'),
    ('reinscripciones',           '[2026-12-18,2026-12-18]', 'Reinscripciones'),
    ('vacaciones',                '[2026-12-21,2027-01-01]', 'Vacaciones'),
    -- Cuatrimestre enero-abril 2027
    ('inicio_cuatrimestre',       '[2027-01-04,2027-01-04]', 'Inicio de cuatrimestre'),
    ('suspension',                '[2027-02-01,2027-02-01]', 'Suspensión de labores'),
    ('publicacion_convocatoria',  '[2027-02-08,2027-02-08]', 'Publicación de convocatoria'),
    ('suspension',                '[2027-03-15,2027-03-15]', 'Suspensión de labores'),
    ('vacaciones',                '[2027-03-25,2027-04-02]', 'Vacaciones'),
    ('evaluacion_docente',        '[2027-04-12,2027-04-16]', 'Evaluación docente'),
    ('fin_cuatrimestre',          '[2027-04-30,2027-04-30]', 'Fin de cuatrimestre: calificaciones en SIAUP'),
    ('reinscripciones',           '[2027-04-30,2027-04-30]', 'Reinscripciones'),
    -- Cuatrimestre mayo-agosto 2027
    ('inicio_cuatrimestre',       '[2027-05-03,2027-05-03]', 'Inicio de cuatrimestre'),
    ('suspension',                '[2027-05-05,2027-05-05]', 'Suspensión de labores'),
    ('proceso_admision',          '[2027-05-29,2027-05-29]', 'Proceso de admisión'),
    ('evaluacion_docente',        '[2027-07-26,2027-07-30]', 'Evaluación docente'),
    ('fin_cuatrimestre',          '[2027-08-13,2027-08-13]', 'Fin de cuatrimestre: calificaciones en SIAUP'),
    ('reinscripciones',           '[2027-08-13,2027-08-13]', 'Reinscripciones'),
    ('actualizacion_docente',     '[2027-08-16,2027-08-20]', 'Actualización docente'),
    ('vacaciones',                '[2027-08-23,2027-09-03]', 'Vacaciones'),
    ('inicio_cuatrimestre',       '[2027-09-06,2027-09-06]', 'Inicio de cuatrimestre');

-- ---------------------------------------------------------------------
-- 5) Funciones de calendario
-- ---------------------------------------------------------------------
-- ¿A qué cuatrimestre pertenece una fecha?
CREATE OR REPLACE FUNCTION periodo_de(p_fecha DATE)
RETURNS INT LANGUAGE sql STABLE
SET search_path = itiid, pg_temp
AS $$
    SELECT id_periodo FROM periodos
    WHERE p_fecha BETWEEN fecha_inicio AND fecha_fin
    ORDER BY fecha_inicio DESC LIMIT 1;
$$;

-- ¿Ese día hay suspensión o vacaciones? Regresa la descripción o NULL.
-- El operador @> pregunta "¿el rango contiene esta fecha?" y usa el
-- índice GiST.
CREATE OR REPLACE FUNCTION dia_bloqueado(p_fecha DATE)
RETURNS TEXT LANGUAGE sql STABLE
SET search_path = itiid, pg_temp
AS $$
    SELECT descripcion FROM calendario_escolar
    WHERE bloquea_citas AND dias @> p_fecha
    LIMIT 1;
$$;

-- Fin del cuatrimestre al que pertenece una fecha: es el límite para la
-- revisión de calificación, porque ese día las calificaciones ya deben
-- estar en SIAUP.
CREATE OR REPLACE FUNCTION fin_de_cuatrimestre(p_fecha DATE)
RETURNS DATE LANGUAGE sql STABLE
SET search_path = itiid, pg_temp
AS $$
    SELECT lower(c.dias)
    FROM calendario_escolar c
    JOIN periodos p ON p.id_periodo = periodo_de(p_fecha)
    WHERE c.tipo = 'fin_cuatrimestre'
      AND lower(c.dias) BETWEEN p.fecha_inicio AND p.fecha_fin
    LIMIT 1;
$$;

-- El calendario desplegado día por día entre dos fechas (para la página)
CREATE OR REPLACE FUNCTION calendario_entre(p_desde DATE, p_hasta DATE)
RETURNS TABLE (fecha DATE, tipo VARCHAR, descripcion VARCHAR, bloquea_citas BOOLEAN)
LANGUAGE sql STABLE
SET search_path = itiid, pg_temp
AS $$
    SELECT d::DATE, c.tipo, c.descripcion, c.bloquea_citas
    FROM calendario_escolar c
    CROSS JOIN LATERAL generate_series(
        GREATEST(lower(c.dias), p_desde),
        LEAST(upper(c.dias) - 1, p_hasta),
        INTERVAL '1 day') AS d
    WHERE c.dias && daterange(p_desde, p_hasta, '[]')
    ORDER BY 1, 2;
$$;

-- ---------------------------------------------------------------------
-- 6) Mis docentes del cuatrimestre (+ mi tutor)
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS perfil_estudiante(CHAR);    -- de la versión anterior
DROP FUNCTION IF EXISTS horas_libres(INT, DATE, DATE);
DROP FUNCTION IF EXISTS docentes_de_estudiante(CHAR);

CREATE OR REPLACE FUNCTION docentes_de_estudiante(p_id_estudiante INT)
RETURNS TABLE (id_docente INT, docente TEXT, clave TEXT, materias TEXT, es_tutor BOOLEAN)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    WITH mi_grupo AS (
        SELECT i.id_grupo, i.id_periodo, g.id_tutor
        FROM inscripciones i
        JOIN periodos pe ON pe.id_periodo = i.id_periodo AND pe.estado = 'activo'
        JOIN grupos g    ON g.id_grupo    = i.id_grupo
        WHERE i.id_estudiante = p_id_estudiante
    ),
    de_clase AS (
        SELECT a.id_docente, string_agg(DISTINCT m.nombre, ', ') AS materias
        FROM asignaciones a
        JOIN mi_grupo mg ON mg.id_grupo = a.id_grupo AND mg.id_periodo = a.id_periodo
        JOIN materias m  ON m.id_materia = a.id_materia
        GROUP BY a.id_docente
    )
    SELECT d.id_docente,
           d.nombre || ' ' || d.apellidos,
           d.clave_docente::TEXT,
           COALESCE(dc.materias, 'Tutoría del grupo'),
           EXISTS (SELECT 1 FROM mi_grupo mg WHERE mg.id_tutor = d.id_docente)
    FROM docentes d
    LEFT JOIN de_clase dc ON dc.id_docente = d.id_docente
    WHERE d.estado = 'activo'
      AND (dc.id_docente IS NOT NULL
           OR d.id_docente IN (SELECT mg.id_tutor FROM mi_grupo mg))
    ORDER BY 5 DESC, 2;
$$;

-- ---------------------------------------------------------------------
-- 7) Permisos
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION docentes_de_estudiante(INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION docentes_de_estudiante(INT) TO rol_admin, rol_api;
GRANT EXECUTE ON FUNCTION periodo_de(DATE), dia_bloqueado(DATE), fin_de_cuatrimestre(DATE),
                          calendario_entre(DATE, DATE)
    TO rol_admin, rol_docente, rol_estudiante, rol_consulta, rol_api;
GRANT SELECT ON calendario_escolar TO rol_admin, rol_docente, rol_estudiante, rol_consulta, rol_api;
GRANT INSERT, UPDATE, DELETE ON calendario_escolar TO rol_admin;

COMMIT;

-- Pruebas rápidas
-- SELECT itiid.fin_de_cuatrimestre('2026-12-01');           -- 2026-12-15
-- SELECT itiid.dia_bloqueado('2026-11-16');                 -- Suspensión de labores
-- SELECT * FROM itiid.calendario_entre('2026-12-01', '2026-12-31');
-- Intentar cargar otra vez las vacaciones encimadas: ERROR exclusion constraint
-- INSERT INTO itiid.calendario_escolar (tipo, dias, descripcion)
-- VALUES ('vacaciones', '[2026-12-24,2026-12-26]', 'Repetido');
