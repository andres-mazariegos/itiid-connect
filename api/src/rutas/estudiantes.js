// /api/estudiantes: identificarse SOLO con la matrícula (sin cuentas ni contraseñas).
//   GET /api/estudiantes/:matricula          -> quién eres (nombre + inicial), tu grupo,
//                                               tus docentes del cuatrimestre y tu tutor
//   GET /api/estudiantes/:matricula/tablero  -> los próximos ratos libres de cada uno
//                                               de tus docentes (lo calcula la base)
// Todo lo arma PostgreSQL con perfil_estudiante(), docentes_de_estudiante()
// y horas_libres() (sql/10). La API solo valida y responde.
import { Router } from 'express';
import { consulta } from '../db.js';
import { conCache } from '../cache.js';
import { ErrorHttp } from '../errores.js';
import { limiteIdentificacion } from '../seguridad.js';
import { RE_MATRICULA } from '../validar.js';

const router = Router();

function validarMatricula(valor) {
  if (!RE_MATRICULA.test(String(valor))) throw new ErrorHttp(400, 'La matrícula son 6 dígitos.');
  return String(valor);
}

async function perfil(matricula) {
  const { rows } = await consulta(
    `SELECT matricula, nombre, grupo, carrera, periodo, id_tutor, tutor
     FROM itiid.perfil_estudiante($1)`,
    [matricula],
  );
  // Mismo mensaje si no existe o si está dado de baja: no damos pistas
  if (!rows.length) throw new ErrorHttp(404, 'No encontramos esa matrícula en el cuatrimestre activo.');
  return rows[0];
}

router.get('/:matricula', limiteIdentificacion, async (req, res) => {
  const matricula = validarMatricula(req.params.matricula);
  const estudiante = await perfil(matricula);
  const { rows: docentes } = await consulta(
    'SELECT id_docente, docente, clave, materias, es_tutor FROM itiid.docentes_de_estudiante($1)',
    [matricula],
  );
  res.json({ estudiante, docentes });
});

// ?dias=8 (1 a 21): cuántos días hacia adelante buscar
router.get('/:matricula/tablero', limiteIdentificacion, async (req, res) => {
  const matricula = validarMatricula(req.params.matricula);
  const dias = req.query.dias === undefined ? 8 : Number(req.query.dias);
  if (!Number.isInteger(dias) || dias < 1 || dias > 21) throw new ErrorHttp(400, 'dias: de 1 a 21.');
  await perfil(matricula);

  const datos = await conCache(`tablero:${matricula}:${dias}`, 20, async () => {
    // LATERAL: por cada docente, todos sus ratos libres en esos días
    const { rows } = await consulta(
      `SELECT d.id_docente, d.docente, d.clave, d.materias, d.es_tutor,
              to_char(l.fecha, 'YYYY-MM-DD') AS fecha,
              to_char(l.desde, 'HH24:MI') AS desde,
              to_char(l.hasta, 'HH24:MI') AS hasta,
              l.minutos
       FROM itiid.docentes_de_estudiante($1) d
       LEFT JOIN LATERAL (
         SELECT * FROM itiid.horas_libres(d.id_docente, CURRENT_DATE, CURRENT_DATE + $2::INT)
       ) l ON true
       ORDER BY d.es_tutor DESC, d.docente, l.fecha, l.desde`,
      [matricula, dias],
    );
    const porDocente = new Map();
    for (const r of rows) {
      if (!porDocente.has(r.id_docente)) {
        porDocente.set(r.id_docente, {
          id_docente: r.id_docente, docente: r.docente, clave: r.clave,
          materias: r.materias, es_tutor: r.es_tutor, libres: [],
        });
      }
      if (r.fecha) {
        porDocente.get(r.id_docente).libres.push({
          fecha: r.fecha, desde: r.desde, hasta: r.hasta, minutos: r.minutos,
        });
      }
    }
    return [...porDocente.values()];
  });
  res.json({ matricula, dias, datos });
});

export default router;
