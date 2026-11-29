// Rutas de sistema: salud, resumen, sesión de docente y bitácora
import { Router } from 'express';
import { consulta, pool } from '../db.js';
import { conCache } from '../cache.js';
import { estadoBitacora, leerBitacora, pingBitacora } from '../bitacora.js';
import { ErrorHttp } from '../errores.js';
import { limiteIntentosToken, requiereToken } from '../seguridad.js';

const router = Router();
const arranque = new Date().toISOString();

// GET /api/salud -> Railway la usa para saber si la API está viva
router.get('/salud', async (req, res) => {
  const inicio = Date.now();
  let base = 'ok';
  try {
    await consulta('SELECT 1');
  } catch {
    base = 'sin conexión';
  }
  const bitacoraOk = await pingBitacora();
  res.status(base === 'ok' ? 200 : 503).json({
    estado: base === 'ok' ? 'ok' : 'degradado',
    base,
    base_bitacora: bitacoraOk ? 'ok' : 'sin conexión',
    ms: Date.now() - inicio,
    desde: arranque,
    pool: { total: pool.totalCount, libres: pool.idleCount, esperando: pool.waitingCount },
    bitacora: estadoBitacora(),
  });
});

// GET /api/resumen -> cuántas citas hay por estado
router.get('/resumen', async (req, res) => {
  const datos = await conCache('resumen', 10, async () => {
    const [estados, tipos] = await Promise.all([
      consulta('SELECT estado, total FROM itiid.vw_resumen_citas'),
      consulta('SELECT tipo, total FROM itiid.vw_citas_por_tipo'),
    ]);
    return { estados: estados.rows, tipos: tipos.rows };
  });
  res.json({ datos: datos.estados, por_tipo: datos.tipos });
});

// GET /api/calendario -> fechas del cuatrimestre activo (captura en SIAUP, inhábiles...)
router.get('/calendario', async (req, res) => {
  const datos = await conCache('calendario', 300, async () => {
    const { rows } = await consulta(
      `SELECT periodo, tipo, to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, dias_restantes
       FROM itiid.vw_calendario_activo ORDER BY fecha`,
    );
    return rows;
  });
  res.json({ datos });
});

// GET /api/sesion -> 204 si la clave de docente es correcta (la usa la página)
router.get('/sesion', limiteIntentosToken, requiereToken, (req, res) => {
  res.status(204).end();
});

// GET /api/bitacora?limite=50 -> últimas peticiones y números de la última hora
// (se leen de MongoDB Atlas con find() y aggregate())
router.get('/bitacora', limiteIntentosToken, requiereToken, async (req, res) => {
  const limite = req.query.limite === undefined ? 50 : Number(req.query.limite);
  if (!Number.isInteger(limite) || limite < 1 || limite > 200) {
    throw new ErrorHttp(400, 'limite: de 1 a 200.');
  }

  const { datos, ultima_hora: ultimaHora } = await leerBitacora(limite);
  res.json({ destino: estadoBitacora().destino, ultima_hora: ultimaHora, datos, cola: estadoBitacora() });
});

// GET /api/historial?limite=30&cita=5 -> cambios de las citas (los guarda un TRIGGER)
router.get('/historial', limiteIntentosToken, requiereToken, async (req, res) => {
  const limite = req.query.limite === undefined ? 30 : Number(req.query.limite);
  if (!Number.isInteger(limite) || limite < 1 || limite > 200) throw new ErrorHttp(400, 'limite: de 1 a 200.');
  const valores = [limite];
  let filtro = '';
  if (req.query.cita !== undefined) {
    const id = Number(req.query.cita);
    if (!Number.isInteger(id) || id < 1) throw new ErrorHttp(400, 'cita: número entero positivo.');
    valores.push(id);
    filtro = 'WHERE id_cita = $2';
  }
  const { rows } = await consulta(
    `SELECT id_historial, fecha, id_cita, operacion, estado_antes, estado_despues, usuario_bd
     FROM itiid.historial_citas ${filtro}
     ORDER BY fecha DESC, id_historial DESC
     LIMIT $1`,
    valores,
  );
  res.json({ datos: rows });
});

export default router;
