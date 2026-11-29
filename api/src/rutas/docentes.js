// /api/docentes: catálogo de docentes, su horario semanal y su agenda de un día
import { Router } from 'express';
import { consulta } from '../db.js';
import { conCache } from '../cache.js';
import { ErrorHttp } from '../errores.js';
import { esFechaValida, minutos, validarId } from '../validar.js';

const router = Router();

const BLOQUE = 30;           // citas de 30 min en la lista de horas libres

async function existeDocente(id) {
  const docentes = await listarDocentes();
  return docentes.some((d) => d.id_docente === id);
}

function listarDocentes() {
  return conCache('docentes', 60, async () => {
    const { rows } = await consulta(
      `SELECT id_docente, clave_docente, nombre, apellidos,
              nombre || ' ' || apellidos AS nombre_completo, especialidad
       FROM itiid.docentes
       WHERE estado = 'activo'
       ORDER BY id_docente`,
    );
    return rows;
  });
}

// GET /api/docentes
router.get('/', async (req, res) => {
  res.json({ datos: await listarDocentes() });
});

// GET /api/docentes/:id/horario  -> sus clases de la semana
router.get('/:id/horario', async (req, res) => {
  const id = validarId(req.params.id, 'id del docente');
  if (!(await existeDocente(id))) throw new ErrorHttp(404, 'No existe ese docente.');

  const datos = await conCache(`horario:${id}`, 60, async () => {
    const { rows } = await consulta(
      `SELECT num_dia, dia, horario, to_char(hora_inicio, 'HH24:MI') AS hora_inicio,
              materia, grupo, aula
       FROM itiid.vw_carga_docente
       WHERE id_docente = $1
       ORDER BY num_dia, hora_inicio`,
      [id],
    );
    return rows;
  });
  res.json({ id_docente: id, datos });
});

// GET /api/docentes/:id/agenda?fecha=AAAA-MM-DD -> ocupado y libre ese día
router.get('/:id/agenda', async (req, res) => {
  const id = validarId(req.params.id, 'id del docente');
  const { fecha } = req.query;
  if (!esFechaValida(String(fecha || ''))) throw new ErrorHttp(400, 'fecha: formato AAAA-MM-DD.');
  if (!(await existeDocente(id))) throw new ErrorHttp(404, 'No existe ese docente.');

  const { rows } = await consulta(
    `SELECT tipo, to_char(hora_inicio, 'HH24:MI') AS hora_inicio,
            to_char(hora_fin, 'HH24:MI') AS hora_fin, detalle
     FROM itiid.agenda_docente($1, $2)`,
    [id, fecha],
  );

  const diaSemana = new Date(`${fecha}T00:00:00Z`).getUTCDay(); // 0 = domingo
  const hoy = new Date().toISOString().slice(0, 10);
  let nota = null;
  const libres = [];

  if (diaSemana === 0) nota = 'No hay citas en domingo.';
  else if (fecha <= hoy) nota = 'Las citas se agendan a partir de mañana.';
  else {
    // Los ratos libres los calcula la base (horas_libres, sql/10);
    // aquí solo se parten en bloques de 30 minutos para elegir uno.
    const { rows: ratos } = await consulta(
      `SELECT to_char(desde, 'HH24:MI') AS desde, to_char(hasta, 'HH24:MI') AS hasta
       FROM itiid.horas_libres($1, $2, $2)`,
      [id, fecha],
    );
    const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    for (const r of ratos) {
      for (let t = minutos(r.desde); t + BLOQUE <= minutos(r.hasta); t += BLOQUE) {
        libres.push({ hora_inicio: hhmm(t), hora_fin: hhmm(t + BLOQUE) });
      }
    }
    if (!libres.length) {
      const { rows: cal } = await consulta(
        `SELECT descripcion FROM itiid.vw_calendario_activo WHERE tipo = 'dia_inhabil' AND fecha = $1
         UNION ALL
         SELECT 'Fuera del cuatrimestre' FROM itiid.periodos
         WHERE estado = 'activo' AND $1::DATE NOT BETWEEN fecha_inicio AND fecha_fin`,
        [fecha],
      );
      nota = cal.length ? `Sin citas: ${cal[0].descripcion.toLowerCase()}.` : 'Ese día no tiene horas libres.';
    }
  }

  res.json({ id_docente: id, fecha, nota, ocupado: rows, libres });
});

export default router;
