// Candados de la API: encabezados seguros, límite de peticiones,
// "token" para las operaciones de docente/administrador y protección
// contra saturación de la base.
import { createHash, timingSafeEqual } from 'node:crypto';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import config from './config.js';
import { pool } from './db.js';
import { ErrorHttp } from './errores.js';

// Encabezados de seguridad. La API solo responde JSON, así que su política es la más cerrada posible.
// crossOriginResourcePolicy: 'cross-origin' deja que el frontend (otro dominio)
// lea las respuestas; quién puede llamarla lo decide CORS más abajo.
export const encabezados = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

const respuesta429 = (req, res) => {
  res.status(429).json({
    error: 'Demasiadas peticiones. Espera un momento y vuelve a intentar.',
    id_peticion: req.id,
  });
};

// Lecturas: generoso, porque en la escuela todos salen con la misma IP
export const limiteGeneral = rateLimit({
  windowMs: 60_000,
  limit: config.limiteLecturaPorMinuto,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: respuesta429,
});

// Escrituras (crear, cambiar, borrar): más estricto
export const limiteEscritura = rateLimit({
  windowMs: 60_000,
  limit: config.limiteEscrituraPorMinuto,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: respuesta429,
});

// Identificarse con matrícula: 40 por minuto por IP. Evita que alguien
// recorra todas las matrículas para ver quién existe.
export const limiteIdentificacion = rateLimit({
  windowMs: 60_000,
  limit: 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: respuesta429,
});

// Intentos con token equivocado: 10 cada 15 minutos por IP
export const limiteIntentosToken = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: respuesta429,
});

// Comparación en tiempo constante (no da pistas de qué tan cerca estuvo)
const huella = (t) => createHash('sha256').update(String(t)).digest();
const huellaAdmin = config.adminToken ? huella(config.adminToken) : null;

export function tokenValido(req) {
  if (!huellaAdmin) return false;
  const h = req.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token) return false;
  return timingSafeEqual(huella(token), huellaAdmin);
}

export function requiereToken(req, res, next) {
  if (!tokenValido(req)) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return next(new ErrorHttp(401, 'Necesitas la clave de docente/administrador.'));
  }
  return next();
}

// Si ya hay demasiadas peticiones esperando conexión, mejor contestar 503
// rápido que dejar que todo se haga lento y se caiga.
export function protegerBase(req, res, next) {
  if (pool.waitingCount >= config.maxCola) {
    return next(new ErrorHttp(503, 'El servidor está muy ocupado. Intenta en unos segundos.'));
  }
  return next();
}

// CORS: el navegador solo deja que el frontend lea la API si su dominio está en
// CORS_ORIGINS. Cualquier otra página web queda bloqueada.
export function cors(req, res, next) {
  const origen = req.get('origin');
  if (origen && config.corsOrigins.includes(origen)) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  return next();
}

// POST y PATCH deben mandar JSON
export function soloJson(req, res, next) {
  if (['POST', 'PATCH', 'PUT'].includes(req.method) && !req.is('application/json')) {
    return next(new ErrorHttp(415, 'Manda el cuerpo como application/json.'));
  }
  return next();
}
