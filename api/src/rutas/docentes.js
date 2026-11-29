// /api/docentes: catálogo de docentes, su horario semanal y su agenda de un día
import { Router } from 'express';
import { consulta } from '../db.js';
import { conCache } from '../cache.js';
import { ErrorHttp } from '../errores.js';
import { esFechaValida, minutos, validarId } from '../validar.js';

const router = Router();

const INICIO_DIA = 7 * 60;   // 07:00
const FIN_DIA = 20 * 60;     // 20:00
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
  let libres = [];

  if (diaSemana === 0) nota = 'No hay asesorías en domingo.';
  else if (fecha <= hoy) nota = 'Las citas se agendan a partir de mañana.';
  else {
    for (let t = INICIO_DIA; t + BLOQUE <= FIN_DIA; t += BLOQUE) {
      const choca = rows.some((b) => t < minutos(b.hora_fin) && t + BLOQUE > minutos(b.hora_inicio));
      if (!choca) {
        const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        libres.push({ hora_inicio: hhmm(t), hora_fin: hhmm(t + BLOQUE) });
      }
    }
  }

  res.json({ id_docente: id, fecha, nota, ocupado: rows, libres });
});

export default router;
