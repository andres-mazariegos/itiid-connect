// Rutas del docente (y de coordinación, que puede atender cualquier cita).
//   GET   /api/docente/citas?estado=&tipo=&desde=&hasta=&pagina=
//   PATCH /api/docente/citas/:id   {estado, observaciones, respuesta, resolucion}
//   GET   /api/docente/horas        mis horas de atención
//   PUT   /api/docente/horas        {bloques:[{dia, desde, hasta, para}]}
// La RLS de la base hace que un docente solo vea y cambie SUS citas; la
// máquina de estados (trigger) decide qué cambios de estado se permiten.
import { Router } from 'express';
import { comoCuenta, pool } from '../db.js';
import { olvidar } from '../cache.js';
import { ErrorHttp } from '../errores.js';
import { avisarCambio } from '../notificar.js';
import { requiere } from '../sesion.js';
import { limiteEscritura, protegerBase } from '../seguridad.js';
import {
  ESTADOS, paginacion, TIPOS, validarFecha, validarHorasAtencion, validarId, validarRespuestaDocente,
} from '../validar.js';

const router = Router();
const soloDocente = requiere('docente', 'coordinacion');

export async function listarCitas(req, filtrosExtra = {}) {
  const { limite, pagina, desplazamiento } = paginacion(req.query);
  const condiciones = [];
  const valores = [];
  const agregar = (sql, v) => { valores.push(v); condiciones.push(sql.replace('?', `$${valores.length}`)); };
  const q = { ...req.query, ...filtrosExtra };
  if (q.estado !== undefined) { if (!ESTADOS.includes(q.estado)) throw new ErrorHttp(400, 'estado inválido.'); agregar('estado = ?', q.estado); }
  if (q.tipo !== undefined) { if (!TIPOS.includes(q.tipo)) throw new ErrorHttp(400, 'tipo inválido.'); agregar('tipo = ?', q.tipo); }
  if (q.docente !== undefined) agregar('id_docente = ?', validarId(q.docente, 'docente'));
  if (q.desde !== undefined) agregar('fecha >= ?', validarFecha(q.desde, 'desde'));
  if (q.hasta !== undefined) agregar('fecha <= ?', validarFecha(q.hasta, 'hasta'));
  const donde = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
  return comoCuenta(req.cuenta.idCuenta, async (db) => {
    const [datos, total] = await Promise.all([
      db.query(
        `SELECT id_cita, to_char(fecha, 'YYYY-MM-DD') AS fecha, horario, docente, id_docente, matricula, estudiante,
                tipo, motivo_catalogo, motivo AS detalle, materia, unidad, estado, observaciones, respuesta,
                resolucion, cupo, ocupados
         FROM itiid.vw_citas ${donde}
         ORDER BY (estado = 'pendiente') DESC, fecha, hora_inicio
         LIMIT ${limite} OFFSET ${desplazamiento}`,
        valores,
      ),
      db.query(`SELECT COUNT(*)::INT AS n FROM itiid.vw_citas ${donde}`, valores),
    ]);
    return { datos: datos.rows, total: total.rows[0].n, pagina, limite };
  });
}

router.get('/docente/citas', soloDocente, async (req, res) => {
  res.json(await listarCitas(req));
});

router.patch('/docente/citas/:id', soloDocente, limiteEscritura, protegerBase, async (req, res) => {
  const id = validarId(req.params.id);
  const cambios = validarRespuestaDocente(req.body);
  const columnas = Object.keys(cambios);
  const sets = columnas.map((c, i) => `${c} = $${i + 2}`).join(', ');
  const cita = await comoCuenta(req.cuenta.idCuenta, async (db) => {
    // La RLS hace que el UPDATE solo encuentre la cita si es de este docente
    const r = await db.query(`UPDATE itiid.citas SET ${sets} WHERE id_cita = $1 RETURNING id_cita, estado`,
      [id, ...columnas.map((c) => cambios[c])]);
    if (r.rowCount === 0) throw new ErrorHttp(404, 'No existe esa cita.');
    if (cambios.estado) await avisarCambio(db, id);
    return r.rows[0];
  });
  olvidar('indicadores');
  res.json(cita);
});

router.get('/docente/horas', soloDocente, async (req, res) => {
  if (!req.cuenta.idDocente) throw new ErrorHttp(404, 'Tu cuenta no está ligada a un docente.');
  const { rows } = await pool.query(
    `SELECT dia, to_char(lower(horas), 'HH24:MI') AS desde, to_char(upper(horas), 'HH24:MI') AS hasta, para
     FROM itiid.horas_atencion WHERE id_docente = $1 ORDER BY para, dia, lower(horas)`,
    [req.cuenta.idDocente],
  );
  res.json({ bloques: rows });
});

router.put('/docente/horas', soloDocente, limiteEscritura, async (req, res) => {
  if (!req.cuenta.idDocente) throw new ErrorHttp(404, 'Tu cuenta no está ligada a un docente.');
  const bloques = validarHorasAtencion(req.body);
  await comoCuenta(req.cuenta.idCuenta, async (db) => {
    await db.query('DELETE FROM itiid.horas_atencion WHERE id_docente = $1', [req.cuenta.idDocente]);
    for (const b of bloques) {
      // Si dos bloques se enciman, la restricción EXCLUDE responde 23P01
      await db.query(
        "INSERT INTO itiid.horas_atencion (id_docente, dia, horas, para) VALUES ($1, $2, itiid.rango_horas($3::TIME, $4::TIME, '[)'), $5)",
        [req.cuenta.idDocente, b.dia, b.desde, b.hasta, b.para],
      );
    }
  }).catch((err) => {
    if (err.code === '23P01') throw new ErrorHttp(409, 'Dos de tus bloques se enciman el mismo día.');
    throw err;
  });
  res.json({ mensaje: 'Horas de atención guardadas.', bloques: bloques.length });
});

export default router;
