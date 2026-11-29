-- =====================================================================
-- ITIID Connect · 06_migracion_horarios.sql
-- Migración: de los datos de prueba (docentes ficticios) a los horarios
-- reales del cuatrimestre Agosto-Diciembre 2026.
--
-- Qué hace, en orden:
--   1. Guarda una copia de los datos actuales en el esquema itiid_respaldo_v1.
--   2. Agrega docentes.clave_docente (ej. MVRL, como viene en el horario oficial).
--   3. Deja que materias.creditos y horarios.aula queden vacíos
--      (el horario publicado no trae aula y solo confirmamos nuestros créditos).
--   4. Cambia los datos de prueba por los reales.
--   5. Revisa que ningún grupo ni docente tenga dos clases a la misma hora.
--   6. Renombra el usuario doc_lgomez a doc_mvrl (conserva sus permisos).
--
-- Se corre DESPUÉS de 01..05. Todo va dentro de BEGIN ... COMMIT:
-- si algo falla, no se aplica nada.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid;

-- ---------------------------------------------------------------------
-- 1) Respaldo de los datos anteriores
--    Si el respaldo ya existe (la migración ya se corrió antes) no se
--    vuelve a crear, para no pisar la copia de los datos originales.
-- ---------------------------------------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'itiid_respaldo_v1') THEN
        RAISE NOTICE 'El esquema itiid_respaldo_v1 ya existe; no se vuelve a respaldar.';
        RETURN;
    END IF;

    CREATE SCHEMA itiid_respaldo_v1;
    REVOKE ALL ON SCHEMA itiid_respaldo_v1 FROM PUBLIC;

    FOREACH t IN ARRAY ARRAY['periodos','grupos','materias','docentes','estudiantes',
                             'inscripciones','asignaciones','horarios','citas','reportes'] LOOP
        EXECUTE format('CREATE TABLE itiid_respaldo_v1.%I AS TABLE itiid.%I', t, t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- 2 y 3) Cambios de estructura
-- ---------------------------------------------------------------------
ALTER TABLE docentes ADD COLUMN IF NOT EXISTS clave_docente VARCHAR(10);
ALTER TABLE materias ALTER COLUMN creditos DROP NOT NULL;
ALTER TABLE horarios ALTER COLUMN aula DROP NOT NULL;

-- ---------------------------------------------------------------------
-- 4) Datos reales
-- ---------------------------------------------------------------------
TRUNCATE citas, reportes, horarios, asignaciones, inscripciones,
         estudiantes, docentes, materias, grupos, periodos
         RESTART IDENTITY CASCADE;

INSERT INTO periodos (nombre, fecha_inicio, fecha_fin, estado) VALUES
  ('Mayo-Agosto 2026',      '2026-05-04', '2026-08-21', 'cerrado'),
  ('Agosto-Diciembre 2026', '2026-08-31', '2026-12-18', 'activo');

-- Docentes que dan clase a séptimo de ITIID (9).
-- Por privacidad el sistema trabaja con la clave; el correo se usa solo
-- para contacto institucional.
INSERT INTO docentes (clave_docente, nombre, apellidos, correo, especialidad) VALUES
  ('MVRL', 'Montserrat Viridiana', 'Ramos López', 'mvrl@upchiapas.edu.mx', NULL),
  ('HISC', 'Docente', 'HISC', 'hisc@ejemplo.upchiapas.edu.mx', NULL),
  ('JAMM', 'Docente', 'JAMM', 'jamm@ejemplo.upchiapas.edu.mx', NULL),
  ('CADH', 'Docente', 'CADH', 'cadh@ejemplo.upchiapas.edu.mx', NULL),
  ('JRVG', 'Docente', 'JRVG', 'jrvg@ejemplo.upchiapas.edu.mx', NULL),
  ('RCHC', 'Docente', 'RCHC', 'rchc@ejemplo.upchiapas.edu.mx', NULL),
  ('JPVC', 'Docente', 'JPVC', 'jpvc@ejemplo.upchiapas.edu.mx', NULL),
  ('EJPS', 'Docente', 'EJPS', 'ejps@ejemplo.upchiapas.edu.mx', NULL),
  ('IUNS', 'Docente', 'IUNS', 'iuns@ejemplo.upchiapas.edu.mx', NULL);
-- Los otros 8 van con su clave en lugar del nombre porque el repositorio y la
-- página son públicos. Sus nombres reales se cargan aparte con
-- nombres_docentes_privado.sql (no está en GitHub).

-- Materias (14). creditos queda NULL si no está confirmado.
INSERT INTO materias (clave_materia, nombre, creditos) VALUES
  ('O-BDEN-3', 'Optativa I: Bases de Datos en la Nube', 5.63),
  ('SEG-07', 'Seguridad Informática', NULL),
  ('FIA-07', 'Fundamentos de Inteligencia Artificial', NULL),
  ('FPT-07', 'Formulación de Proyectos de Tecnología', NULL),
  ('HAG-07', 'Habilidades Gerenciales', NULL),
  ('ETI-07', 'Ética y Legislación en Tecnologías de la Información', NULL),
  ('ING6-07', 'Inglés 6', NULL),
  ('AWS-05', 'Aplicaciones Web Orientadas a Servicios', NULL),
  ('ADS-04', 'Análisis y Diseño de Software', NULL),
  ('DAM-04', 'Desarrollo de Aplicaciones Móviles', NULL),
  ('ING4-04', 'Inglés 4', NULL),
  ('ING3-03', 'Inglés 3', NULL),
  ('FMA-01', 'Fundamentos Matemáticos', NULL),
  ('FRE-01', 'Fundamentos de Redes', NULL);

-- Bloques de clase tal como vienen en el horario publicado (97).
-- Un renglón por bloque. A partir de aquí se crean solos los grupos,
-- las asignaciones y los horarios, así no hay que escribir ningún id.
--   dia: 1 = lunes ... 6 = sábado.   carrera: ITIID, IN, IAS, IMA...
CREATE TEMP TABLE carga_horario (
    clave_docente VARCHAR(10) NOT NULL,
    clave_materia VARCHAR(12) NOT NULL,
    grupo         VARCHAR(10) NOT NULL,
    carrera       VARCHAR(10) NOT NULL,
    dia           SMALLINT    NOT NULL,
    hora_inicio   TIME        NOT NULL,
    hora_fin      TIME        NOT NULL,
    aula          VARCHAR(20)
) ON COMMIT DROP;

-- Los 97 bloques, tomados de las fotos del horario publicado en el edificio.
-- (docente, materia, grupo, carrera, día, inicio, fin, aula)
INSERT INTO carga_horario VALUES
  ('MVRL', 'O-BDEN-3', '7C', 'ITIID', 1, '14:00', '16:00', NULL),
  ('MVRL', 'O-BDEN-3', '7C', 'ITIID', 4, '10:00', '12:00', NULL),
  ('MVRL', 'O-BDEN-3', '7C', 'ITIID', 5, '12:00', '14:00', NULL),
  ('MVRL', 'DAM-04', '4C', 'ITIID', 2, '14:00', '16:00', NULL),
  ('MVRL', 'DAM-04', '4C', 'ITIID', 4, '14:00', '16:00', NULL),
  ('MVRL', 'DAM-04', '4C', 'ITIID', 5, '08:00', '10:00', NULL),
  ('MVRL', 'DAM-04', '4D', 'ITIID', 2, '12:00', '14:00', NULL),
  ('MVRL', 'DAM-04', '4D', 'ITIID', 4, '12:00', '14:00', NULL),
  ('MVRL', 'DAM-04', '4D', 'ITIID', 5, '10:00', '12:00', NULL),
  ('HISC', 'O-BDEN-3', '7A', 'ITIID', 2, '10:00', '12:00', NULL),
  ('HISC', 'O-BDEN-3', '7A', 'ITIID', 4, '09:00', '11:00', NULL),
  ('HISC', 'O-BDEN-3', '7A', 'ITIID', 5, '10:00', '12:00', NULL),
  ('HISC', 'O-BDEN-3', '7B', 'ITIID', 1, '11:00', '13:00', NULL),
  ('HISC', 'O-BDEN-3', '7B', 'ITIID', 2, '08:00', '10:00', NULL),
  ('HISC', 'O-BDEN-3', '7B', 'ITIID', 4, '14:00', '16:00', NULL),
  ('JAMM', 'SEG-07', '7A', 'ITIID', 2, '12:00', '14:00', NULL),
  ('JAMM', 'SEG-07', '7A', 'ITIID', 4, '14:00', '16:00', NULL),
  ('JAMM', 'SEG-07', '7A', 'ITIID', 5, '14:00', '16:00', NULL),
  ('JAMM', 'SEG-07', '7B', 'ITIID', 1, '13:00', '15:00', NULL),
  ('JAMM', 'SEG-07', '7B', 'ITIID', 3, '08:00', '10:00', NULL),
  ('JAMM', 'SEG-07', '7B', 'ITIID', 5, '12:00', '14:00', NULL),
  ('JAMM', 'SEG-07', '7C', 'ITIID', 1, '10:00', '12:00', NULL),
  ('JAMM', 'SEG-07', '7C', 'ITIID', 3, '14:00', '16:00', NULL),
  ('JAMM', 'SEG-07', '7C', 'ITIID', 5, '08:00', '10:00', NULL),
  ('JAMM', 'AWS-05', '5A', 'ITIID', 1, '08:00', '10:00', NULL),
  ('JAMM', 'AWS-05', '5A', 'ITIID', 2, '14:00', '16:00', NULL),
  ('JAMM', 'AWS-05', '5A', 'ITIID', 3, '12:00', '14:00', NULL),
  ('CADH', 'FIA-07', '7A', 'ITIID', 2, '08:00', '10:00', NULL),
  ('CADH', 'FIA-07', '7A', 'ITIID', 3, '14:00', '16:00', NULL),
  ('CADH', 'FIA-07', '7A', 'ITIID', 4, '12:00', '14:00', NULL),
  ('CADH', 'FIA-07', '7B', 'ITIID', 1, '08:00', '10:00', NULL),
  ('CADH', 'FIA-07', '7B', 'ITIID', 2, '14:00', '16:00', NULL),
  ('CADH', 'FIA-07', '7B', 'ITIID', 3, '10:00', '12:00', NULL),
  ('CADH', 'FIA-07', '7C', 'ITIID', 2, '10:00', '12:00', NULL),
  ('CADH', 'FIA-07', '7C', 'ITIID', 3, '12:00', '14:00', NULL),
  ('CADH', 'FIA-07', '7C', 'ITIID', 5, '10:00', '12:00', NULL),
  ('JRVG', 'FPT-07', '7A', 'ITIID', 1, '10:00', '12:00', NULL),
  ('JRVG', 'FPT-07', '7A', 'ITIID', 5, '08:00', '10:00', NULL),
  ('JRVG', 'FPT-07', '7B', 'ITIID', 2, '12:00', '14:00', NULL),
  ('JRVG', 'FPT-07', '7B', 'ITIID', 3, '14:00', '16:00', NULL),
  ('JRVG', 'FPT-07', '7C', 'ITIID', 1, '08:00', '10:00', NULL),
  ('JRVG', 'FPT-07', '7C', 'ITIID', 4, '08:00', '10:00', NULL),
  ('JRVG', 'FMA-01', '1C', 'ITIID', 1, '12:00', '14:00', NULL),
  ('JRVG', 'FMA-01', '1C', 'ITIID', 3, '08:00', '10:00', NULL),
  ('JRVG', 'FMA-01', '1C', 'ITIID', 4, '12:00', '13:00', NULL),
  ('JRVG', 'FMA-01', '1C', 'ITIID', 5, '14:00', '16:00', NULL),
  ('RCHC', 'ETI-07', '7C', 'ITIID', 2, '13:00', '15:00', NULL),
  ('RCHC', 'ETI-07', '7C', 'ITIID', 3, '08:00', '09:00', NULL),
  ('RCHC', 'ETI-07', '7C', 'ITIID', 4, '15:00', '16:00', NULL),
  ('RCHC', 'ADS-04', '4A', 'ITIID', 1, '14:00', '15:00', NULL),
  ('RCHC', 'ADS-04', '4A', 'ITIID', 2, '10:00', '11:00', NULL),
  ('RCHC', 'ADS-04', '4A', 'ITIID', 5, '12:00', '15:00', NULL),
  ('RCHC', 'ADS-04', '4B', 'ITIID', 1, '10:00', '12:00', NULL),
  ('RCHC', 'ADS-04', '4B', 'ITIID', 3, '12:00', '14:00', NULL),
  ('RCHC', 'ADS-04', '4B', 'ITIID', 5, '09:00', '10:00', NULL),
  ('RCHC', 'ADS-04', '4C', 'ITIID', 1, '08:00', '10:00', NULL),
  ('RCHC', 'ADS-04', '4C', 'ITIID', 3, '14:00', '16:00', NULL),
  ('RCHC', 'ADS-04', '4C', 'ITIID', 5, '10:00', '11:00', NULL),
  ('JPVC', 'ETI-07', '7A', 'ITIID', 1, '13:00', '15:00', NULL),
  ('JPVC', 'ETI-07', '7A', 'ITIID', 3, '12:00', '14:00', NULL),
  ('JPVC', 'ETI-07', '7B', 'ITIID', 2, '10:00', '12:00', NULL),
  ('JPVC', 'ETI-07', '7B', 'ITIID', 5, '14:00', '16:00', NULL),
  ('JPVC', 'FRE-01', '1A', 'ITIID', 3, '08:00', '10:00', NULL),
  ('JPVC', 'FRE-01', '1A', 'ITIID', 4, '14:00', '16:00', NULL),
  ('JPVC', 'FRE-01', '1B', 'ITIID', 1, '10:00', '12:00', NULL),
  ('JPVC', 'FRE-01', '1B', 'ITIID', 5, '08:00', '10:00', NULL),
  ('JPVC', 'FRE-01', '1C', 'ITIID', 2, '08:00', '10:00', NULL),
  ('JPVC', 'FRE-01', '1C', 'ITIID', 5, '12:00', '14:00', NULL),
  ('EJPS', 'HAG-07', '7A', 'IAS', 1, '12:00', '14:00', NULL),
  ('EJPS', 'HAG-07', '7A', 'IAS', 2, '12:00', '14:00', NULL),
  ('EJPS', 'HAG-07', '7A', 'IN', 1, '10:00', '12:00', NULL),
  ('EJPS', 'HAG-07', '7A', 'IN', 2, '10:00', '12:00', NULL),
  ('EJPS', 'HAG-07', '7A', 'ITIID', 1, '09:00', '10:00', NULL),
  ('EJPS', 'HAG-07', '7A', 'ITIID', 3, '09:00', '11:00', NULL),
  ('EJPS', 'HAG-07', '7A', 'ITIID', 4, '11:00', '12:00', NULL),
  ('EJPS', 'HAG-07', '7B', 'ITIID', 3, '12:00', '14:00', NULL),
  ('EJPS', 'HAG-07', '7B', 'ITIID', 4, '09:00', '11:00', NULL),
  ('EJPS', 'HAG-07', '7C', 'ITIID', 2, '09:00', '10:00', NULL),
  ('EJPS', 'HAG-07', '7C', 'ITIID', 3, '11:00', '12:00', NULL),
  ('EJPS', 'HAG-07', '7C', 'ITIID', 4, '12:00', '14:00', NULL),
  ('IUNS', 'ING6-07', '7A', 'ITIID', 2, '14:00', '16:00', NULL),
  ('IUNS', 'ING6-07', '7A', 'ITIID', 3, '08:00', '09:00', NULL),
  ('IUNS', 'ING6-07', '7A', 'ITIID', 5, '12:00', '14:00', NULL),
  ('IUNS', 'ING6-07', '7B', 'ITIID', 4, '12:00', '14:00', NULL),
  ('IUNS', 'ING6-07', '7B', 'ITIID', 5, '09:00', '12:00', NULL),
  ('IUNS', 'ING6-07', '7C', 'ITIID', 3, '09:00', '11:00', NULL),
  ('IUNS', 'ING6-07', '7C', 'ITIID', 4, '14:00', '15:00', NULL),
  ('IUNS', 'ING6-07', '7C', 'ITIID', 5, '14:00', '16:00', NULL),
  ('IUNS', 'ING4-04', '4A', 'ITIID', 2, '08:00', '10:00', NULL),
  ('IUNS', 'ING4-04', '4A', 'ITIID', 3, '13:00', '14:00', NULL),
  ('IUNS', 'ING4-04', '4A', 'ITIID', 4, '10:00', '12:00', NULL),
  ('IUNS', 'ING4-04', '4B', 'ITIID', 2, '12:00', '14:00', NULL),
  ('IUNS', 'ING4-04', '4B', 'ITIID', 4, '08:00', '10:00', NULL),
  ('IUNS', 'ING4-04', '4B', 'ITIID', 5, '08:00', '09:00', NULL),
  ('IUNS', 'ING3-03', '3A', 'IMA', 2, '10:00', '12:00', NULL),
  ('IUNS', 'ING3-03', '3A', 'IMA', 3, '11:00', '13:00', NULL),
  ('IUNS', 'ING3-03', '3A', 'IMA', 4, '15:00', '16:00', NULL);

-- Cada clave de la carga debe existir en docentes y materias
DO $$
DECLARE v TEXT;
BEGIN
    SELECT string_agg(DISTINCT c.clave_docente, ', ') INTO v
    FROM carga_horario c LEFT JOIN docentes d USING (clave_docente)
    WHERE d.id_docente IS NULL;
    IF v IS NOT NULL THEN RAISE EXCEPTION 'Docentes sin registrar en la carga: %', v; END IF;

    SELECT string_agg(DISTINCT c.clave_materia, ', ') INTO v
    FROM carga_horario c LEFT JOIN materias m USING (clave_materia)
    WHERE m.id_materia IS NULL;
    IF v IS NOT NULL THEN RAISE EXCEPTION 'Materias sin registrar en la carga: %', v; END IF;
END $$;

-- Grupos: el cuatrimestre es el número con que empieza el nombre (7C -> 7).
-- Se incluyen grupos de otras carreras porque esas horas también ocupan al docente.
INSERT INTO grupos (nombre_grupo, semestre, carrera)
SELECT DISTINCT grupo, substring(grupo FROM '^[0-9]+')::SMALLINT, carrera
FROM carga_horario
UNION
SELECT '7C', 7, 'ITIID'                -- nuestro grupo, aunque aún no haya carga
ORDER BY 3, 1;

INSERT INTO asignaciones (id_docente, id_materia, id_grupo, id_periodo)
SELECT DISTINCT d.id_docente, m.id_materia, g.id_grupo, p.id_periodo
FROM carga_horario c
JOIN docentes d ON d.clave_docente = c.clave_docente
JOIN materias m ON m.clave_materia = c.clave_materia
JOIN grupos   g ON g.nombre_grupo  = c.grupo AND g.carrera = c.carrera
JOIN periodos p ON p.nombre = 'Agosto-Diciembre 2026'
ORDER BY 1, 2, 3;

INSERT INTO horarios (id_asignacion, dia, hora_inicio, hora_fin, aula)
SELECT a.id_asignacion, c.dia, c.hora_inicio, c.hora_fin, c.aula
FROM carga_horario c
JOIN docentes d     ON d.clave_docente = c.clave_docente
JOIN materias m     ON m.clave_materia = c.clave_materia
JOIN grupos   g     ON g.nombre_grupo  = c.grupo AND g.carrera = c.carrera
JOIN asignaciones a ON a.id_docente = d.id_docente AND a.id_materia = m.id_materia
                   AND a.id_grupo   = g.id_grupo
ORDER BY a.id_asignacion, c.dia, c.hora_inicio;

-- Estudiantes: nosotros tres son reales; los demás son ficticios.
INSERT INTO estudiantes (matricula, nombre, apellidos, correo) VALUES
  ('243790', 'Carlos Andrés',    'Mazariegos Laguna',  '243790@ids.upchiapas.edu.mx'),
  ('243691', 'Heber Alexander',  'Escobar Nuricumbo',  '243691@ids.upchiapas.edu.mx'),
  ('243702', 'Axel Rodrigo',     'Cuc López',          '243702@ids.upchiapas.edu.mx'),
  ('243810', 'Valeria',          'Ramírez Solís',      '243810@ids.upchiapas.edu.mx'),
  ('243655', 'Diego',            'Aguilar Méndez',     '243655@ids.upchiapas.edu.mx'),
  ('251120', 'Fernanda',         'López Trujillo',     '251120@ids.upchiapas.edu.mx');

-- Los seis en 7C del periodo activo
INSERT INTO inscripciones (id_estudiante, id_grupo, id_periodo)
SELECT e.id_estudiante, g.id_grupo, p.id_periodo
FROM estudiantes e
JOIN grupos   g ON g.nombre_grupo = '7C' AND g.carrera = 'ITIID'
JOIN periodos p ON p.nombre = 'Agosto-Diciembre 2026'
ORDER BY e.id_estudiante;

-- Citas de ejemplo con la docente MVRL (semana del 1 de diciembre).
-- Ninguna se encima con otra activa, para que 08 pueda agregar las EXCLUDE.
-- La de 10:00-10:30 del martes 1 es la que usa la prueba P-10.
INSERT INTO citas (id_estudiante, id_docente, fecha, hora_inicio, hora_fin, motivo, estado)
SELECT e.id_estudiante, d.id_docente, v.fecha::DATE, v.ini::TIME, v.fin::TIME, v.motivo, v.estado
FROM (VALUES
  ('243790', '2026-12-01', '10:00', '10:30', 'Dudas de la migración a horarios reales', 'confirmada'),
  ('243691', '2026-12-01', '11:00', '11:30', 'Revisión de restricciones EXCLUDE',       'pendiente'),
  ('243702', '2026-12-01', '10:00', '10:30', 'Mismo horario, pero cancelada',           'cancelada'),
  ('243810', '2026-12-02', '13:00', '13:30', 'Roles y permisos en Supabase',            'pendiente'),
  ('243655', '2026-12-03', '16:30', '17:00', 'Índices y EXPLAIN ANALYZE',               'atendida'),
  ('251120', '2026-12-04', '16:00', '16:30', 'Conexión de la API con Supabase',         'pendiente')
) AS v (matricula, fecha, ini, fin, motivo, estado)
JOIN estudiantes e ON e.matricula = v.matricula
JOIN docentes    d ON d.clave_docente = 'MVRL';

INSERT INTO reportes (id_docente_emisor, id_estudiante, id_grupo, fecha, tipo, descripcion)
SELECT d.id_docente, e.id_estudiante, g.id_grupo, v.fecha::DATE, v.tipo, v.descripcion
FROM (VALUES
  (NULL,     '7C', '2026-11-20', 'academico',  'Entrega del avance del proyecto final del grupo'),
  ('243790', NULL, '2026-11-23', 'asistencia', 'Asistió a la asesoría del modelo relacional'),
  ('243655', NULL, '2026-11-24', 'academico',  'Pendiente la práctica de índices'),
  (NULL,     '7C', '2026-11-25', 'general',    'Recordatorio: el proyecto se presenta en diciembre')
) AS v (matricula, grupo, fecha, tipo, descripcion)
JOIN docentes d         ON d.clave_docente = 'MVRL'
LEFT JOIN estudiantes e ON e.matricula = v.matricula
LEFT JOIN grupos g      ON g.nombre_grupo = v.grupo AND g.carrera = 'ITIID';

-- Ya con datos, la clave del docente es obligatoria y única
ALTER TABLE docentes ALTER COLUMN clave_docente SET NOT NULL;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'docentes_clave_docente_key') THEN
        ALTER TABLE itiid.docentes ADD CONSTRAINT docentes_clave_docente_key UNIQUE (clave_docente);
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 5) Revisión: ni un grupo ni un docente pueden tener dos clases a la vez
-- ---------------------------------------------------------------------
DO $$
DECLARE v TEXT;
BEGIN
    SELECT string_agg(format('%s/%s día %s %s-%s', g.nombre_grupo, g.carrera,
                             h1.dia, h1.hora_inicio, h1.hora_fin), '; ') INTO v
    FROM horarios h1
    JOIN asignaciones a1 ON a1.id_asignacion = h1.id_asignacion
    JOIN horarios h2     ON h2.id_horario > h1.id_horario AND h2.dia = h1.dia
                        AND h1.hora_inicio < h2.hora_fin AND h2.hora_inicio < h1.hora_fin
    JOIN asignaciones a2 ON a2.id_asignacion = h2.id_asignacion
                        AND a2.id_grupo = a1.id_grupo AND a2.id_periodo = a1.id_periodo
    JOIN grupos g        ON g.id_grupo = a1.id_grupo;
    IF v IS NOT NULL THEN RAISE EXCEPTION 'Grupos con dos clases a la misma hora: %', v; END IF;

    SELECT string_agg(format('%s día %s %s-%s', d.clave_docente,
                             h1.dia, h1.hora_inicio, h1.hora_fin), '; ') INTO v
    FROM horarios h1
    JOIN asignaciones a1 ON a1.id_asignacion = h1.id_asignacion
    JOIN horarios h2     ON h2.id_horario > h1.id_horario AND h2.dia = h1.dia
                        AND h1.hora_inicio < h2.hora_fin AND h2.hora_inicio < h1.hora_fin
    JOIN asignaciones a2 ON a2.id_asignacion = h2.id_asignacion
                        AND a2.id_docente = a1.id_docente AND a2.id_periodo = a1.id_periodo
    JOIN docentes d      ON d.id_docente = a1.id_docente;
    IF v IS NOT NULL THEN RAISE EXCEPTION 'Docentes con dos clases a la misma hora: %', v; END IF;
END $$;

-- ---------------------------------------------------------------------
-- 6) Usuario del docente: doc_lgomez -> doc_mvrl
--    El RENAME conserva los permisos y la membresía en rol_docente.
--    La RLS ahora relaciona al usuario con su clave: doc_<clave en minúsculas>.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'doc_lgomez')
       AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'doc_mvrl') THEN
        ALTER ROLE doc_lgomez RENAME TO doc_mvrl;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION id_docente_de(p_usuario NAME) RETURNS INT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = itiid, pg_temp AS $$
    SELECT id_docente FROM docentes WHERE 'doc_' || lower(clave_docente) = p_usuario;
$$;

-- ---------------------------------------------------------------------
-- Resultado: lo que se cargó contra lo esperado
-- (9 docentes, 14 materias, 14 grupos, 36 asignaciones, 97 bloques)
-- ---------------------------------------------------------------------
DO $$
DECLARE n_doc INT; n_mat INT; n_gru INT; n_asi INT; n_hor INT;
BEGIN
    SELECT (SELECT COUNT(*) FROM docentes),     (SELECT COUNT(*) FROM materias),
           (SELECT COUNT(*) FROM grupos),       (SELECT COUNT(*) FROM asignaciones),
           (SELECT COUNT(*) FROM horarios)
    INTO n_doc, n_mat, n_gru, n_asi, n_hor;
    IF (n_doc, n_mat, n_gru, n_asi, n_hor) <> (9, 14, 14, 36, 97) THEN
        RAISE EXCEPTION 'Carga incompleta: % docentes, % materias, % grupos, % asignaciones, % bloques',
                      n_doc, n_mat, n_gru, n_asi, n_hor;
    END IF;
END $$;

COMMIT;

SELECT (SELECT COUNT(*) FROM itiid.periodos)      AS periodos,
       (SELECT COUNT(*) FROM itiid.docentes)      AS docentes,
       (SELECT COUNT(*) FROM itiid.materias)      AS materias,
       (SELECT COUNT(*) FROM itiid.grupos)        AS grupos,
       (SELECT COUNT(*) FROM itiid.asignaciones)  AS asignaciones,
       (SELECT COUNT(*) FROM itiid.horarios)      AS bloques,
       (SELECT COUNT(*) FROM itiid.estudiantes)   AS estudiantes,
       (SELECT COUNT(*) FROM itiid.inscripciones) AS inscripciones,
       (SELECT COUNT(*) FROM itiid.citas)         AS citas,
       (SELECT COUNT(*) FROM itiid.reportes)      AS reportes;