-- =====================================================================
-- ITIID Connect · 12_agenda.sql
-- Parte 3 de la versión final: cómo se pide y se atiende una cita.
--
--   rango_horas ........... un tipo nuevo: rango de horas (TIME), igual
--                           que daterange pero para horas del día.
--   horas_atencion ........ cuándo atiende cada docente (asesoría) y
--                           cuándo da tutoría. EXCLUDE: no se enciman.
--   motivos ............... catálogo de motivos por tipo de cita. Los
--                           marcados como "sensibles" (salud, atención
--                           psicológica) NO se registran aquí: la página
--                           manda a Atención Integral de SIAUP.
--   citas (+ columnas) .... motivo del catálogo, materia, unidad, cupo
--                           (asesoría compartida), respuesta y resolución
--                           de la revisión de calificación.
--   cita_participantes .... compañeros que se unen a una asesoría.
--   Máquina de estados .... un trigger solo deja estos cambios:
--                             pendiente  -> confirmada | cancelada
--                             confirmada -> atendida   | cancelada
--                           y una revisión atendida debe traer resolución.
--   horas_en_comun() ...... los ratos en que el docente atiende Y el
--                           docente Y el estudiante están libres.
--   registrar_cita() ...... versión final, con todas las reglas.
--   unirse_a_cita() ....... entrar a una asesoría compartida con cupo.
--   cancelar_cita() ....... el estudiante cancela la suya.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid, extensions, public;

-- ---------------------------------------------------------------------
-- 1) Tipo rango_horas
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                   WHERE t.typname = 'rango_horas' AND n.nspname = 'itiid') THEN
        CREATE TYPE itiid.rango_horas AS RANGE (subtype = time);
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2) Horas de atención de cada docente
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS horas_atencion (
    id_hora     INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_docente  INT         NOT NULL REFERENCES docentes (id_docente) ON DELETE CASCADE,
    dia         SMALLINT    NOT NULL CHECK (dia BETWEEN 1 AND 6),
    horas       rango_horas NOT NULL CHECK (NOT isempty(horas) AND lower(horas) >= '07:00' AND upper(horas) <= '20:00'),
    para        VARCHAR(10) NOT NULL DEFAULT 'asesoria' CHECK (para IN ('asesoria', 'tutoria')),
    CONSTRAINT horas_atencion_sin_traslape
        EXCLUDE USING gist (id_docente WITH =, dia WITH =, para WITH =, horas WITH &&)
);

-- Tutora de 7C: los mismos bloques que tiene publicados en SIAUP
-- (Atención Integral > Tutorías): lunes 12:00-13:00 y martes 10:00-11:00.
INSERT INTO horas_atencion (id_docente, dia, horas, para)
SELECT d.id_docente, v.dia, v.horas::rango_horas, 'tutoria'
FROM docentes d
CROSS JOIN (VALUES (1, '[12:00,13:00)'), (2, '[10:00,11:00)')) AS v (dia, horas)
WHERE d.clave_docente = 'TUT7C'
ON CONFLICT DO NOTHING;

-- Horas de asesoría de ejemplo: de lunes a viernes de 8:00 a 18:00.
-- Cada docente las ajusta desde su panel. A ese bloque se le restan sus
-- clases, así que lo que queda son sus horas libres reales.
INSERT INTO horas_atencion (id_docente, dia, horas, para)
SELECT d.id_docente, dia, '[08:00,18:00)'::rango_horas, 'asesoria'
FROM docentes d
CROSS JOIN generate_series(1, 5) AS dia
WHERE d.clave_docente <> 'TUT7C'
  AND NOT EXISTS (SELECT 1 FROM horas_atencion h WHERE h.id_docente = d.id_docente AND h.para = 'asesoria');

-- ---------------------------------------------------------------------
-- 3) Catálogo de motivos
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS motivos (
    id_motivo  INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo_cita  VARCHAR(25) NOT NULL CHECK (tipo_cita IN ('asesoria', 'tutoria', 'revision_calificacion')),
    nombre     VARCHAR(80) NOT NULL,
    sensible   BOOLEAN     NOT NULL DEFAULT false,   -- se atiende en SIAUP, aquí no se guarda
    pide_materia BOOLEAN   NOT NULL DEFAULT false,
    orden      SMALLINT    NOT NULL DEFAULT 0,
    UNIQUE (tipo_cita, nombre)
);

INSERT INTO motivos (tipo_cita, nombre, sensible, pide_materia, orden) VALUES
    ('asesoria', 'Dudas de un tema de la materia',          false, true, 1),
    ('asesoria', 'Práctica o proyecto',                     false, true, 2),
    ('asesoria', 'Preparar un examen',                      false, true, 3),
    ('asesoria', 'Recuperación o extraordinario',           false, true, 4),
    ('asesoria', 'Otro',                                    false, true, 9),
    ('revision_calificacion', 'Calificación de una unidad', false, true, 1),
    ('revision_calificacion', 'Calificación de un examen',  false, true, 2),
    ('revision_calificacion', 'Calificación de un proyecto o práctica', false, true, 3),
    ('revision_calificacion', 'Calificación final',         false, true, 4),
    -- Los mismos motivos que usa SIAUP en tutorías
    ('tutoria', 'Estrategias de egreso',                    false, false, 1),
    ('tutoria', 'Estancias y estadías',                     false, false, 2),
    ('tutoria', 'Carga de materias o reinscripción',        false, false, 3),
    ('tutoria', 'Quiero platicar con mi tutora',            false, false, 4),
    ('tutoria', 'Problemas de conducta o incidentes',       false, false, 5),
    ('tutoria', 'Otros',                                    false, false, 8),
    ('tutoria', 'Salud o atención psicológica',             true,  false, 9)
ON CONFLICT (tipo_cita, nombre) DO NOTHING;

-- ---------------------------------------------------------------------
-- 4) Columnas nuevas de citas
-- ---------------------------------------------------------------------
ALTER TABLE citas ADD COLUMN IF NOT EXISTS id_motivo   INT REFERENCES motivos (id_motivo);
ALTER TABLE citas ADD COLUMN IF NOT EXISTS id_materia  INT REFERENCES materias (id_materia);
ALTER TABLE citas ADD COLUMN IF NOT EXISTS unidad      SMALLINT CHECK (unidad BETWEEN 1 AND 5);
ALTER TABLE citas ADD COLUMN IF NOT EXISTS cupo        SMALLINT NOT NULL DEFAULT 1 CHECK (cupo BETWEEN 1 AND 8);
ALTER TABLE citas ADD COLUMN IF NOT EXISTS respuesta   VARCHAR(500);
ALTER TABLE citas ADD COLUMN IF NOT EXISTS resolucion  VARCHAR(12) CHECK (resolucion IN ('se_mantiene', 'se_corrige'));
ALTER TABLE citas ADD COLUMN IF NOT EXISTS creada_en   TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE citas ADD COLUMN IF NOT EXISTS atendida_en TIMESTAMPTZ;
ALTER TABLE citas ADD COLUMN IF NOT EXISTS recordatorio_enviado_en TIMESTAMPTZ;

ALTER TABLE citas DROP CONSTRAINT IF EXISTS citas_resolucion_coherente;
ALTER TABLE citas ADD CONSTRAINT citas_resolucion_coherente
    CHECK (resolucion IS NULL OR (tipo = 'revision_calificacion' AND estado = 'atendida'));

ALTER TABLE citas DROP CONSTRAINT IF EXISTS citas_compartida_solo_asesoria;
ALTER TABLE citas ADD CONSTRAINT citas_compartida_solo_asesoria
    CHECK (cupo = 1 OR tipo = 'asesoria');

-- Las citas de ejemplo de 06 no traían materia: se toma la que ese docente
-- le da al grupo del estudiante.
UPDATE citas c SET id_materia = a.id_materia
FROM inscripciones i
JOIN periodos p ON p.id_periodo = i.id_periodo AND p.estado = 'activo'
JOIN asignaciones a ON a.id_grupo = i.id_grupo AND a.id_periodo = i.id_periodo
WHERE c.id_materia IS NULL AND c.tipo = 'asesoria'
  AND i.id_estudiante = c.id_estudiante AND a.id_docente = c.id_docente;

CREATE INDEX IF NOT EXISTS idx_citas_materia ON citas (id_materia, fecha) WHERE id_materia IS NOT NULL;

-- ---------------------------------------------------------------------
-- 5) Asesorías compartidas
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cita_participantes (
    id_cita       INT NOT NULL REFERENCES citas (id_cita) ON DELETE CASCADE,
    id_estudiante INT NOT NULL REFERENCES estudiantes (id_estudiante),
    unido_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id_cita, id_estudiante)
);
CREATE INDEX IF NOT EXISTS idx_participantes_estudiante ON cita_participantes (id_estudiante);

-- ---------------------------------------------------------------------
-- 6) Máquina de estados de la cita
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_estados_cita()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = itiid, pg_temp
AS $$
BEGIN
    IF NEW.estado IS DISTINCT FROM OLD.estado THEN
        IF NOT (
            (OLD.estado = 'pendiente'  AND NEW.estado IN ('confirmada', 'cancelada')) OR
            (OLD.estado = 'confirmada' AND NEW.estado IN ('atendida', 'cancelada'))
        ) THEN
            RAISE EXCEPTION 'Cambio de estado no permitido: de % a %', OLD.estado, NEW.estado
                USING ERRCODE = 'IC422';
        END IF;
        IF NEW.estado = 'atendida' THEN
            NEW.atendida_en := now();
        END IF;
    END IF;

    IF NEW.estado = 'atendida' AND NEW.tipo = 'revision_calificacion' AND NEW.resolucion IS NULL THEN
        RAISE EXCEPTION 'Para cerrar una revisión de calificación indica si la calificación se mantiene o se corrige'
            USING ERRCODE = 'IC422';
    END IF;

    -- Una vez cerrada, la cita ya no cambia de fecha ni de docente
    IF OLD.estado IN ('atendida', 'cancelada')
       AND (NEW.fecha, NEW.hora_inicio, NEW.hora_fin, NEW.id_docente, NEW.id_estudiante)
           IS DISTINCT FROM (OLD.fecha, OLD.hora_inicio, OLD.hora_fin, OLD.id_docente, OLD.id_estudiante) THEN
        RAISE EXCEPTION 'Una cita % ya no se puede modificar', OLD.estado USING ERRCODE = 'IC422';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_estados_cita ON citas;
CREATE TRIGGER trg_estados_cita
    BEFORE UPDATE ON citas
    FOR EACH ROW EXECUTE FUNCTION fn_estados_cita();

-- El historial ahora también anota QUÉ CUENTA hizo el cambio (no solo el
-- usuario de la base, que para la API siempre es api_itiid).
ALTER TABLE historial_citas ADD COLUMN IF NOT EXISTS id_cuenta INT;

CREATE OR REPLACE FUNCTION fn_historial_citas()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
DECLARE
    v_usuario NAME := CASE WHEN current_setting('role') <> 'none'
                           THEN current_setting('role') ELSE session_user END;
    v_cuenta  INT  := NULLIF(current_setting('itiid.id_cuenta', true), '')::INT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO historial_citas (id_cita, operacion, estado_despues, usuario_bd, id_cuenta)
        VALUES (NEW.id_cita, TG_OP, NEW.estado, v_usuario, v_cuenta);
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW IS DISTINCT FROM OLD THEN
            INSERT INTO historial_citas (id_cita, operacion, estado_antes, estado_despues, usuario_bd, id_cuenta)
            VALUES (NEW.id_cita, TG_OP, OLD.estado, NEW.estado, v_usuario, v_cuenta);
        END IF;
    ELSE
        INSERT INTO historial_citas (id_cita, operacion, estado_antes, usuario_bd, id_cuenta)
        VALUES (OLD.id_cita, TG_OP, OLD.estado, v_usuario, v_cuenta);
    END IF;
    RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------
-- 7) Ratos en común entre un estudiante y un docente
--    Bloques de 30 minutos que cumplen TODO esto:
--      - el docente atiende a esa hora (horas_atencion, asesoría o tutoría)
--      - es un día hábil del cuatrimestre activo, a partir de mañana
--      - el docente no tiene clase (con ningún grupo)
--      - el estudiante no tiene clase (horario de su grupo)
--      - ninguno de los dos tiene otra cita activa
--    Luego los bloques seguidos se juntan en un solo rato ("islas"):
--    a la hora de cada bloque (en medias horas) se le resta su número de
--    fila; los consecutivos dan el mismo valor y se agrupan.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION horas_en_comun(
    p_id_estudiante INT, p_id_docente INT, p_desde DATE, p_hasta DATE,
    p_para VARCHAR DEFAULT 'asesoria')
RETURNS TABLE (fecha DATE, desde TIME, hasta TIME, minutos INT)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    WITH periodo AS (
        SELECT id_periodo, fecha_inicio, fecha_fin FROM periodos WHERE estado = 'activo' LIMIT 1
    ),
    mi_grupo AS (
        SELECT i.id_grupo FROM inscripciones i JOIN periodo p ON p.id_periodo = i.id_periodo
        WHERE i.id_estudiante = p_id_estudiante
    ),
    dias AS (
        SELECT d::DATE AS fecha
        FROM periodo p,
             generate_series(GREATEST(p_desde, CURRENT_DATE + 1, p.fecha_inicio),
                             LEAST(p_hasta, p.fecha_fin), INTERVAL '1 day') AS d
        WHERE EXTRACT(ISODOW FROM d) < 7
          AND dia_bloqueado(d::DATE) IS NULL
    ),
    bloques AS (
        SELECT dd.fecha, b::TIME AS inicio, (b + INTERVAL '30 min')::TIME AS fin
        FROM dias dd
        JOIN horas_atencion ha
          ON ha.id_docente = p_id_docente
         AND ha.dia = EXTRACT(ISODOW FROM dd.fecha)
         AND ha.para = CASE WHEN p_para = 'tutoria' THEN 'tutoria' ELSE 'asesoria' END
        CROSS JOIN LATERAL generate_series(
            TIMESTAMP '2000-01-01' + lower(ha.horas),
            TIMESTAMP '2000-01-01' + upper(ha.horas) - INTERVAL '30 min',
            INTERVAL '30 min') AS b
    ),
    libres AS (
        SELECT bl.*
        FROM bloques bl
        WHERE NOT EXISTS (   -- clase del docente
                SELECT 1 FROM horarios h
                JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
                JOIN periodo p      ON p.id_periodo    = a.id_periodo
                WHERE a.id_docente = p_id_docente
                  AND h.dia = EXTRACT(ISODOW FROM bl.fecha)
                  AND bl.inicio < h.hora_fin AND bl.fin > h.hora_inicio)
          AND NOT EXISTS (   -- clase del estudiante
                SELECT 1 FROM horarios h
                JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
                JOIN periodo p      ON p.id_periodo    = a.id_periodo
                WHERE a.id_grupo IN (SELECT id_grupo FROM mi_grupo)
                  AND h.dia = EXTRACT(ISODOW FROM bl.fecha)
                  AND bl.inicio < h.hora_fin AND bl.fin > h.hora_inicio)
          AND NOT EXISTS (   -- cita del docente o del estudiante
                SELECT 1 FROM citas c
                WHERE c.fecha = bl.fecha
                  AND c.estado IN ('pendiente', 'confirmada')
                  AND bl.inicio < c.hora_fin AND bl.fin > c.hora_inicio
                  AND (c.id_docente = p_id_docente OR c.id_estudiante = p_id_estudiante
                       OR c.id_cita IN (SELECT cp.id_cita FROM cita_participantes cp
                                        WHERE cp.id_estudiante = p_id_estudiante)))
    ),
    islas AS (
        SELECT l.*,
               (EXTRACT(EPOCH FROM l.inicio) / 1800)::INT
                 - ROW_NUMBER() OVER (PARTITION BY l.fecha ORDER BY l.inicio) AS grupo
        FROM (SELECT DISTINCT * FROM libres) l
    )
    SELECT i.fecha, MIN(i.inicio), MAX(i.fin), (COUNT(*) * 30)::INT
    FROM islas i
    GROUP BY i.fecha, i.grupo
    ORDER BY 1, 2;
$$;

-- ---------------------------------------------------------------------
-- 8) registrar_cita: versión final
--    Los parámetros nuevos tienen valor por omisión, así que las pruebas
--    de la Unidad II (6 parámetros) siguen funcionando.
--    Códigos de error propios (SQLSTATE) para que la API responda bien:
--      IC404 = no existe, IC403 = no es tuya, IC409 = choque, IC422 = regla
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR);
DROP FUNCTION IF EXISTS registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR, VARCHAR, INT, INT, SMALLINT, SMALLINT);

CREATE OR REPLACE FUNCTION registrar_cita(
    p_matricula  CHAR(6),
    p_id_docente INT,
    p_fecha      DATE,
    p_inicio     TIME,
    p_fin        TIME,
    p_motivo     VARCHAR,                    -- detalle que escribe el estudiante
    p_tipo       VARCHAR  DEFAULT 'asesoria',
    p_id_motivo  INT      DEFAULT NULL,      -- del catálogo
    p_id_materia INT      DEFAULT NULL,
    p_unidad     SMALLINT DEFAULT NULL,
    p_cupo       SMALLINT DEFAULT 1          -- >1 = asesoría compartida
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
DECLARE
    v_est      RECORD;
    v_motivo   RECORD;
    v_cuenta   RECORD;
    v_fin_cuat DATE;
    v_bloqueo  TEXT;
    v_id_cita  INT;
    v_usuario  TEXT;
    v_minutos  INT;
BEGIN
    -- 1) Estudiante activo e inscrito en el cuatrimestre activo
    SELECT e.id_estudiante, i.id_grupo, i.id_periodo, g.id_tutor, pe.fecha_inicio, pe.fecha_fin
      INTO v_est
    FROM estudiantes e
    LEFT JOIN inscripciones i ON i.id_estudiante = e.id_estudiante
         AND i.id_periodo IN (SELECT id_periodo FROM periodos WHERE estado = 'activo')
    LEFT JOIN grupos g    ON g.id_grupo    = i.id_grupo
    LEFT JOIN periodos pe ON pe.id_periodo = i.id_periodo
    WHERE e.matricula = p_matricula AND e.estado = 'activo'
    LIMIT 1;

    IF v_est.id_estudiante IS NULL THEN
        RAISE EXCEPTION 'No hay un estudiante activo con la matrícula %', p_matricula USING ERRCODE = 'IC404';
    END IF;

    -- 2) Solo a tu nombre: por usuario de la base (est_######) o por la
    --    cuenta que inició sesión en la página
    v_usuario := CASE WHEN current_setting('role') <> 'none'
                      THEN current_setting('role') ELSE session_user END;
    IF v_usuario LIKE 'est\_%' AND v_usuario <> 'est_' || p_matricula THEN
        RAISE EXCEPTION 'Solo puedes agendar citas con tu propia matrícula' USING ERRCODE = 'IC403';
    END IF;
    SELECT * INTO v_cuenta FROM cuenta_actual();
    IF v_cuenta.rol = 'estudiante' AND v_cuenta.id_estudiante <> v_est.id_estudiante THEN
        RAISE EXCEPTION 'Solo puedes agendar citas con tu propia matrícula' USING ERRCODE = 'IC403';
    END IF;

    IF v_est.id_grupo IS NULL THEN
        RAISE EXCEPTION 'No permitido: la matrícula % no está inscrita en el cuatrimestre activo', p_matricula
            USING ERRCODE = 'IC422';
    END IF;

    -- 3) Tipo y motivo
    IF p_tipo NOT IN ('asesoria', 'tutoria', 'revision_calificacion') THEN
        RAISE EXCEPTION 'Tipo de cita no válido: %', p_tipo USING ERRCODE = 'IC422';
    END IF;
    IF p_id_motivo IS NOT NULL THEN
        SELECT * INTO v_motivo FROM motivos WHERE id_motivo = p_id_motivo;
        IF v_motivo.id_motivo IS NULL OR v_motivo.tipo_cita <> p_tipo THEN
            RAISE EXCEPTION 'El motivo no corresponde a ese tipo de cita' USING ERRCODE = 'IC422';
        END IF;
        IF v_motivo.sensible THEN
            RAISE EXCEPTION 'No permitido: ese motivo se atiende en SIAUP, Atención Integral' USING ERRCODE = 'IC422';
        END IF;
        IF v_motivo.pide_materia AND p_id_materia IS NULL THEN
            RAISE EXCEPTION 'Indica de qué materia es la cita' USING ERRCODE = 'IC422';
        END IF;
    END IF;
    IF p_cupo > 1 AND p_tipo <> 'asesoria' THEN
        RAISE EXCEPTION 'Solo las asesorías pueden ser compartidas' USING ERRCODE = 'IC422';
    END IF;

    -- 4) Docente activo. FOR UPDATE lo "aparta": si dos estudiantes piden la
    --    misma hora al mismo tiempo, el segundo espera y luego ve el choque.
    PERFORM 1 FROM docentes WHERE id_docente = p_id_docente AND estado = 'activo' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'El docente % no existe o está inactivo', p_id_docente USING ERRCODE = 'IC404';
    END IF;

    -- 5) ¿Es MI docente? (y de esa materia)
    IF p_tipo = 'tutoria' THEN
        IF v_est.id_tutor IS DISTINCT FROM p_id_docente THEN
            RAISE EXCEPTION 'No permitido: la tutoría se agenda solo con el tutor de tu grupo' USING ERRCODE = 'IC422';
        END IF;
    ELSIF NOT EXISTS (
        SELECT 1 FROM asignaciones a
        WHERE a.id_docente = p_id_docente AND a.id_grupo = v_est.id_grupo AND a.id_periodo = v_est.id_periodo
          AND (p_id_materia IS NULL OR a.id_materia = p_id_materia)
    ) THEN
        RAISE EXCEPTION 'No permitido: el docente % no le da esa materia a tu grupo este cuatrimestre', p_id_docente
            USING ERRCODE = 'IC422';
    END IF;

    -- 6) Fechas
    IF p_fecha <= CURRENT_DATE THEN
        RAISE EXCEPTION 'La cita debe ser a partir de mañana' USING ERRCODE = 'IC422';
    END IF;
    IF EXTRACT(ISODOW FROM p_fecha) = 7 THEN
        RAISE EXCEPTION 'No hay citas en domingo' USING ERRCODE = 'IC422';
    END IF;
    IF p_tipo = 'revision_calificacion' THEN
        v_fin_cuat := fin_de_cuatrimestre(v_est.fecha_inicio);
        IF v_fin_cuat IS NOT NULL AND p_fecha > v_fin_cuat THEN
            RAISE EXCEPTION 'Fuera de plazo: la revisión de calificación debe ser a más tardar el % (fin de cuatrimestre, captura en SIAUP)',
                to_char(v_fin_cuat, 'DD/MM/YYYY') USING ERRCODE = 'IC422';
        END IF;
    END IF;
    IF p_fecha NOT BETWEEN v_est.fecha_inicio AND v_est.fecha_fin THEN
        RAISE EXCEPTION 'Fuera de plazo: el cuatrimestre termina el %', to_char(v_est.fecha_fin, 'DD/MM/YYYY')
            USING ERRCODE = 'IC422';
    END IF;
    v_bloqueo := dia_bloqueado(p_fecha);
    IF v_bloqueo IS NOT NULL THEN
        RAISE EXCEPTION 'Día inhábil: %', v_bloqueo USING ERRCODE = 'IC422';
    END IF;

    -- 7) Choques
    IF EXISTS (
        SELECT 1 FROM horarios h
        JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
        JOIN periodos pe    ON pe.id_periodo   = a.id_periodo
        WHERE a.id_docente = p_id_docente
          AND p_fecha BETWEEN pe.fecha_inicio AND pe.fecha_fin
          AND h.dia = EXTRACT(ISODOW FROM p_fecha)
          AND p_inicio < h.hora_fin AND p_fin > h.hora_inicio
    ) THEN
        RAISE EXCEPTION 'Conflicto: el docente tiene clase en ese horario' USING ERRCODE = 'IC409';
    END IF;

    IF EXISTS (
        SELECT 1 FROM horarios h
        JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
        WHERE a.id_grupo = v_est.id_grupo AND a.id_periodo = v_est.id_periodo
          AND h.dia = EXTRACT(ISODOW FROM p_fecha)
          AND p_inicio < h.hora_fin AND p_fin > h.hora_inicio
    ) THEN
        RAISE EXCEPTION 'Conflicto: tienes clase en ese horario' USING ERRCODE = 'IC409';
    END IF;

    IF EXISTS (
        SELECT 1 FROM citas c
        WHERE c.id_docente = p_id_docente AND c.fecha = p_fecha
          AND c.estado IN ('pendiente', 'confirmada')
          AND p_inicio < c.hora_fin AND p_fin > c.hora_inicio
    ) THEN
        RAISE EXCEPTION 'Conflicto: el docente ya tiene una cita en ese horario' USING ERRCODE = 'IC409';
    END IF;

    IF EXISTS (
        SELECT 1 FROM citas c
        WHERE c.fecha = p_fecha
          AND c.estado IN ('pendiente', 'confirmada')
          AND p_inicio < c.hora_fin AND p_fin > c.hora_inicio
          AND (c.id_estudiante = v_est.id_estudiante
               OR c.id_cita IN (SELECT id_cita FROM cita_participantes WHERE id_estudiante = v_est.id_estudiante))
    ) THEN
        RAISE EXCEPTION 'Conflicto: ya tienes otra cita en ese horario' USING ERRCODE = 'IC409';
    END IF;

    -- 8) Dentro de las horas de atención del docente
    SELECT COUNT(*) * 30 INTO v_minutos
    FROM horas_en_comun(v_est.id_estudiante, p_id_docente, p_fecha, p_fecha, p_tipo) hc
    WHERE p_inicio >= hc.desde AND p_fin <= hc.hasta;
    IF v_minutos = 0 THEN
        RAISE EXCEPTION 'Fuera del horario de atención del docente' USING ERRCODE = 'IC422';
    END IF;

    -- 9) Máximo 3 citas pendientes por estudiante (que nadie acapare)
    IF (SELECT COUNT(*) FROM citas WHERE id_estudiante = v_est.id_estudiante AND estado = 'pendiente') >= 3 THEN
        RAISE EXCEPTION 'Ya tienes 3 citas pendientes; espera a que te confirmen o cancela alguna' USING ERRCODE = 'IC422';
    END IF;

    INSERT INTO citas (id_estudiante, id_docente, fecha, hora_inicio, hora_fin, motivo, tipo,
                       id_motivo, id_materia, unidad, cupo)
    VALUES (v_est.id_estudiante, p_id_docente, p_fecha, p_inicio, p_fin, p_motivo, p_tipo,
            p_id_motivo, p_id_materia, p_unidad, COALESCE(p_cupo, 1))
    RETURNING id_cita INTO v_id_cita;

    RETURN v_id_cita;
END;
$$;

-- ---------------------------------------------------------------------
-- 9) Unirse a una asesoría compartida
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION unirse_a_cita(p_matricula CHAR(6), p_id_cita INT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
DECLARE
    v_cita  RECORD;
    v_est   RECORD;
    v_cuenta RECORD;
    v_ocupados INT;
BEGIN
    -- La cita se bloquea: dos compañeros no pueden tomar el último lugar a la vez
    SELECT * INTO v_cita FROM citas WHERE id_cita = p_id_cita FOR UPDATE;
    IF v_cita.id_cita IS NULL THEN
        RAISE EXCEPTION 'Esa asesoría no existe' USING ERRCODE = 'IC404';
    END IF;

    SELECT e.id_estudiante, i.id_grupo INTO v_est
    FROM estudiantes e
    JOIN inscripciones i ON i.id_estudiante = e.id_estudiante
    JOIN periodos p ON p.id_periodo = i.id_periodo AND p.estado = 'activo'
    WHERE e.matricula = p_matricula AND e.estado = 'activo';
    IF v_est.id_estudiante IS NULL THEN
        RAISE EXCEPTION 'No hay un estudiante activo con la matrícula %', p_matricula USING ERRCODE = 'IC404';
    END IF;

    SELECT * INTO v_cuenta FROM cuenta_actual();
    IF v_cuenta.rol = 'estudiante' AND v_cuenta.id_estudiante <> v_est.id_estudiante THEN
        RAISE EXCEPTION 'Solo puedes unirte con tu propia matrícula' USING ERRCODE = 'IC403';
    END IF;

    IF v_cita.cupo <= 1 OR v_cita.estado NOT IN ('pendiente', 'confirmada') OR v_cita.fecha <= CURRENT_DATE THEN
        RAISE EXCEPTION 'No permitido: esa asesoría no está abierta' USING ERRCODE = 'IC422';
    END IF;
    IF v_cita.id_estudiante = v_est.id_estudiante
       OR EXISTS (SELECT 1 FROM cita_participantes WHERE id_cita = p_id_cita AND id_estudiante = v_est.id_estudiante) THEN
        RAISE EXCEPTION 'Ya estás en esa asesoría' USING ERRCODE = 'IC409';
    END IF;
    -- Solo compañeros a los que ese docente les da esa materia
    IF NOT EXISTS (SELECT 1 FROM asignaciones a
                   JOIN periodos p ON p.id_periodo = a.id_periodo AND p.estado = 'activo'
                   WHERE a.id_docente = v_cita.id_docente AND a.id_grupo = v_est.id_grupo
                     AND (v_cita.id_materia IS NULL OR a.id_materia = v_cita.id_materia)) THEN
        RAISE EXCEPTION 'No permitido: esa asesoría es de una materia que no llevas con ese docente' USING ERRCODE = 'IC422';
    END IF;

    SELECT COUNT(*) + 1 INTO v_ocupados FROM cita_participantes WHERE id_cita = p_id_cita;
    IF v_ocupados >= v_cita.cupo THEN
        RAISE EXCEPTION 'Conflicto: la asesoría ya está llena (% de %)', v_ocupados, v_cita.cupo USING ERRCODE = 'IC409';
    END IF;

    IF EXISTS (SELECT 1 FROM citas c
               WHERE c.fecha = v_cita.fecha AND c.estado IN ('pendiente', 'confirmada')
                 AND v_cita.hora_inicio < c.hora_fin AND v_cita.hora_fin > c.hora_inicio
                 AND (c.id_estudiante = v_est.id_estudiante
                      OR c.id_cita IN (SELECT id_cita FROM cita_participantes WHERE id_estudiante = v_est.id_estudiante)))
       OR EXISTS (SELECT 1 FROM horarios h JOIN asignaciones a ON a.id_asignacion = h.id_asignacion
                  JOIN periodos p ON p.id_periodo = a.id_periodo AND p.estado = 'activo'
                  WHERE a.id_grupo = v_est.id_grupo AND h.dia = EXTRACT(ISODOW FROM v_cita.fecha)
                    AND v_cita.hora_inicio < h.hora_fin AND v_cita.hora_fin > h.hora_inicio) THEN
        RAISE EXCEPTION 'Conflicto: a esa hora tienes clase u otra cita' USING ERRCODE = 'IC409';
    END IF;

    INSERT INTO cita_participantes (id_cita, id_estudiante) VALUES (p_id_cita, v_est.id_estudiante);
    RETURN v_ocupados + 1;
END;
$$;

-- ---------------------------------------------------------------------
-- 10) Cancelar (el estudiante, su propia cita, antes de que empiece)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cancelar_cita(p_id_cita INT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
DECLARE
    v_cuenta RECORD;
    v_cita   RECORD;
BEGIN
    SELECT * INTO v_cuenta FROM cuenta_actual();
    IF v_cuenta.rol IS DISTINCT FROM 'estudiante' THEN
        RAISE EXCEPTION 'Solo el estudiante cancela su cita' USING ERRCODE = 'IC403';
    END IF;
    SELECT * INTO v_cita FROM citas WHERE id_cita = p_id_cita FOR UPDATE;
    IF v_cita.id_cita IS NULL THEN
        RAISE EXCEPTION 'Esa cita no existe' USING ERRCODE = 'IC404';
    END IF;
    IF v_cita.fecha + v_cita.hora_inicio <= localtimestamp THEN
        RAISE EXCEPTION 'La cita ya empezó o ya pasó' USING ERRCODE = 'IC422';
    END IF;
    IF v_cita.id_estudiante = v_cuenta.id_estudiante THEN
        UPDATE citas SET estado = 'cancelada' WHERE id_cita = p_id_cita;  -- el trigger valida el cambio
    ELSIF EXISTS (SELECT 1 FROM cita_participantes WHERE id_cita = p_id_cita AND id_estudiante = v_cuenta.id_estudiante) THEN
        DELETE FROM cita_participantes WHERE id_cita = p_id_cita AND id_estudiante = v_cuenta.id_estudiante;
    ELSE
        RAISE EXCEPTION 'Esa cita no es tuya' USING ERRCODE = 'IC404';
    END IF;
END;
$$;

-- ---------------------------------------------------------------------
-- 11) RLS: los participantes también ven la asesoría compartida
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION puede_ver_cita(p_id_estudiante INT, p_id_docente INT, p_id_cita INT)
RETURNS BOOLEAN
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1 FROM cuenta_actual() ca
        WHERE ca.rol = 'coordinacion'
           OR (ca.rol = 'docente'    AND ca.id_docente    = p_id_docente)
           OR (ca.rol = 'estudiante' AND (ca.id_estudiante = p_id_estudiante
                OR EXISTS (SELECT 1 FROM cita_participantes cp
                           WHERE cp.id_cita = p_id_cita AND cp.id_estudiante = ca.id_estudiante)))
    );
$$;

ALTER TABLE cita_participantes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS participantes_api ON cita_participantes;
CREATE POLICY participantes_api ON cita_participantes
    FOR SELECT TO rol_api
    USING (EXISTS (SELECT 1 FROM citas c WHERE c.id_cita = cita_participantes.id_cita));  -- hereda la RLS de citas
DROP POLICY IF EXISTS participantes_admin ON cita_participantes;
CREATE POLICY participantes_admin ON cita_participantes
    FOR ALL TO rol_admin, rol_consulta USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------
-- 12) Vistas
-- ---------------------------------------------------------------------
DROP VIEW IF EXISTS vw_citas CASCADE;
CREATE VIEW vw_citas WITH (security_invoker = true) AS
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
       c.tipo,
       c.id_estudiante,
       mo.nombre        AS motivo_catalogo,
       c.id_materia,
       ma.nombre        AS materia,
       c.unidad,
       c.cupo,
       (SELECT COUNT(*) FROM cita_participantes cp WHERE cp.id_cita = c.id_cita)::INT + 1 AS ocupados,
       c.respuesta,
       c.resolucion,
       c.creada_en
FROM citas c
JOIN docentes d    ON d.id_docente    = c.id_docente
JOIN estudiantes e ON e.id_estudiante = c.id_estudiante
LEFT JOIN motivos mo  ON mo.id_motivo  = c.id_motivo
LEFT JOIN materias ma ON ma.id_materia = c.id_materia;

-- Asesorías compartidas con lugar, para que los compañeros se unan.
-- SECURITY DEFINER a propósito (vista normal): solo muestra datos de la
-- asesoría, nunca quién la pidió.
CREATE OR REPLACE VIEW vw_compartidas_abiertas AS
SELECT c.id_cita, c.id_docente, d.nombre || ' ' || d.apellidos AS docente,
       c.id_materia, ma.nombre AS materia, c.unidad, c.fecha,
       to_char(c.hora_inicio, 'HH24:MI') AS desde, to_char(c.hora_fin, 'HH24:MI') AS hasta,
       c.cupo,
       (SELECT COUNT(*) FROM cita_participantes cp WHERE cp.id_cita = c.id_cita)::INT + 1 AS ocupados
FROM citas c
JOIN docentes d ON d.id_docente = c.id_docente
LEFT JOIN materias ma ON ma.id_materia = c.id_materia
WHERE c.cupo > 1 AND c.estado IN ('pendiente', 'confirmada') AND c.fecha > CURRENT_DATE;

-- ---------------------------------------------------------------------
-- 12b) Recordatorios: citas confirmadas de mañana que aún no tienen aviso.
--      La API las pide sin sesión de usuario, por eso es SECURITY DEFINER
--      y solo regresa lo necesario para el correo.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION citas_para_recordatorio()
RETURNS TABLE (id_cita INT, fecha DATE, desde TEXT, hasta TEXT, tipo VARCHAR, docente TEXT,
               materia VARCHAR, correo VARCHAR, aula VARCHAR)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    SELECT c.id_cita, c.fecha, to_char(c.hora_inicio, 'HH24:MI'), to_char(c.hora_fin, 'HH24:MI'), c.tipo,
           d.nombre || ' ' || d.apellidos, ma.nombre, e.correo, 'Edificio de docentes, UP Chiapas'::VARCHAR
    FROM citas c
    JOIN docentes d ON d.id_docente = c.id_docente
    LEFT JOIN materias ma ON ma.id_materia = c.id_materia
    JOIN (SELECT ci.id_cita, ci.id_estudiante FROM citas ci
          UNION SELECT cp.id_cita, cp.id_estudiante FROM cita_participantes cp) quien ON quien.id_cita = c.id_cita
    JOIN estudiantes e ON e.id_estudiante = quien.id_estudiante
    WHERE c.estado = 'confirmada' AND c.fecha = CURRENT_DATE + 1 AND c.recordatorio_enviado_en IS NULL;
$$;

CREATE OR REPLACE FUNCTION marcar_recordatorio(p_id_cita INT)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = itiid, pg_temp
AS $$ UPDATE citas SET recordatorio_enviado_en = now() WHERE id_cita = p_id_cita; $$;

REVOKE EXECUTE ON FUNCTION citas_para_recordatorio(), marcar_recordatorio(INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION citas_para_recordatorio(), marcar_recordatorio(INT) TO rol_api;

-- ---------------------------------------------------------------------
-- 13) Permisos
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR, VARCHAR, INT, INT, SMALLINT, SMALLINT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION unirse_a_cita(CHAR, INT), cancelar_cita(INT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION horas_en_comun(INT, INT, DATE, DATE, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION registrar_cita(CHAR, INT, DATE, TIME, TIME, VARCHAR, VARCHAR, INT, INT, SMALLINT, SMALLINT)
    TO rol_admin, rol_estudiante, rol_api;
GRANT EXECUTE ON FUNCTION unirse_a_cita(CHAR, INT), cancelar_cita(INT), horas_en_comun(INT, INT, DATE, DATE, VARCHAR)
    TO rol_admin, rol_api;

GRANT SELECT ON horas_atencion, motivos, vw_compartidas_abiertas TO rol_api, rol_admin, rol_consulta;
GRANT INSERT, DELETE ON horas_atencion TO rol_api;          -- el docente edita las suyas (lo filtra la API)
GRANT SELECT ON cita_participantes TO rol_api;
GRANT SELECT ON vw_citas TO rol_api, rol_admin, rol_docente, rol_estudiante, rol_consulta;
GRANT UPDATE (estado, observaciones, respuesta, resolucion, recordatorio_enviado_en) ON citas TO rol_api;
GRANT USAGE ON TYPE rango_horas TO rol_api;

COMMIT;

-- Pruebas rápidas
-- Horas en común de Carlos (id 1) con la tutora en las próximas 2 semanas:
-- SELECT * FROM itiid.horas_en_comun(1, (SELECT id_docente FROM itiid.docentes WHERE clave_docente='TUT7C'),
--                                    CURRENT_DATE, CURRENT_DATE + 14, 'tutoria');
-- (el martes de 10 a 11 no aparece: Carlos tiene Fundamentos de IA)
--
-- Cambio de estado no permitido (pendiente -> atendida):
-- UPDATE itiid.citas SET estado = 'atendida' WHERE estado = 'pendiente';
