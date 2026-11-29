-- =====================================================================
-- ITIID Connect · 10_identificacion_calendario.sql
-- El objetivo del proyecto en la base de datos:
--   "Un estudiante escribe su matrícula, ve a SUS docentes del
--    cuatrimestre y a su tutor, ve cuándo tienen hora libre y les pide
--    una asesoría, una tutoría o una revisión de calificación antes de
--    que la calificación se capture en SIAUP."
--
-- Qué agrega este script:
--   1. grupos.id_tutor ............ cada grupo tiene un docente tutor.
--   2. citas.tipo ................. asesoria | tutoria | revision_calificacion
--   3. fechas_academicas .......... calendario del cuatrimestre (inicio,
--                                   fin, captura de calificaciones, días
--                                   inhábiles). La fecha de captura es el
--                                   límite para pedir una revisión.
--   4. perfil_estudiante(mat) ..... identificación SOLO con la matrícula:
--                                   nombre, inicial del apellido y grupo.
--                                   No hay cuentas ni contraseñas: el
--                                   portal oficial sigue siendo SIAUP.
--   5. docentes_de_estudiante(mat)  los docentes que le dan clase a su
--                                   grupo en el periodo activo + su tutor.
--   6. registrar_cita(...) nueva .. mismas reglas de antes y además:
--        - solo con docentes de tu grupo (o tu tutor para tutoría),
--        - la fecha debe caer dentro del cuatrimestre y no en día inhábil,
--        - la revisión de calificación solo hasta la fecha de captura.
--   7. Vistas y permisos para la API.
--
-- Se corre DESPUÉS de 06, 07 y 08. Se puede correr más de una vez.
-- El nombre real de la tutora NO va aquí (repositorio público); va en
-- nombres_docentes_privado.sql, igual que los demás docentes.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid;

-- ---------------------------------------------------------------------
-- 1) Tutor del grupo
-- ---------------------------------------------------------------------
ALTER TABLE grupos ADD COLUMN IF NOT EXISTS id_tutor INT
    REFERENCES docentes (id_docente);

-- La tutora de 7C (en el repositorio aparece solo con su clave)
INSERT INTO docentes (clave_docente, nombre, apellidos, correo, especialidad)
SELECT 'TUT7C', 'Docente', 'TUT7C', 'tut7c@ejemplo.upchiapas.edu.mx', 'Tutoría'
WHERE NOT EXISTS (SELECT 1 FROM docentes WHERE clave_docente = 'TUT7C');

UPDATE grupos
SET id_tutor = (SELECT id_docente FROM docentes WHERE clave_docente = 'TUT7C')
WHERE nombre_grupo = '7C' AND carrera = 'ITIID';

CREATE INDEX IF NOT EXISTS idx_grupos_tutor ON grupos (id_tutor);

-- ---------------------------------------------------------------------
-- 2) Tipo de cita
-- ---------------------------------------------------------------------
ALTER TABLE citas ADD COLUMN IF NOT EXISTS tipo VARCHAR(25) NOT NULL DEFAULT 'asesoria';

ALTER TABLE citas DROP CONSTRAINT IF EXISTS citas_tipo_valido;
ALTER TABLE citas ADD CONSTRAINT citas_tipo_valido
    CHECK (tipo IN ('asesoria', 'tutoria', 'revision_calificacion'));

-- ---------------------------------------------------------------------
-- 3) Calendario académico
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fechas_academicas (
    id_fecha     INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_periodo   INT  NOT NULL REFERENCES periodos (id_periodo) ON DELETE CASCADE,
    tipo         VARCHAR(25) NOT NULL
                 CHECK (tipo IN ('inicio_clases', 'fin_clases',
                                 'captura_calificaciones', 'dia_inhabil')),
    fecha        DATE NOT NULL,
    descripcion  VARCHAR(120) NOT NULL CHECK (btrim(descripcion) <> ''),
    UNIQUE (id_periodo, tipo, fecha)
);

-- Solo puede haber UNA fecha de captura por periodo
CREATE UNIQUE INDEX IF NOT EXISTS uq_captura_por_periodo
    ON fechas_academicas (id_periodo) WHERE tipo = 'captura_calificaciones';

CREATE INDEX IF NOT EXISTS idx_fechas_periodo_fecha
    ON fechas_academicas (id_periodo, fecha);

-- Fechas del cuatrimestre Agosto-Diciembre 2026.
-- La de captura se confirma con el calendario escolar oficial; si cambia,
-- basta un UPDATE y todo el sistema (base, API y página) la respeta.
INSERT INTO fechas_academicas (id_periodo, tipo, fecha, descripcion)
SELECT p.id_periodo, v.tipo, v.fecha::DATE, v.descripcion
FROM periodos p
CROSS JOIN (VALUES
    ('inicio_clases',          '2026-08-31', 'Inicio de clases'),
    ('dia_inhabil',            '2026-09-16', 'Día de la Independencia'),
    ('dia_inhabil',            '2026-11-02', 'Día de Muertos'),
    ('dia_inhabil',            '2026-11-16', 'Aniversario de la Revolución'),
    ('captura_calificaciones', '2026-12-15', 'Último día para capturar calificaciones en SIAUP'),
    ('fin_clases',             '2026-12-18', 'Fin del cuatrimestre')
) AS v (tipo, fecha, descripcion)
WHERE p.nombre = 'Agosto-Diciembre 2026'
ON CONFLICT (id_periodo, tipo, fecha) DO NOTHING;

-- ---------------------------------------------------------------------
-- 4) Identificación con la matrícula
--    Regresa lo mínimo: nombre, inicial del apellido y grupo. Nunca el
--    correo. Si la matrícula no existe o está dada de baja, no regresa
--    ninguna fila (la API responde 404).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION perfil_estudiante(p_matricula CHAR(6))
RETURNS TABLE (matricula CHAR(6), nombre TEXT, grupo TEXT, carrera TEXT,
               periodo TEXT, id_tutor INT, tutor TEXT)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    SELECT e.matricula,
           e.nombre || ' ' || left(e.apellidos, 1) || '.',
           g.nombre_grupo::TEXT,
           g.carrera::TEXT,
           pe.nombre::TEXT,
           g.id_tutor,
           t.nombre || ' ' || t.apellidos
    FROM estudiantes e
    JOIN inscripciones i ON i.id_estudiante = e.id_estudiante
    JOIN grupos g        ON g.id_grupo      = i.id_grupo
    JOIN periodos pe     ON pe.id_periodo   = i.id_periodo AND pe.estado = 'activo'
    LEFT JOIN docentes t ON t.id_docente    = g.id_tutor
    WHERE e.matricula = p_matricula
      AND e.estado = 'activo'
    LIMIT 1;
$$;

-- ---------------------------------------------------------------------
-- 5) Mis docentes del cuatrimestre (+ mi tutor)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION docentes_de_estudiante(p_matricula CHAR(6))
RETURNS TABLE (id_docente INT, docente TEXT, clave TEXT, materias TEXT, es_tutor BOOLEAN)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    WITH mi_grupo AS (
        SELECT i.id_grupo, i.id_periodo, g.id_tutor
        FROM estudiantes e
        JOIN inscripciones i ON i.id_estudiante = e.id_estudiante
        JOIN periodos pe     ON pe.id_periodo   = i.id_periodo AND pe.estado = 'activo'
        JOIN grupos g        ON g.id_grupo      = i.id_grupo
        WHERE e.matricula = p_matricula AND e.estado = 'activo'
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
-- 6) registrar_cita con tipo y con las reglas nuevas.
--    Se borra la versión de 6 parámetros para que no haya dos funciones
--    con el mismo nombre (PostgreSQL no sabría cuál usar). La nueva
--    tiene p_tipo con valor por omisión, así que las llamadas viejas de
--    6 parámetros (pruebas, app de consola) siguen funcionando.
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR);

CREATE OR REPLACE FUNCTION registrar_cita(
    p_matricula  CHAR(6),
    p_id_docente INT,
    p_fecha      DATE,
    p_inicio     TIME,
    p_fin        TIME,
    p_motivo     VARCHAR,
    p_tipo       VARCHAR DEFAULT 'asesoria'
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
DECLARE
    v_id_estudiante INT;
    v_id_grupo      INT;
    v_id_periodo    INT;
    v_id_tutor      INT;
    v_fin_periodo   DATE;
    v_ini_periodo   DATE;
    v_captura       DATE;
    v_inhabil       TEXT;
    v_id_cita       INT;
    v_usuario       TEXT;
BEGIN
    -- 1) El estudiante existe, está activo y está inscrito en el periodo activo
    SELECT e.id_estudiante, i.id_grupo, i.id_periodo, g.id_tutor,
           pe.fecha_inicio, pe.fecha_fin
      INTO v_id_estudiante, v_id_grupo, v_id_periodo, v_id_tutor,
           v_ini_periodo, v_fin_periodo
    FROM estudiantes e
    LEFT JOIN inscripciones i ON i.id_estudiante = e.id_estudiante
         AND i.id_periodo IN (SELECT id_periodo FROM periodos WHERE estado = 'activo')
    LEFT JOIN grupos g    ON g.id_grupo    = i.id_grupo
    LEFT JOIN periodos pe ON pe.id_periodo = i.id_periodo
    WHERE e.matricula = p_matricula AND e.estado = 'activo'
    LIMIT 1;

    IF v_id_estudiante IS NULL THEN
        RAISE EXCEPTION 'No hay un estudiante activo con la matrícula %', p_matricula;
    END IF;

    -- Un estudiante con su propio usuario (est_######) solo agenda a su nombre
    v_usuario := CASE WHEN current_setting('role') <> 'none'
                      THEN current_setting('role') ELSE session_user END;
    IF v_usuario LIKE 'est\_%' AND v_usuario <> 'est_' || p_matricula THEN
        RAISE EXCEPTION 'Solo puedes agendar citas con tu propia matrícula';
    END IF;

    IF v_id_grupo IS NULL THEN
        RAISE EXCEPTION 'No permitido: la matrícula % no está inscrita en el cuatrimestre activo', p_matricula;
    END IF;

    -- 2) Tipo de cita válido
    IF p_tipo NOT IN ('asesoria', 'tutoria', 'revision_calificacion') THEN
        RAISE EXCEPTION 'Tipo de cita no válido: %', p_tipo;
    END IF;

    -- 3) El docente existe y está activo. FOR UPDATE lo "aparta" para que
    --    dos estudiantes no le agenden la misma hora al mismo tiempo.
    PERFORM 1 FROM docentes
    WHERE id_docente = p_id_docente AND estado = 'activo'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'El docente % no existe o está inactivo', p_id_docente;
    END IF;

    -- 4) ¿Es MI docente?
    IF p_tipo = 'tutoria' THEN
        IF v_id_tutor IS DISTINCT FROM p_id_docente THEN
            RAISE EXCEPTION 'No permitido: la tutoría se agenda solo con el tutor de tu grupo';
        END IF;
    ELSIF NOT EXISTS (
        SELECT 1 FROM asignaciones a
        WHERE a.id_docente = p_id_docente
          AND a.id_grupo   = v_id_grupo
          AND a.id_periodo = v_id_periodo
    ) THEN
        RAISE EXCEPTION 'No permitido: el docente % no le da clase a tu grupo este cuatrimestre', p_id_docente;
    END IF;

    -- 5) Fechas
    IF p_fecha <= CURRENT_DATE THEN
        RAISE EXCEPTION 'La cita debe ser a partir de mañana';
    END IF;

    IF EXTRACT(ISODOW FROM p_fecha) = 7 THEN
        RAISE EXCEPTION 'No hay citas en domingo';
    END IF;

    IF p_fecha NOT BETWEEN v_ini_periodo AND v_fin_periodo THEN
        RAISE EXCEPTION 'Fuera de plazo: el cuatrimestre termina el %', to_char(v_fin_periodo, 'DD/MM/YYYY');
    END IF;

    SELECT descripcion INTO v_inhabil
    FROM fechas_academicas
    WHERE id_periodo = v_id_periodo AND tipo = 'dia_inhabil' AND fecha = p_fecha;

    IF v_inhabil IS NOT NULL THEN
        RAISE EXCEPTION 'Día inhábil: %', v_inhabil;
    END IF;

    -- 6) La revisión de calificación tiene que ser antes de que se capture en SIAUP
    IF p_tipo = 'revision_calificacion' THEN
        SELECT fecha INTO v_captura
        FROM fechas_academicas
        WHERE id_periodo = v_id_periodo AND tipo = 'captura_calificaciones';

        IF v_captura IS NOT NULL AND p_fecha > v_captura THEN
            RAISE EXCEPTION 'Fuera de plazo: la revisión de calificación debe ser a más tardar el % (captura en SIAUP)',
                to_char(v_captura, 'DD/MM/YYYY');
        END IF;
    END IF;

    -- 7) ¿El docente tiene clase a esa hora?
    IF EXISTS (
        SELECT 1
        FROM horarios h
        JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
        JOIN periodos pe    ON pe.id_periodo   = a.id_periodo
        WHERE a.id_docente = p_id_docente
          AND p_fecha BETWEEN pe.fecha_inicio AND pe.fecha_fin
          AND h.dia = EXTRACT(ISODOW FROM p_fecha)
          AND p_inicio < h.hora_fin
          AND p_fin    > h.hora_inicio
    ) THEN
        RAISE EXCEPTION 'Conflicto: el docente tiene clase en ese horario';
    END IF;

    -- 8) ¿El docente ya tiene otra cita a esa hora?
    IF EXISTS (
        SELECT 1 FROM citas c
        WHERE c.id_docente = p_id_docente
          AND c.fecha = p_fecha
          AND c.estado IN ('pendiente', 'confirmada')
          AND p_inicio < c.hora_fin
          AND p_fin    > c.hora_inicio
    ) THEN
        RAISE EXCEPTION 'Conflicto: el docente ya tiene una cita en ese horario';
    END IF;

    -- 9) ¿El estudiante ya tiene otra cita a esa hora?
    IF EXISTS (
        SELECT 1 FROM citas c
        WHERE c.id_estudiante = v_id_estudiante
          AND c.fecha = p_fecha
          AND c.estado IN ('pendiente', 'confirmada')
          AND p_inicio < c.hora_fin
          AND p_fin    > c.hora_inicio
    ) THEN
        RAISE EXCEPTION 'Conflicto: ya tienes otra cita en ese horario';
    END IF;

    -- 10) Todo bien: se registra
    INSERT INTO citas (id_estudiante, id_docente, fecha, hora_inicio, hora_fin, motivo, tipo)
    VALUES (v_id_estudiante, p_id_docente, p_fecha, p_inicio, p_fin, p_motivo, p_tipo)
    RETURNING id_cita INTO v_id_cita;

    RETURN v_id_cita;
END;
$$;

-- ---------------------------------------------------------------------
-- 6b) horas_libres: los ratos libres de un docente entre dos fechas.
--     Así se calcula, todo en SQL:
--       a) generate_series arma bloques de 30 min de 07:00 a 20:00 de
--          cada día hábil (lunes a sábado, dentro del cuatrimestre y sin
--          días inhábiles);
--       b) se quitan los bloques que chocan con una clase o con una
--          cita activa;
--       c) los bloques libres seguidos se juntan en un solo rato
--          ("islas"), con ROW_NUMBER: si dos bloques son consecutivos,
--          hora - número de fila da el mismo valor.
--     El resultado es lo que ve el estudiante: "libre de 14:00 a 16:00".
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION horas_libres(p_id_docente INT, p_desde DATE, p_hasta DATE)
RETURNS TABLE (fecha DATE, desde TIME, hasta TIME, minutos INT)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    WITH periodo AS (
        SELECT id_periodo, fecha_inicio, fecha_fin FROM periodos WHERE estado = 'activo' LIMIT 1
    ),
    dias AS (
        SELECT d::DATE AS fecha
        FROM periodo p,
             generate_series(GREATEST(p_desde, CURRENT_DATE + 1, p.fecha_inicio),
                             LEAST(p_hasta, p.fecha_fin), INTERVAL '1 day') AS d
        WHERE EXTRACT(ISODOW FROM d) < 7
          AND NOT EXISTS (SELECT 1 FROM fechas_academicas f
                          WHERE f.id_periodo = p.id_periodo
                            AND f.tipo = 'dia_inhabil' AND f.fecha = d::DATE)
    ),
    bloques AS (
        SELECT dd.fecha, b::TIME AS inicio, (b + INTERVAL '30 min')::TIME AS fin
        FROM dias dd,
             generate_series(TIMESTAMP '2000-01-01 07:00', TIMESTAMP '2000-01-01 19:30',
                             INTERVAL '30 min') AS b
    ),
    libres AS (
        SELECT bl.*
        FROM bloques bl
        WHERE NOT EXISTS (
                SELECT 1 FROM horarios h
                JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
                JOIN periodo p      ON p.id_periodo    = a.id_periodo
                WHERE a.id_docente = p_id_docente
                  AND h.dia = EXTRACT(ISODOW FROM bl.fecha)
                  AND bl.inicio < h.hora_fin AND bl.fin > h.hora_inicio)
          AND NOT EXISTS (
                SELECT 1 FROM citas c
                WHERE c.id_docente = p_id_docente
                  AND c.fecha = bl.fecha
                  AND c.estado IN ('pendiente', 'confirmada')
                  AND bl.inicio < c.hora_fin AND bl.fin > c.hora_inicio)
    ),
    islas AS (
        SELECT l.*,
               (EXTRACT(EPOCH FROM l.inicio) / 1800)::INT
                 - ROW_NUMBER() OVER (PARTITION BY l.fecha ORDER BY l.inicio) AS grupo
        FROM libres l
    )
    SELECT i.fecha, MIN(i.inicio), MAX(i.fin),
           (COUNT(*) * 30)::INT
    FROM islas i
    GROUP BY i.fecha, i.grupo
    ORDER BY 1, 2;
$$;

-- ---------------------------------------------------------------------
-- 7) Vistas
-- ---------------------------------------------------------------------
-- vw_citas: se le agrega "tipo" al final (CREATE OR REPLACE solo deja
-- agregar columnas al final).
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
       c.hora_fin,
       c.tipo
FROM citas c
JOIN docentes d    ON d.id_docente    = c.id_docente
JOIN estudiantes e ON e.id_estudiante = c.id_estudiante;

-- Calendario del periodo activo, con los días que faltan
CREATE OR REPLACE VIEW vw_calendario_activo AS
SELECT p.nombre AS periodo,
       f.tipo,
       f.fecha,
       f.descripcion,
       (f.fecha - CURRENT_DATE) AS dias_restantes
FROM fechas_academicas f
JOIN periodos p ON p.id_periodo = f.id_periodo AND p.estado = 'activo';

-- Cuántas citas hay de cada tipo (para el panel y la defensa)
CREATE OR REPLACE VIEW vw_citas_por_tipo AS
SELECT t.tipo, COUNT(c.id_cita) AS total
FROM (VALUES (1, 'asesoria'), (2, 'tutoria'), (3, 'revision_calificacion')) AS t (orden, tipo)
LEFT JOIN citas c ON c.tipo = t.tipo AND c.estado <> 'cancelada'
GROUP BY t.orden, t.tipo
ORDER BY t.orden;

-- ---------------------------------------------------------------------
-- 8) Permisos
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION perfil_estudiante(CHAR)      FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION docentes_de_estudiante(CHAR) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION horas_libres(INT, DATE, DATE)  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR, VARCHAR)
    TO rol_admin, rol_estudiante, rol_api;
GRANT EXECUTE ON FUNCTION perfil_estudiante(CHAR), docentes_de_estudiante(CHAR)
    TO rol_admin, rol_estudiante, rol_api;
GRANT EXECUTE ON FUNCTION horas_libres(INT, DATE, DATE)
    TO rol_admin, rol_docente, rol_estudiante, rol_consulta, rol_api;

GRANT SELECT ON fechas_academicas, vw_calendario_activo, vw_citas_por_tipo
    TO rol_admin, rol_docente, rol_estudiante, rol_consulta, rol_api;
GRANT INSERT, UPDATE, DELETE ON fechas_academicas TO rol_admin;
GRANT SELECT ON vw_citas TO rol_api;

COMMIT;

-- ---------------------------------------------------------------------
-- Pruebas rápidas (cada línea por separado)
-- ---------------------------------------------------------------------
-- SELECT * FROM itiid.perfil_estudiante('243790');        -- Carlos Andrés M. · 7C · tutor
-- SELECT * FROM itiid.docentes_de_estudiante('243790');   -- 7 docentes + la tutora
-- SELECT * FROM itiid.vw_calendario_activo ORDER BY fecha;
-- SELECT * FROM itiid.horas_libres(1, CURRENT_DATE, CURRENT_DATE + 6);   -- ratos libres de MVRL
--
-- El "tablero": el próximo rato libre de cada uno de MIS docentes
-- SELECT d.docente, d.materias, l.fecha, l.desde, l.hasta
-- FROM itiid.docentes_de_estudiante('243790') d
-- CROSS JOIN LATERAL (SELECT * FROM itiid.horas_libres(d.id_docente, CURRENT_DATE, CURRENT_DATE + 14)
--                     LIMIT 1) l;
--
-- Revisión de calificación con un docente de 7C, antes de la captura: OK
-- SELECT itiid.registrar_cita('243790', 1, '2026-12-14', '17:00', '17:30',
--                             '¿Por qué tengo 8 en la U3?', 'revision_calificacion');
-- La misma revisión después del 15/12: ERROR Fuera de plazo
-- SELECT itiid.registrar_cita('243790', 1, '2026-12-16', '17:00', '17:30',
--                             'Revisión tardía', 'revision_calificacion');
-- Con un docente que NO le da clase a 7C (HISC): ERROR No permitido
-- SELECT itiid.registrar_cita('243790', 2, '2026-12-14', '17:00', '17:30',
--                             'Dudas', 'asesoria');
-- Tutoría con alguien que no es la tutora: ERROR No permitido
-- SELECT itiid.registrar_cita('243790', 1, '2026-12-14', '17:00', '17:30',
--                             'Tutoría', 'tutoria');
