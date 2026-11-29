// /api/citas: el CRUD de citas (asesoría, tutoría o revisión de calificación)
//   POST   /api/citas      crear (cualquiera, con su matrícula)
//   GET    /api/citas      leer  (con ?matricula= o con clave de docente)
//   GET    /api/citas/:id  leer una (docente)
//   PATCH  /api/citas/:id  actualizar estado/observaciones (docente)
//   DELETE /api/citas/:id  borrar (docente)
import { Router } from 'express';
import { consulta } from '../db.js';
import { olvidar } from '../cache.js';
import { ErrorHttp } from '../errores.js';
import {
  limiteEscritura, limiteIntentosToken, protegerBase, requiereToken, tokenValido,
} from '../seguridad.js';
import {
  validarCambioCita, validarFiltrosCitas, validarId, validarNuevaCita,
} from '../validar.js';

const router = Router();

const COLUMNAS = `id_cita, fecha, horario, docente, id_docente, matricula, estudiante,
                  tipo, motivo, estado, observaciones`;

async function citaPorId(id) {
  const { rows } = await consulta(`SELECT ${COLUMNAS} FROM itiid.vw_citas WHERE id_cita = $1`, [id]);
  return rows[0];
}

// LEER varias
router.get('/', protegerBase, async (req, res) => {
  const f = validarFiltrosCitas(req.query);
  const esDocente = tokenValido(req);
  if (!esDocente && !f.matricula) {
    throw new ErrorHttp(401, 'Escribe tu matrícula para ver tus citas, o entra como docente.');
  }

  // Armamos el WHERE con parámetros ($1, $2...), nunca pegando texto:
  // así no hay forma de hacer inyección SQL.
  const condiciones = [];
  const valores = [];
  const agregar = (sql, valor) => { valores.push(valor); condiciones.push(sql.replace('?', `$${valores.length}`)); };
  if (f.matricula) agregar('matricula = ?', f.matricula);
  if (f.estado) agregar('estado = ?', f.estado);
  if (f.tipo) agregar('tipo = ?', f.tipo);
  if (f.docente) agregar('id_docente = ?', f.docente);
  if (f.desde) agregar('fecha >= ?', f.desde);
  if (f.hasta) agregar('fecha <= ?', f.hasta);

  valores.push(f.limite, (f.pagina - 1) * f.limite);
  const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
  const { rows } = await consulta(
    `SELECT ${COLUMNAS}, count(*) OVER () AS total
     FROM itiid.vw_citas ${where}
     ORDER BY fecha DESC, hora_inicio DESC
     LIMIT $${valores.length - 1} OFFSET $${valores.length}`,
    valores,
  );

  const total = rows.length ? rows[0].total : 0;
  res.json({
    datos: rows.map(({ total: _t, ...r }) => r),
    pagina: f.pagina,
    limite: f.limite,
    total,
  });
});

// LEER una
router.get('/:id', limiteIntentosToken, requiereToken, async (req, res) => {
  const cita = await citaPorId(validarId(req.params.id));
  if (!cita) throw new ErrorHttp(404, 'No existe esa cita.');
  res.json(cita);
});

// CREAR: toda la validación de horarios la hace registrar_cita() en la base
router.post('/', limiteEscritura, protegerBase, async (req, res) => {
  const c = validarNuevaCita(req.body);
  const { rows } = await consulta(
    'SELECT itiid.registrar_cita($1, $2, $3, $4, $5, $6, $7) AS id_cita',
    [c.matricula, c.idDocente, c.fecha, c.inicio, c.fin, c.motivo, c.tipo],
  );
  olvidar('resumen');
  olvidar('tablero:');
  const nueva = await citaPorId(rows[0].id_cita);
  res.status(201).location(`/api/citas/${nueva.id_cita}`).json(nueva);
});

// ACTUALIZAR
router.patch('/:id', limiteIntentosToken, requiereToken, limiteEscritura, protegerBase, async (req, res) => {
  const id = validarId(req.params.id);
  const cambios = validarCambioCita(req.body);

  const sets = [];
  const valores = [];
  for (const [campo, valor] of Object.entries(cambios)) {
    valores.push(valor);
    sets.push(`${campo} = $${valores.length}`); // campo viene de una lista fija
  }
  valores.push(id);
  const r = await consulta(
    `UPDATE itiid.citas SET ${sets.join(', ')} WHERE id_cita = $${valores.length}`,
    valores,
  );
  if (r.rowCount === 0) throw new ErrorHttp(404, 'No existe esa cita.');
  olvidar('resumen');
  olvidar('tablero:');
  res.json(await citaPorId(id));
});

// BORRAR
router.delete('/:id', limiteIntentosToken, requiereToken, limiteEscritura, protegerBase, async (req, res) => {
  const id = validarId(req.params.id);
  const r = await consulta('DELETE FROM itiid.citas WHERE id_cita = $1', [id]);
  if (r.rowCount === 0) throw new ErrorHttp(404, 'No existe esa cita.');
  olvidar('resumen');
  olvidar('tablero:');
  res.status(204).end();
});

export default router;
