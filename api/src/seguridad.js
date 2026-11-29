// Candados de la API: encabezados seguros, límite de peticiones y
// protección contra saturación de la base. Las sesiones y el CSRF están
// en sesion.js.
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

// Entrar, pedir códigos y aceptar invitaciones: 20 intentos fallidos cada
// 15 minutos por IP (en la escuela muchos salen con la misma IP). Además, cada cuenta se pausa 15 minutos tras 5
// contraseñas incorrectas (eso lo guarda la base, ver rutas/auth.js).
export const limiteAuth = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: respuesta429,
});

// Pedir códigos por correo: 5 por hora por IP (que nadie llene buzones)
export const limiteCodigos = rateLimit({
  windowMs: 60 * 60_000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: respuesta429,
});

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
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-ITIID');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  return next();
}

// POST y PATCH deben mandar JSON
export function soloJson(req, res, next) {
  const traeCuerpo = Number(req.get('content-length') || 0) > 0 || req.get('transfer-encoding');
  if (['POST', 'PATCH', 'PUT'].includes(req.method) && traeCuerpo && !req.is('application/json')) {
    return next(new ErrorHttp(415, 'Manda el cuerpo como application/json.'));
  }
  return next();
}
