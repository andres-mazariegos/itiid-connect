// Rutas públicas: salud, calendario escolar y catálogo de motivos.
import { Router } from 'express';
import { consulta, pool } from '../db.js';
import { conCache } from '../cache.js';
import { estadoBitacora, pingBitacora } from '../bitacora.js';
import { ErrorHttp } from '../errores.js';
import { esFechaValida } from '../validar.js';

const router = Router();
const arranque = new Date().toISOString();

// GET /api/salud -> Railway la usa para saber si la API está viva
router.get('/salud', async (req, res) => {
  const inicio = Date.now();
  let base = 'ok';
  try { await consulta('SELECT 1'); } catch { base = 'sin conexión'; }
  const bitacoraOk = await pingBitacora();
  const b = estadoBitacora();
  res.status(base === 'ok' ? 200 : 503).json({
    estado: base === 'ok' ? 'ok' : 'degradado',
    base,
    base_bitacora: bitacoraOk ? 'ok' : 'sin conexión',
    destino_bitacora: b.destino,
    ms: Date.now() - inicio,
    desde: arranque,
    pool: { total: pool.totalCount, libres: pool.idleCount, esperando: pool.waitingCount },
  });
});

// GET /api/calendario?desde=2026-11-01&hasta=2027-01-31
// Eventos del Calendario Escolar 2026-2027 día por día, más los cuatrimestres
router.get('/calendario', async (req, res) => {
  const desde = req.query.desde || '2026-08-01';
  const hasta = req.query.hasta || '2027-09-30';
  if (!esFechaValida(desde) || !esFechaValida(hasta) || hasta < desde) throw new ErrorHttp(400, 'desde y hasta: AAAA-MM-DD.');
  const datos = await conCache(`calendario:${desde}:${hasta}`, 600, async () => {
    const [dias, periodos] = await Promise.all([
      consulta(
        `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha, tipo, descripcion, bloquea_citas
         FROM itiid.calendario_entre($1, $2)`,
        [desde, hasta],
      ),
      consulta(
        `SELECT nombre, to_char(fecha_inicio, 'YYYY-MM-DD') AS inicio, to_char(fecha_fin, 'YYYY-MM-DD') AS fin, estado,
                to_char(itiid.fin_de_cuatrimestre(fecha_inicio), 'YYYY-MM-DD') AS fin_cuatrimestre
         FROM itiid.periodos WHERE fecha_fin >= $1 AND fecha_inicio <= $2 ORDER BY fecha_inicio`,
        [desde, hasta],
      ),
    ]);
    return { dias: dias.rows, periodos: periodos.rows };
  });
  res.json(datos);
});

router.get('/motivos', async (req, res) => {
  const datos = await conCache('motivos', 600, async () => {
    const { rows } = await consulta(
      'SELECT id_motivo, tipo_cita, nombre, sensible, pide_materia FROM itiid.motivos ORDER BY tipo_cita, orden, nombre',
    );
    return rows;
  });
  res.json({ datos });
});

export default router;
