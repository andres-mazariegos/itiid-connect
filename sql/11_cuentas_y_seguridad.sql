-- =====================================================================
-- ITIID Connect · 11_cuentas_y_seguridad.sql
-- Parte 2 de la versión final.
--
-- Cuentas propias (no dependemos de SIAUP) y la seguridad que vimos en
-- Seguridad Informática, puesta en la base de datos:
--
--   cuentas ............. una por estudiante o docente. La contraseña se
--                         guarda como hash Argon2id (lo calcula la API);
--                         aquí NUNCA llega en texto plano.
--   codigos_verificacion  código de 6 dígitos que se manda al correo
--                         institucional del padrón; se guarda su HMAC,
--                         caduca en 10 minutos y admite 5 intentos.
--   invitaciones ......... los docentes y coordinación no se registran
--                         solos: se les manda un enlace de un solo uso.
--   sesiones ............. el navegador guarda un token aleatorio en una
--                         cookie HttpOnly; aquí solo su hash SHA-256.
--   eventos_seguridad .... bitácora de accesos SOLO DE AGREGAR: un
--                         trigger impide editar o borrar (no repudio).
--   RLS por sesión ....... la API le dice a la base quién inició sesión
--                         (set_config) y las políticas filtran las citas:
--                         aunque alguien cambie un número en la URL
--                         (IDOR), la base no le devuelve citas ajenas.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid, extensions, public;

-- ---------------------------------------------------------------------
-- 1) Cuentas
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cuentas (
    id_cuenta          INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    rol                VARCHAR(15)  NOT NULL CHECK (rol IN ('estudiante', 'docente', 'coordinacion')),
    id_estudiante      INT UNIQUE REFERENCES estudiantes (id_estudiante),
    id_docente         INT UNIQUE REFERENCES docentes (id_docente),
    correo             VARCHAR(120) NOT NULL UNIQUE CHECK (correo = lower(correo) AND correo LIKE '%_@_%._%'),
    hash_contrasena    TEXT         NOT NULL CHECK (hash_contrasena LIKE '$argon2id$%'),
    totp_secreto       TEXT,                       -- verificación en dos pasos (opcional)
    totp_activo        BOOLEAN      NOT NULL DEFAULT false,
    estado             VARCHAR(12)  NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'suspendida')),
    intentos_fallidos  SMALLINT     NOT NULL DEFAULT 0 CHECK (intentos_fallidos >= 0),
    bloqueada_hasta    TIMESTAMPTZ,
    contrasena_cambiada TIMESTAMPTZ NOT NULL DEFAULT now(),
    creada_en          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    ultimo_acceso      TIMESTAMPTZ,
    -- Un estudiante tiene matrícula y no es docente; un docente al revés;
    -- coordinación puede ser (o no) también docente.
    CONSTRAINT cuentas_rol_coherente CHECK (
        (rol = 'estudiante'   AND id_estudiante IS NOT NULL AND id_docente IS NULL) OR
        (rol = 'docente'      AND id_docente    IS NOT NULL AND id_estudiante IS NULL) OR
        (rol = 'coordinacion' AND id_estudiante IS NULL)
    ),
    CONSTRAINT cuentas_totp_coherente CHECK (NOT totp_activo OR totp_secreto IS NOT NULL)
);

-- ---------------------------------------------------------------------
-- 2) Códigos de verificación (registro y recuperación de contraseña)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS codigos_verificacion (
    id_codigo      INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    proposito      VARCHAR(12) NOT NULL CHECK (proposito IN ('registro', 'recuperacion')),
    correo         VARCHAR(120) NOT NULL,
    hash_codigo    TEXT        NOT NULL,          -- HMAC-SHA256, nunca el código
    intentos       SMALLINT    NOT NULL DEFAULT 0 CHECK (intentos BETWEEN 0 AND 5),
    expira_en      TIMESTAMPTZ NOT NULL,
    usado_en       TIMESTAMPTZ,
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (expira_en > creado_en)
);
CREATE INDEX IF NOT EXISTS idx_codigos_correo ON codigos_verificacion (correo, proposito, creado_en DESC);

-- ---------------------------------------------------------------------
-- 3) Invitaciones para docentes y coordinación
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invitaciones (
    id_invitacion  INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    rol            VARCHAR(15) NOT NULL CHECK (rol IN ('docente', 'coordinacion')),
    id_docente     INT REFERENCES docentes (id_docente),
    correo         VARCHAR(120) NOT NULL CHECK (correo = lower(correo)),
    hash_token     TEXT        NOT NULL UNIQUE,
    creada_por     INT REFERENCES cuentas (id_cuenta),
    expira_en      TIMESTAMPTZ NOT NULL,
    usada_en       TIMESTAMPTZ,
    creada_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (rol = 'coordinacion' OR id_docente IS NOT NULL)
);

-- ---------------------------------------------------------------------
-- 4) Sesiones
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sesiones (
    id_sesion        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_cuenta        INT         NOT NULL REFERENCES cuentas (id_cuenta) ON DELETE CASCADE,
    hash_token       TEXT        NOT NULL UNIQUE,   -- SHA-256 del token de la cookie
    creada_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
    expira_en        TIMESTAMPTZ NOT NULL,
    ultima_actividad TIMESTAMPTZ NOT NULL DEFAULT now(),
    ip               INET,
    agente           VARCHAR(200),
    revocada_en      TIMESTAMPTZ,
    CHECK (expira_en > creada_en)
);
CREATE INDEX IF NOT EXISTS idx_sesiones_cuenta ON sesiones (id_cuenta) WHERE revocada_en IS NULL;

-- Al cambiar la contraseña se cierran todas las sesiones de esa cuenta
CREATE OR REPLACE FUNCTION fn_cerrar_sesiones_al_cambiar_contrasena()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = itiid, pg_temp
AS $$
BEGIN
    IF NEW.hash_contrasena IS DISTINCT FROM OLD.hash_contrasena THEN
        NEW.contrasena_cambiada := now();
        UPDATE sesiones SET revocada_en = now()
        WHERE id_cuenta = NEW.id_cuenta AND revocada_en IS NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cerrar_sesiones ON cuentas;
CREATE TRIGGER trg_cerrar_sesiones
    BEFORE UPDATE OF hash_contrasena ON cuentas
    FOR EACH ROW EXECUTE FUNCTION fn_cerrar_sesiones_al_cambiar_contrasena();

-- ---------------------------------------------------------------------
-- 5) Eventos de seguridad: solo se pueden AGREGAR
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS eventos_seguridad (
    id_evento   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha       TIMESTAMPTZ NOT NULL DEFAULT now(),
    tipo        VARCHAR(30) NOT NULL CHECK (tipo IN (
                    'registro', 'entrada', 'entrada_fallida', 'cuenta_bloqueada',
                    'salida', 'codigo_enviado', 'codigo_fallido', 'contrasena_cambiada',
                    'mfa_activado', 'mfa_fallido', 'invitacion_creada', 'invitacion_usada',
                    'cuenta_desbloqueada', 'acceso_denegado')),
    id_cuenta   INT REFERENCES cuentas (id_cuenta) ON DELETE SET NULL,
    usuario     VARCHAR(120),           -- lo que escribieron (matrícula o correo), tapado
    ip          INET,
    detalle     VARCHAR(200)
);
CREATE INDEX IF NOT EXISTS idx_eventos_fecha ON eventos_seguridad (fecha DESC);
CREATE INDEX IF NOT EXISTS idx_eventos_tipo  ON eventos_seguridad (tipo, fecha DESC);

CREATE OR REPLACE FUNCTION fn_eventos_solo_agregar()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'La bitácora de seguridad no se puede modificar ni borrar'
        USING ERRCODE = 'IC403';
END;
$$;

DROP TRIGGER IF EXISTS trg_eventos_solo_agregar ON eventos_seguridad;
CREATE TRIGGER trg_eventos_solo_agregar
    BEFORE UPDATE OR DELETE ON eventos_seguridad
    FOR EACH ROW EXECUTE FUNCTION fn_eventos_solo_agregar();

-- ---------------------------------------------------------------------
-- 6) ¿Quién inició sesión? La API lo indica en cada transacción con
--      SELECT set_config('itiid.id_cuenta', '7', true);
--    (el "true" hace que solo dure esa transacción).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cuenta_actual()
RETURNS TABLE (id_cuenta INT, rol VARCHAR, id_estudiante INT, id_docente INT)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    SELECT c.id_cuenta, c.rol, c.id_estudiante, c.id_docente
    FROM cuentas c
    WHERE c.id_cuenta = NULLIF(current_setting('itiid.id_cuenta', true), '')::INT
      AND c.estado = 'activa';
$$;

-- ¿La cuenta actual puede ver esta cita? (lo usan las políticas RLS)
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
           OR (ca.rol = 'estudiante' AND ca.id_estudiante = p_id_estudiante)
    );
    -- En 12 se amplía: los que se unen a una asesoría compartida también la ven
$$;

-- La política anterior de la API veía todo (USING true). Ahora depende
-- de quién inició sesión.
DROP POLICY IF EXISTS citas_api ON citas;
DROP POLICY IF EXISTS citas_api_por_sesion ON citas;
CREATE POLICY citas_api_por_sesion ON citas
    FOR ALL TO rol_api
    USING (puede_ver_cita(id_estudiante, id_docente, id_cita))
    WITH CHECK (puede_ver_cita(id_estudiante, id_docente, id_cita));

-- ---------------------------------------------------------------------
-- 7) Permisos de la API: lo justo
-- ---------------------------------------------------------------------
GRANT SELECT, INSERT ON cuentas TO rol_api;
GRANT UPDATE (hash_contrasena, totp_secreto, totp_activo, intentos_fallidos,
              bloqueada_hasta, ultimo_acceso, estado) ON cuentas TO rol_api;
GRANT SELECT, INSERT ON codigos_verificacion, invitaciones TO rol_api;
GRANT UPDATE (intentos, usado_en) ON codigos_verificacion TO rol_api;
GRANT UPDATE (usada_en) ON invitaciones TO rol_api;
GRANT SELECT, INSERT ON sesiones TO rol_api;
GRANT UPDATE (ultima_actividad, revocada_en) ON sesiones TO rol_api;
GRANT SELECT, INSERT ON eventos_seguridad TO rol_api;      -- sin UPDATE ni DELETE
GRANT SELECT (correo) ON estudiantes TO rol_api;           -- para mandar el código al correo del padrón
GRANT SELECT ON inscripciones TO rol_api;                  -- saber el grupo del estudiante
GRANT EXECUTE ON FUNCTION cuenta_actual(), puede_ver_cita(INT, INT, INT) TO rol_api;
GRANT SELECT ON cuentas, eventos_seguridad TO rol_admin;

COMMIT;

-- Pruebas rápidas
-- 1) La bitácora no se puede borrar (ni siendo dueño):
--    INSERT INTO itiid.eventos_seguridad (tipo, detalle) VALUES ('entrada', 'prueba');
--    DELETE FROM itiid.eventos_seguridad;      -- ERROR: no se puede modificar ni borrar
-- 2) Una contraseña en texto plano no entra:
--    INSERT INTO itiid.cuentas (rol, id_estudiante, correo, hash_contrasena)
--    VALUES ('estudiante', 1, 'x@ids.upchiapas.edu.mx', 'hola123');   -- ERROR: check
