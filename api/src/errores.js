// Manejo de errores en un solo lugar.
// Regla: al cliente nunca le llegan detalles internos de la base de datos
// (nombres de tablas, consultas, contraseñas). Solo un mensaje claro y
// el id de la petición para buscarlo en la bitácora.

export class ErrorHttp extends Error {
  constructor(estado, mensaje, detalles) {
    super(mensaje);
    this.estado = estado;
    this.detalles = detalles;
  }
}

// Traduce los errores de PostgreSQL a códigos HTTP
function desdePostgres(err) {
  switch (err.code) {
    case 'P0001': { // RAISE EXCEPTION de registrar_cita: son mensajes nuestros
      const m = err.message;
      if (m.startsWith('Conflicto')) return new ErrorHttp(409, m);
      if (m.startsWith('No hay un estudiante') || m.startsWith('El docente')) return new ErrorHttp(404, m);
      // Reglas del negocio: no es tu docente, ya pasó la captura en SIAUP, día inhábil
      if (m.startsWith('No permitido') || m.startsWith('Fuera de plazo') || m.startsWith('Día inhábil')) {
        return new ErrorHttp(422, m);
      }
      return new ErrorHttp(400, m);
    }
    case '23514': return new ErrorHttp(400, 'Los datos no cumplen las reglas de la base (CHECK).');
    case '23505': return new ErrorHttp(409, 'Ese registro ya existe.');
    // Restricción EXCLUDE de la tabla citas: dos citas activas encimadas
    case '23P01': return new ErrorHttp(409, 'Conflicto: ese horario se encima con otra cita activa.');
    case '23503': return new ErrorHttp(409, 'El registro está relacionado con otros datos.');
    case '23502': return new ErrorHttp(400, 'Falta un dato obligatorio.');
    case '22P02':
    case '22007':
    case '22008':
    case '22001': return new ErrorHttp(400, 'Algún dato tiene un formato inválido.');
    case '42501': return new ErrorHttp(403, 'La API no tiene permiso para esa operación.');
    case '57014': return new ErrorHttp(503, 'La base tardó demasiado. Intenta de nuevo.');
    case '53300': return new ErrorHttp(503, 'Demasiadas conexiones. Intenta en unos segundos.');
    default: return null;
  }
}

function esErrorDeConexion(err) {
  const m = String(err && err.message);
  return ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET'].includes(err && err.code)
    || m.includes('timeout exceeded when trying to connect')
    || m.includes('Connection terminated');
}

// eslint-disable-next-line no-unused-vars
export function manejarErrores(err, req, res, next) {
  let e = err;

  if (err.type === 'entity.parse.failed') e = new ErrorHttp(400, 'El cuerpo no es un JSON válido.');
  else if (err.type === 'entity.too.large') e = new ErrorHttp(413, 'El cuerpo de la petición es demasiado grande.');
  else if (!(err instanceof ErrorHttp)) {
    e = desdePostgres(err)
      || (esErrorDeConexion(err) ? new ErrorHttp(503, 'La base de datos no responde. Intenta en unos segundos.') : null)
      || new ErrorHttp(500, 'Error interno del servidor.');
  }

  if (e.estado >= 500) {
    console.error(JSON.stringify({
      nivel: 'error', id: req.id, ruta: req.originalUrl.split('?')[0],
      codigo: err.code, mensaje: err.message,
    }));
  }
  if (e.estado === 503) res.setHeader('Retry-After', '5');

  const cuerpo = { error: e.message, id_peticion: req.id };
  if (e.detalles) cuerpo.detalles = e.detalles;
  res.status(e.estado).json(cuerpo);
}
