// /api/auth: cuentas propias, sin depender de SIAUP.
//
// Registro del estudiante (comprueba que la matrícula es suya):
//   1. POST /registro/codigo     {matricula}
//      La base busca la matrícula en el padrón y manda un código de 6
//      dígitos al correo institucional QUE YA TIENE REGISTRADO. Nadie
//      escribe el correo: así no se puede registrar la matrícula de otro.
//   2. POST /registro/confirmar  {matricula, codigo, contrasena}
//
// Docentes y coordinación entran por invitación (enlace de un solo uso).
//
// Siempre la misma respuesta exista o no la matrícula o el correo, para
// que nadie averigüe quién tiene cuenta (enumeración de usuarios).
import { Router } from 'express';
import { pool } from '../db.js';
import { ErrorHttp } from '../errores.js';
import { enviarCorreo, taparCorreo } from '../correo.js';
import { registrarEvento } from '../eventos.js';
import {
  hashContrasena, hmacCodigo, mismoHmac, nuevoCodigo, revisarContrasena, sha256,
  verificarContrasena, verificarFicticio,
} from '../contrasenas.js';
import { abrirSesion, cerrarSesion, requiere } from '../sesion.js';
import { nuevoSecreto, uriTotp, verificarTotp } from '../totp.js';
import { limiteAuth, limiteCodigos } from '../seguridad.js';
import {
  RE_MATRICULA, soloCampos, usuarioDeEntrada,
} from '../validar.js';

const router = Router();
const INTENTOS_MAX = 5;
const PAUSA_MIN = 15;

const MENSAJE_CODIGO = 'Si la matrícula está en el padrón de la universidad, te enviamos un código de 6 dígitos a tu correo institucional. Vence en 10 minutos.';
const MENSAJE_ENTRADA = 'Usuario o contraseña incorrectos.';

function exigirContrasena(contrasena, datos) {
  const p = revisarContrasena(contrasena, datos);
  if (p.length) throw new ErrorHttp(400, 'La contraseña no cumple la política.', p);
}

// Crea y manda un código; si ya se mandaron 3 en la última hora, no manda más
async function mandarCodigo(proposito, correo, matricula) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::INT AS n FROM itiid.codigos_verificacion
     WHERE correo = $1 AND proposito = $2 AND creado_en > now() - INTERVAL '1 hour'`,
    [correo, proposito],
  );
  if (rows[0].n >= 3) return;
  const codigo = nuevoCodigo();
  await pool.query(
    `INSERT INTO itiid.codigos_verificacion (proposito, correo, hash_codigo, expira_en)
     VALUES ($1, $2, $3, now() + INTERVAL '10 minutes')`,
    [proposito, correo, hmacCodigo(correo, codigo)],
  );
  const accion = proposito === 'registro' ? 'crear tu cuenta' : 'cambiar tu contraseña';
  await enviarCorreo({
    para: correo,
    asunto: `${codigo} es tu código de ITIID Connect`,
    titulo: 'Tu código de verificación',
    parrafos: [
      `Tu código para ${accion} en ITIID Connect es: ${codigo}`,
      'Vence en 10 minutos y solo sirve una vez. Nadie de la universidad te lo va a pedir.',
      matricula ? `Matrícula: ${matricula}.` : '',
    ].filter(Boolean),
  });
  registrarEvento('codigo_enviado', { usuario: correo, detalle: proposito });
}

// Revisa el código más reciente; suma intentos si está mal
async function usarCodigo(proposito, correo, codigo, ip) {
  if (!/^\d{6}$/.test(String(codigo || ''))) throw new ErrorHttp(400, 'El código son 6 dígitos.');
  const { rows } = await pool.query(
    `SELECT id_codigo, hash_codigo, intentos FROM itiid.codigos_verificacion
     WHERE correo = $1 AND proposito = $2 AND usado_en IS NULL AND expira_en > now()
     ORDER BY creado_en DESC LIMIT 1`,
    [correo, proposito],
  );
  const c = rows[0];
  if (!c || c.intentos >= INTENTOS_MAX) throw new ErrorHttp(400, 'El código es incorrecto o ya venció. Pide uno nuevo.');
  if (!mismoHmac(c.hash_codigo, hmacCodigo(correo, codigo))) {
    await pool.query('UPDATE itiid.codigos_verificacion SET intentos = intentos + 1 WHERE id_codigo = $1', [c.id_codigo]);
    registrarEvento('codigo_fallido', { usuario: correo, ip, detalle: proposito });
    throw new ErrorHttp(400, 'El código es incorrecto o ya venció. Pide uno nuevo.');
  }
  await pool.query('UPDATE itiid.codigos_verificacion SET usado_en = now() WHERE id_codigo = $1', [c.id_codigo]);
}

async function estudiantePorMatricula(matricula) {
  const { rows } = await pool.query(
    `SELECT e.id_estudiante, e.matricula, lower(e.correo) AS correo, c.id_cuenta
     FROM itiid.estudiantes e
     LEFT JOIN itiid.cuentas c ON c.id_estudiante = e.id_estudiante
     WHERE e.matricula = $1 AND e.estado = 'activo'`,
    [matricula],
  );
  return rows[0] || null;
}

// ---------------------------------------------------------------------
// Registro de estudiantes
// ---------------------------------------------------------------------
router.post('/registro/codigo', limiteCodigos, async (req, res) => {
  soloCampos(req.body, ['matricula']);
  const { matricula } = req.body;
  if (!RE_MATRICULA.test(String(matricula || ''))) throw new ErrorHttp(400, 'La matrícula son 6 dígitos.');
  const est = await estudiantePorMatricula(matricula);
  if (est && !est.id_cuenta) {
    await mandarCodigo('registro', est.correo, matricula).catch((err) => {
      console.error(JSON.stringify({ nivel: 'error', evento: 'correo', mensaje: err.message }));
    });
  }
  // Siempre la misma respuesta, exista o no la matrícula
  res.json({ mensaje: MENSAJE_CODIGO, correo: taparCorreo(`${matricula}@ids.upchiapas.edu.mx`) });
});

router.post('/registro/confirmar', limiteAuth, async (req, res) => {
  soloCampos(req.body, ['matricula', 'codigo', 'contrasena']);
  const { matricula, codigo, contrasena } = req.body;
  if (!RE_MATRICULA.test(String(matricula || ''))) throw new ErrorHttp(400, 'La matrícula son 6 dígitos.');
  const est = await estudiantePorMatricula(matricula);
  if (!est || est.id_cuenta) throw new ErrorHttp(400, 'El código es incorrecto o ya venció. Pide uno nuevo.');
  exigirContrasena(contrasena, { matricula, correo: est.correo });
  await usarCodigo('registro', est.correo, codigo, req.ip);

  const hashC = await hashContrasena(contrasena);
  const { rows } = await pool.query(
    `INSERT INTO itiid.cuentas (rol, id_estudiante, correo, hash_contrasena)
     VALUES ('estudiante', $1, $2, $3) RETURNING id_cuenta`,
    [est.id_estudiante, est.correo, hashC],
  );
  registrarEvento('registro', { idCuenta: rows[0].id_cuenta, usuario: matricula, ip: req.ip });
  await abrirSesion(req, res, rows[0].id_cuenta);
  res.status(201).json({ mensaje: 'Cuenta creada.' });
});

// ---------------------------------------------------------------------
// Entrar y salir
// ---------------------------------------------------------------------
router.post('/entrar', limiteAuth, async (req, res) => {
  soloCampos(req.body, ['usuario', 'contrasena', 'codigo_mfa']);
  const { contrasena, codigo_mfa: codigoMfa } = req.body;
  const quien = usuarioDeEntrada(req.body.usuario);
  if (typeof contrasena !== 'string' || !contrasena || contrasena.length > 128) {
    throw new ErrorHttp(400, 'Escribe tu contraseña.');
  }

  const { rows } = await pool.query(
    `SELECT c.id_cuenta, c.hash_contrasena, c.totp_activo, c.totp_secreto, c.estado,
            c.intentos_fallidos, c.bloqueada_hasta,
            CEIL(EXTRACT(EPOCH FROM (c.bloqueada_hasta - now())) / 60)::INT AS minutos_bloqueo
     FROM itiid.cuentas c
     LEFT JOIN itiid.estudiantes e ON e.id_estudiante = c.id_estudiante
     WHERE ($1::TEXT IS NOT NULL AND e.matricula = $1) OR ($2::TEXT IS NOT NULL AND c.correo = $2)`,
    [quien.matricula || null, quien.correo || null],
  );
  const cuenta = rows[0];
  const usuario = quien.matricula || quien.correo;

  if (!cuenta || cuenta.estado !== 'activa') {
    await verificarFicticio(contrasena);
    registrarEvento('entrada_fallida', { usuario, ip: req.ip, detalle: 'usuario inexistente' });
    throw new ErrorHttp(401, MENSAJE_ENTRADA);
  }
  if (cuenta.bloqueada_hasta && cuenta.minutos_bloqueo > 0) {
    throw new ErrorHttp(429, `Por seguridad, esta cuenta está en pausa. Intenta en ${cuenta.minutos_bloqueo} min.`);
  }

  const bien = await verificarContrasena(cuenta.hash_contrasena, contrasena);
  const mfaPendiente = bien && cuenta.totp_activo && !codigoMfa;
  const mfaBien = !cuenta.totp_activo || (codigoMfa && verificarTotp(cuenta.totp_secreto, codigoMfa));

  if (mfaPendiente) return res.json({ requiere_mfa: true });

  if (!bien || !mfaBien) {
    const intentos = cuenta.intentos_fallidos + 1;
    if (intentos >= INTENTOS_MAX) {
      await pool.query(
        `UPDATE itiid.cuentas SET intentos_fallidos = 0, bloqueada_hasta = now() + make_interval(mins => $2)
         WHERE id_cuenta = $1`,
        [cuenta.id_cuenta, PAUSA_MIN],
      );
      registrarEvento('cuenta_bloqueada', { idCuenta: cuenta.id_cuenta, usuario, ip: req.ip, detalle: `${INTENTOS_MAX} intentos fallidos` });
      throw new ErrorHttp(429, `Por seguridad, esta cuenta queda en pausa ${PAUSA_MIN} minutos.`);
    }
    await pool.query('UPDATE itiid.cuentas SET intentos_fallidos = $2 WHERE id_cuenta = $1', [cuenta.id_cuenta, intentos]);
    registrarEvento(bien ? 'mfa_fallido' : 'entrada_fallida', { idCuenta: cuenta.id_cuenta, usuario, ip: req.ip });
    throw new ErrorHttp(401, bien ? 'El código de verificación en dos pasos no es correcto.' : MENSAJE_ENTRADA);
  }

  await pool.query('UPDATE itiid.cuentas SET intentos_fallidos = 0, bloqueada_hasta = NULL WHERE id_cuenta = $1', [cuenta.id_cuenta]);
  await abrirSesion(req, res, cuenta.id_cuenta);
  registrarEvento('entrada', { idCuenta: cuenta.id_cuenta, usuario, ip: req.ip });
  res.json({ mensaje: 'Sesión iniciada.' });
});

router.post('/salir', async (req, res) => {
  await cerrarSesion(req, res);
  if (req.cuenta) registrarEvento('salida', { idCuenta: req.cuenta.idCuenta, ip: req.ip });
  res.status(204).end();
});

// ¿Quién soy? (la página lo pide al cargar)
router.get('/yo', async (req, res) => {
  if (!req.cuenta) return res.json({ sesion: false });
  const c = req.cuenta;
  const datos = { sesion: true, rol: c.rol, correo: c.correo, mfa: c.totpActivo };
  if (c.rol === 'estudiante') {
    const { rows } = await pool.query(
      `SELECT e.matricula, e.nombre, e.apellidos, g.nombre_grupo AS grupo, g.carrera, p.nombre AS periodo,
              t.nombre || ' ' || t.apellidos AS tutor
       FROM itiid.estudiantes e
       LEFT JOIN itiid.inscripciones i ON i.id_estudiante = e.id_estudiante
            AND i.id_periodo IN (SELECT id_periodo FROM itiid.periodos WHERE estado = 'activo')
       LEFT JOIN itiid.grupos g ON g.id_grupo = i.id_grupo
       LEFT JOIN itiid.periodos p ON p.id_periodo = i.id_periodo
       LEFT JOIN itiid.docentes t ON t.id_docente = g.id_tutor
       WHERE e.id_estudiante = $1`,
      [c.idEstudiante],
    );
    Object.assign(datos, rows[0]);
  } else if (c.idDocente) {
    const { rows } = await pool.query(
      "SELECT nombre, apellidos, clave_docente FROM itiid.docentes WHERE id_docente = $1", [c.idDocente],
    );
    Object.assign(datos, rows[0]);
  }
  res.json(datos);
});

// ---------------------------------------------------------------------
// Recuperar la contraseña (código al correo de la cuenta)
// ---------------------------------------------------------------------
async function cuentaPorUsuario(valor) {
  const quien = usuarioDeEntrada(valor);
  const { rows } = await pool.query(
    `SELECT c.id_cuenta, c.correo, e.matricula FROM itiid.cuentas c
     LEFT JOIN itiid.estudiantes e ON e.id_estudiante = c.id_estudiante
     WHERE c.estado = 'activa' AND (($1::TEXT IS NOT NULL AND e.matricula = $1) OR ($2::TEXT IS NOT NULL AND c.correo = $2))`,
    [quien.matricula || null, quien.correo || null],
  );
  return rows[0] || null;
}

router.post('/recuperar/codigo', limiteCodigos, async (req, res) => {
  soloCampos(req.body, ['usuario']);
  const cuenta = await cuentaPorUsuario(req.body.usuario);
  if (cuenta) {
    await mandarCodigo('recuperacion', cuenta.correo, cuenta.matricula).catch((err) => {
      console.error(JSON.stringify({ nivel: 'error', evento: 'correo', mensaje: err.message }));
    });
  }
  res.json({ mensaje: 'Si existe una cuenta con ese usuario, le enviamos un código a su correo. Vence en 10 minutos.' });
});

router.post('/recuperar/confirmar', limiteAuth, async (req, res) => {
  soloCampos(req.body, ['usuario', 'codigo', 'contrasena']);
  const cuenta = await cuentaPorUsuario(req.body.usuario);
  if (!cuenta) throw new ErrorHttp(400, 'El código es incorrecto o ya venció. Pide uno nuevo.');
  exigirContrasena(req.body.contrasena, { matricula: cuenta.matricula || '', correo: cuenta.correo });
  await usarCodigo('recuperacion', cuenta.correo, req.body.codigo, req.ip);
  // El trigger de la base cierra todas las sesiones abiertas de esa cuenta
  await pool.query(
    'UPDATE itiid.cuentas SET hash_contrasena = $2, intentos_fallidos = 0, bloqueada_hasta = NULL WHERE id_cuenta = $1',
    [cuenta.id_cuenta, await hashContrasena(req.body.contrasena)],
  );
  registrarEvento('contrasena_cambiada', { idCuenta: cuenta.id_cuenta, ip: req.ip, detalle: 'recuperación' });
  await abrirSesion(req, res, cuenta.id_cuenta);
  res.json({ mensaje: 'Contraseña cambiada. Se cerraron tus otras sesiones.' });
});

// Cambiar la contraseña con sesión abierta
router.post('/contrasena', requiere('estudiante', 'docente', 'coordinacion'), limiteAuth, async (req, res) => {
  soloCampos(req.body, ['actual', 'nueva']);
  const { rows } = await pool.query('SELECT hash_contrasena FROM itiid.cuentas WHERE id_cuenta = $1', [req.cuenta.idCuenta]);
  if (!(await verificarContrasena(rows[0].hash_contrasena, String(req.body.actual || '')))) {
    throw new ErrorHttp(400, 'La contraseña actual no es correcta.');
  }
  exigirContrasena(req.body.nueva, { matricula: req.cuenta.matricula || '', correo: req.cuenta.correo });
  await pool.query('UPDATE itiid.cuentas SET hash_contrasena = $2 WHERE id_cuenta = $1',
    [req.cuenta.idCuenta, await hashContrasena(req.body.nueva)]);
  registrarEvento('contrasena_cambiada', { idCuenta: req.cuenta.idCuenta, ip: req.ip });
  await abrirSesion(req, res, req.cuenta.idCuenta);
  res.json({ mensaje: 'Contraseña cambiada. Se cerraron tus otras sesiones.' });
});

// ---------------------------------------------------------------------
// Invitaciones (docentes y coordinación)
// ---------------------------------------------------------------------
async function invitacionVigente(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const { rows } = await pool.query(
    `SELECT i.id_invitacion, i.rol, i.id_docente, i.correo, d.nombre, d.apellidos
     FROM itiid.invitaciones i LEFT JOIN itiid.docentes d ON d.id_docente = i.id_docente
     WHERE i.hash_token = $1 AND i.usada_en IS NULL AND i.expira_en > now()`,
    [sha256(token)],
  );
  return rows[0] || null;
}

router.post('/invitacion/ver', limiteAuth, async (req, res) => {
  soloCampos(req.body, ['token']);
  const inv = await invitacionVigente(req.body.token);
  if (!inv) throw new ErrorHttp(404, 'La invitación no existe, ya se usó o venció. Pide otra a coordinación.');
  res.json({
    rol: inv.rol,
    correo: taparCorreo(inv.correo),
    nombre: inv.nombre ? `${inv.nombre} ${inv.apellidos}` : null,
  });
});

router.post('/invitacion/aceptar', limiteAuth, async (req, res) => {
  soloCampos(req.body, ['token', 'contrasena']);
  const inv = await invitacionVigente(req.body.token);
  if (!inv) throw new ErrorHttp(404, 'La invitación no existe, ya se usó o venció. Pide otra a coordinación.');
  exigirContrasena(req.body.contrasena, { correo: inv.correo });
  const cliente = await pool.connect();
  let idCuenta;
  try {
    await cliente.query('BEGIN');
    const usada = await cliente.query(
      'UPDATE itiid.invitaciones SET usada_en = now() WHERE id_invitacion = $1 AND usada_en IS NULL',
      [inv.id_invitacion],
    );
    if (usada.rowCount !== 1) throw new ErrorHttp(409, 'Esa invitación ya se usó.');
    const r = await cliente.query(
      `INSERT INTO itiid.cuentas (rol, id_docente, correo, hash_contrasena)
       VALUES ($1, $2, $3, $4) RETURNING id_cuenta`,
      [inv.rol, inv.id_docente, inv.correo, await hashContrasena(req.body.contrasena)],
    );
    idCuenta = r.rows[0].id_cuenta;
    await cliente.query('COMMIT');
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') throw new ErrorHttp(409, 'Ya existe una cuenta con ese correo o para ese docente.');
    throw err;
  } finally {
    cliente.release();
  }
  registrarEvento('invitacion_usada', { idCuenta, usuario: inv.correo, ip: req.ip, detalle: inv.rol });
  await abrirSesion(req, res, idCuenta);
  res.status(201).json({ mensaje: 'Cuenta creada.' });
});

// ---------------------------------------------------------------------
// Verificación en dos pasos (docentes y coordinación)
// ---------------------------------------------------------------------
router.post('/mfa/preparar', requiere('docente', 'coordinacion'), async (req, res) => {
  if (req.cuenta.totpActivo) throw new ErrorHttp(409, 'Ya tienes activada la verificación en dos pasos.');
  const secreto = nuevoSecreto();
  await pool.query('UPDATE itiid.cuentas SET totp_secreto = $2 WHERE id_cuenta = $1', [req.cuenta.idCuenta, secreto]);
  res.json({ secreto, uri: uriTotp(secreto, req.cuenta.correo) });
});

router.post('/mfa/activar', requiere('docente', 'coordinacion'), limiteAuth, async (req, res) => {
  soloCampos(req.body, ['codigo']);
  const { rows } = await pool.query('SELECT totp_secreto FROM itiid.cuentas WHERE id_cuenta = $1', [req.cuenta.idCuenta]);
  if (!rows[0].totp_secreto || !verificarTotp(rows[0].totp_secreto, req.body.codigo)) {
    throw new ErrorHttp(400, 'El código no coincide. Revisa la hora de tu celular y vuelve a intentar.');
  }
  await pool.query('UPDATE itiid.cuentas SET totp_activo = true WHERE id_cuenta = $1', [req.cuenta.idCuenta]);
  registrarEvento('mfa_activado', { idCuenta: req.cuenta.idCuenta, ip: req.ip });
  res.json({ mensaje: 'Verificación en dos pasos activada.' });
});

export default router;
