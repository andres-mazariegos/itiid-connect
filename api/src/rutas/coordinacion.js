// Rutas de coordinación (dirección de carrera).
//   GET  /api/coordinacion/indicadores   demanda por materia, tiempos, semanas
//   GET  /api/coordinacion/citas         todas las citas, con filtros
//   GET  /api/coordinacion/docentes      docentes y si ya tienen cuenta
//   POST /api/coordinacion/invitaciones  {rol, id_docente?, correo} -> enlace
//   GET  /api/coordinacion/eventos       bitácora de seguridad
//   GET  /api/coordinacion/historial     cambios de citas (trigger)
//   GET  /api/coordinacion/bitacora      peticiones (MongoDB Atlas)
//   GET  /api/coordinacion/bloqueadas    cuentas en pausa
//   POST /api/coordinacion/cuentas/:id/desbloquear
// Nunca devuelve correos completos ni contraseñas: coordinación cuida el
// sistema, pero no necesita ver datos personales (mínimo privilegio).
import { Router } from 'express';
import config from '../config.js';
import { pool } from '../db.js';
import { conCache, olvidar } from '../cache.js';
import { ErrorHttp } from '../errores.js';
import { enviarCorreo, taparCorreo } from '../correo.js';
import { estadoBitacora, leerBitacora } from '../bitacora.js';
import { registrarEvento } from '../eventos.js';
import { nuevoToken, sha256 } from '../contrasenas.js';
import { requiere } from '../sesion.js';
import { limiteEscritura } from '../seguridad.js';
import { listarCitas } from './docente.js';
import { soloCampos, validarCorreo, validarId } from '../validar.js';

const router = Router();
const soloCoordinacion = requiere('coordinacion');

router.get('/coordinacion/indicadores', soloCoordinacion, async (req, res) => {
  const datos = await conCache('indicadores', 60, async () => {
    await pool.query('SELECT itiid.refrescar_indicadores()');
    const [materias, tiempos, semanas, estados] = await Promise.all([
      pool.query(`SELECT materia, tipo, unidad, total, pendientes, atendidas, canceladas, calificaciones_corregidas,
                         estudiantes_atendidos
                  FROM itiid.mv_demanda_materias m
                  JOIN itiid.periodos p ON p.id_periodo = m.id_periodo AND p.estado = 'activo'
                  ORDER BY total DESC, materia LIMIT 40`),
      pool.query('SELECT materia, citas_confirmadas, horas_promedio FROM itiid.vw_tiempo_respuesta ORDER BY horas_promedio DESC'),
      pool.query("SELECT to_char(semana, 'YYYY-MM-DD') AS semana, asesorias, tutorias, revisiones FROM itiid.vw_demanda_semanal"),
      pool.query('SELECT estado, total FROM itiid.vw_resumen_citas'),
    ]);
    return {
      materias: materias.rows, tiempos: tiempos.rows, semanas: semanas.rows, estados: estados.rows,
      calculado: new Date().toISOString(),
    };
  });
  res.json(datos);
});

router.get('/coordinacion/citas', soloCoordinacion, async (req, res) => {
  res.json(await listarCitas(req));
});

router.get('/coordinacion/docentes', soloCoordinacion, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT d.id_docente, d.clave_docente, d.nombre || ' ' || d.apellidos AS nombre,
            (c.id_cuenta IS NOT NULL) AS tiene_cuenta, c.totp_activo AS mfa
     FROM itiid.docentes d LEFT JOIN itiid.cuentas c ON c.id_docente = d.id_docente
     WHERE d.estado = 'activo' ORDER BY d.id_docente`,
  );
  res.json({ datos: rows });
});

router.post('/coordinacion/invitaciones', soloCoordinacion, limiteEscritura, async (req, res) => {
  soloCampos(req.body, ['rol', 'id_docente', 'correo']);
  const rol = req.body.rol || 'docente';
  if (!['docente', 'coordinacion'].includes(rol)) throw new ErrorHttp(400, 'rol: docente o coordinacion.');
  const correo = validarCorreo(req.body.correo);
  const idDocente = req.body.id_docente === undefined || req.body.id_docente === null ? null : validarId(req.body.id_docente, 'id_docente');
  if (rol === 'docente' && !idDocente) throw new ErrorHttp(400, 'Elige al docente.');
  const token = nuevoToken();
  await pool.query(
    `INSERT INTO itiid.invitaciones (rol, id_docente, correo, hash_token, creada_por, expira_en)
     VALUES ($1, $2, $3, $4, $5, now() + INTERVAL '72 hours')`,
    [rol, idDocente, correo, sha256(token), req.cuenta.idCuenta],
  );
  const enlace = `${config.appUrl}/#invitacion=${token}`;
  registrarEvento('invitacion_creada', { idCuenta: req.cuenta.idCuenta, usuario: correo, ip: req.ip, detalle: rol });
  let enviado = true;
  await enviarCorreo({
    para: correo,
    asunto: 'Invitación a ITIID Connect',
    parrafos: [
      'La coordinación de la carrera te invitó a ITIID Connect, donde los estudiantes de ITIID piden asesorías, tutorías y revisiones de calificación.',
      `Crea tu contraseña aquí (el enlace sirve una vez y vence en 72 horas): ${enlace}`,
    ],
  }).catch(() => { enviado = false; });
  // El enlace se muestra una sola vez a coordinación, por si el correo no llega
  res.status(201).json({ enlace, correo: taparCorreo(correo), enviado, vence_en_horas: 72 });
});

router.get('/coordinacion/eventos', soloCoordinacion, async (req, res) => {
  const limite = Math.min(Number(req.query.limite) || 50, 200);
  const soloAlertas = req.query.alertas === '1';
  const { rows } = await pool.query(
    `SELECT id_evento, fecha, tipo, id_cuenta, usuario, host(ip) AS ip, detalle
     FROM itiid.eventos_seguridad
     ${soloAlertas ? "WHERE tipo IN ('entrada_fallida', 'cuenta_bloqueada', 'codigo_fallido', 'mfa_fallido', 'acceso_denegado')" : ''}
     ORDER BY fecha DESC LIMIT $1`,
    [limite],
  );
  res.json({ datos: rows });
});

router.get('/coordinacion/historial', soloCoordinacion, async (req, res) => {
  const limite = Math.min(Number(req.query.limite) || 30, 200);
  const { rows } = await pool.query(
    `SELECT id_historial, fecha, id_cita, operacion, estado_antes, estado_despues, usuario_bd, id_cuenta
     FROM itiid.historial_citas ORDER BY fecha DESC, id_historial DESC LIMIT $1`,
    [limite],
  );
  res.json({ datos: rows });
});

router.get('/coordinacion/bitacora', soloCoordinacion, async (req, res) => {
  const limite = Math.min(Number(req.query.limite) || 30, 200);
  const { datos, ultima_hora: ultimaHora } = await leerBitacora(limite);
  res.json({ destino: estadoBitacora().destino, ultima_hora: ultimaHora, datos, cola: estadoBitacora() });
});

router.get('/coordinacion/bloqueadas', soloCoordinacion, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id_cuenta, rol, correo, bloqueada_hasta FROM itiid.cuentas
     WHERE bloqueada_hasta > now() ORDER BY bloqueada_hasta DESC`,
  );
  res.json({ datos: rows.map((r) => ({ ...r, correo: taparCorreo(r.correo) })) });
});

router.post('/coordinacion/cuentas/:id/desbloquear', soloCoordinacion, limiteEscritura, async (req, res) => {
  const id = validarId(req.params.id);
  const r = await pool.query('UPDATE itiid.cuentas SET bloqueada_hasta = NULL, intentos_fallidos = 0 WHERE id_cuenta = $1', [id]);
  if (!r.rowCount) throw new ErrorHttp(404, 'No existe esa cuenta.');
  registrarEvento('cuenta_desbloqueada', { idCuenta: id, ip: req.ip, detalle: `por cuenta ${req.cuenta.idCuenta}` });
  olvidar('indicadores');
  res.json({ mensaje: 'Cuenta desbloqueada.' });
});

export default router;
