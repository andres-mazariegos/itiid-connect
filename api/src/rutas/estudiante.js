// Rutas del estudiante (con sesión). Todas las consultas de citas van
// por comoCuenta(): la base sabe quién pregunta y la RLS solo le deja
// ver lo suyo, aunque cambie un número en la URL (IDOR).
//
//   GET  /api/mi/perfil            mis docentes, materias y tutora
//   GET  /api/mi/tablero?dias=     ratos en común con cada docente
//   GET  /api/mi/horas?docente&fecha&tipo   bloques de 30 min de un día
//   GET  /api/mi/citas             mis citas (también las compartidas)
//   GET  /api/mi/compartidas       asesorías compartidas a las que me puedo unir
//   POST /api/citas                pedir cita
//   POST /api/citas/:id/unirse     unirme a una asesoría compartida
//   POST /api/citas/:id/cancelar   cancelar la mía
import { Router } from 'express';
import { comoCuenta, pool } from '../db.js';
import { conCache, olvidar } from '../cache.js';
import { ErrorHttp } from '../errores.js';
import { requiere } from '../sesion.js';
import { limiteEscritura, protegerBase } from '../seguridad.js';
import {
  hhmm, minutos, TIPOS, validarFecha, validarId, validarNuevaCita,
} from '../validar.js';

const router = Router();
const soloEstudiante = requiere('estudiante');

async function perfil(idEstudiante) {
  return conCache(`perfil:${idEstudiante}`, 60, async () => {
    const [docentes, materias] = await Promise.all([
      pool.query('SELECT id_docente, docente, clave, materias, es_tutor FROM itiid.docentes_de_estudiante($1)', [idEstudiante]),
      pool.query(
        `SELECT DISTINCT a.id_docente, m.id_materia, m.nombre
         FROM itiid.inscripciones i
         JOIN itiid.periodos p ON p.id_periodo = i.id_periodo AND p.estado = 'activo'
         JOIN itiid.asignaciones a ON a.id_grupo = i.id_grupo AND a.id_periodo = i.id_periodo
         JOIN itiid.materias m ON m.id_materia = a.id_materia
         WHERE i.id_estudiante = $1 ORDER BY m.nombre`,
        [idEstudiante],
      ),
    ]);
    return docentes.rows.map((d) => ({
      ...d,
      materias_lista: materias.rows.filter((m) => m.id_docente === d.id_docente)
        .map((m) => ({ id_materia: m.id_materia, nombre: m.nombre })),
    }));
  });
}

router.get('/mi/perfil', soloEstudiante, async (req, res) => {
  res.json({ docentes: await perfil(req.cuenta.idEstudiante) });
});

// Ratos en común: con la tutora se usan sus horas de tutoría; con los
// demás, sus horas de asesoría. Todo lo calcula horas_en_comun() en SQL.
router.get('/mi/tablero', soloEstudiante, async (req, res) => {
  const dias = req.query.dias === undefined ? 9 : Number(req.query.dias);
  if (!Number.isInteger(dias) || dias < 1 || dias > 31) throw new ErrorHttp(400, 'dias: de 1 a 31.');
  const docentes = await perfil(req.cuenta.idEstudiante);
  const { rows } = await pool.query(
    `SELECT d.id_docente,
            to_char(h.fecha, 'YYYY-MM-DD') AS fecha, to_char(h.desde, 'HH24:MI') AS desde,
            to_char(h.hasta, 'HH24:MI') AS hasta, h.minutos
     FROM itiid.docentes_de_estudiante($1) d
     CROSS JOIN LATERAL itiid.horas_en_comun($1, d.id_docente, CURRENT_DATE, CURRENT_DATE + $2::INT,
                                             CASE WHEN d.es_tutor THEN 'tutoria' ELSE 'asesoria' END) h
     ORDER BY d.id_docente, h.fecha, h.desde`,
    [req.cuenta.idEstudiante, dias],
  );
  res.json({
    dias,
    datos: docentes.map((d) => ({ ...d, libres: rows.filter((r) => r.id_docente === d.id_docente) })),
  });
});

// Bloques de 30 minutos de un día para elegir la hora
router.get('/mi/horas', soloEstudiante, async (req, res) => {
  const idDocente = validarId(req.query.docente, 'docente');
  const fecha = validarFecha(req.query.fecha);
  const tipo = req.query.tipo || 'asesoria';
  if (!TIPOS.includes(tipo)) throw new ErrorHttp(400, 'tipo inválido.');
  const { rows } = await pool.query(
    `SELECT to_char(desde, 'HH24:MI') AS desde, to_char(hasta, 'HH24:MI') AS hasta
     FROM itiid.horas_en_comun($1, $2, $3, $3, $4)`,
    [req.cuenta.idEstudiante, idDocente, fecha, tipo],
  );
  const bloques = [];
  for (const r of rows) {
    for (let t = minutos(r.desde); t + 30 <= minutos(r.hasta); t += 30) bloques.push({ desde: hhmm(t), hasta: hhmm(t + 30) });
  }
  const { rows: bloqueo } = await pool.query('SELECT itiid.dia_bloqueado($1) AS motivo', [fecha]);
  res.json({ fecha, bloques, dia_bloqueado: bloqueo[0].motivo });
});

const COLUMNAS_CITA = `id_cita, to_char(fecha, 'YYYY-MM-DD') AS fecha, horario, docente, id_docente, tipo,
  motivo_catalogo, motivo AS detalle, materia, unidad, estado, observaciones, respuesta, resolucion,
  cupo, ocupados, (id_estudiante <> $1) AS soy_participante`;

router.get('/mi/citas', soloEstudiante, async (req, res) => {
  const datos = await comoCuenta(req.cuenta.idCuenta, async (db) => {
    const { rows } = await db.query(
      `SELECT ${COLUMNAS_CITA} FROM itiid.vw_citas
       ORDER BY (estado IN ('pendiente', 'confirmada') AND fecha >= CURRENT_DATE) DESC, fecha DESC, hora_inicio DESC
       LIMIT 50`,
      [req.cuenta.idEstudiante],
    );
    return rows;
  });
  res.json({ datos });
});

// Asesorías compartidas abiertas de MIS docentes y MIS materias
router.get('/mi/compartidas', soloEstudiante, async (req, res) => {
  const docentes = await perfil(req.cuenta.idEstudiante);
  const pares = docentes.flatMap((d) => d.materias_lista.map((m) => `${d.id_docente}:${m.id_materia}`));
  const { rows } = await comoCuenta(req.cuenta.idCuenta, (db) => db.query(
    `SELECT v.id_cita, v.id_docente, v.docente, v.id_materia, v.materia, v.unidad,
            to_char(v.fecha, 'YYYY-MM-DD') AS fecha, v.desde, v.hasta, v.cupo, v.ocupados
     FROM itiid.vw_compartidas_abiertas v
     WHERE (v.id_docente || ':' || COALESCE(v.id_materia, 0)) = ANY($1)
       AND v.ocupados < v.cupo
       AND NOT EXISTS (SELECT 1 FROM itiid.vw_citas c WHERE c.id_cita = v.id_cita)  -- las que ya veo son mías
     ORDER BY v.fecha, v.desde`,
    [pares],
  ));
  res.json({ datos: rows });
});

router.post('/citas', soloEstudiante, limiteEscritura, protegerBase, async (req, res) => {
  const c = validarNuevaCita(req.body);
  const cita = await comoCuenta(req.cuenta.idCuenta, async (db) => {
    const r = await db.query(
      `SELECT itiid.registrar_cita($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::SMALLINT, $11::SMALLINT) AS id_cita`,
      [req.cuenta.matricula, c.idDocente, c.fecha, c.inicio, c.fin, c.detalle, c.tipo,
        c.idMotivo, c.idMateria, c.unidad, c.cupo],
    );
    const { rows } = await db.query(`SELECT ${COLUMNAS_CITA} FROM itiid.vw_citas WHERE id_cita = $2`,
      [req.cuenta.idEstudiante, r.rows[0].id_cita]);
    return rows[0];
  });
  olvidar('indicadores');
  res.status(201).location(`/api/mi/citas#${cita.id_cita}`).json(cita);
});

router.post('/citas/:id/unirse', soloEstudiante, limiteEscritura, protegerBase, async (req, res) => {
  const id = validarId(req.params.id);
  const lugares = await comoCuenta(req.cuenta.idCuenta, async (db) => {
    const { rows } = await db.query('SELECT itiid.unirse_a_cita($1, $2) AS ocupados', [req.cuenta.matricula, id]);
    return rows[0].ocupados;
  });
  res.json({ mensaje: 'Te uniste a la asesoría.', ocupados: lugares });
});

router.post('/citas/:id/cancelar', soloEstudiante, limiteEscritura, protegerBase, async (req, res) => {
  const id = validarId(req.params.id);
  await comoCuenta(req.cuenta.idCuenta, (db) => db.query('SELECT itiid.cancelar_cita($1)', [id]));
  olvidar('indicadores');
  res.json({ mensaje: 'Cita cancelada.' });
});

export default router;
