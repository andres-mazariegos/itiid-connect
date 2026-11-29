// Lee y revisa las variables de entorno UNA sola vez al arrancar.
// Si falta algo importante, la API no arranca (mejor fallar al inicio
// que fallar a media presentación).
import { randomBytes } from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

function entero(nombre, porDefecto, min, max) {
  const valor = process.env[nombre];
  if (valor === undefined || valor === '') return porDefecto;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${nombre} debe ser un número entero entre ${min} y ${max}`);
  }
  return n;
}

const produccion = process.env.NODE_ENV === 'production';

const config = {
  produccion,
  puerto: entero('PORT', 3000, 1, 65535),

  // Base de datos
  databaseUrl: process.env.DATABASE_URL,
  poolMax: entero('PG_POOL_MAX', 8, 1, 50),
  dbCaCert: process.env.DB_CA_CERT ? process.env.DB_CA_CERT.replace(/\\n/g, '\n') : null,

  // Dirección pública de la página (para los enlaces de los correos)
  appUrl: (process.env.APP_URL || 'http://localhost:8080').replace(/\/$/, ''),

  // Sesiones y códigos
  // Llave para el HMAC de los códigos que se mandan por correo. Si se
  // cambia, los códigos pendientes dejan de servir (no pasa nada más).
  secretoCodigos: process.env.SECRETO_CODIGOS || (produccion ? '' : randomBytes(32).toString('hex')),
  sesionHoras: entero('SESION_HORAS', 12, 1, 72),
  sesionInactividadMin: entero('SESION_INACTIVIDAD_MIN', 120, 5, 1440),

  // Correo (Resend). Sin RESEND_API_KEY los correos se escriben en la
  // consola del servidor: sirve para probar en tu compu.
  resendApiKey: process.env.RESEND_API_KEY || '',
  correoRemitente: process.env.CORREO_REMITENTE || 'ITIID Connect <citas@mazariegoscarlos.com>',

  // Red
  trustProxy: entero('TRUST_PROXY', 1, 0, 5),
  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),

  // Aguante
  limiteLecturaPorMinuto: entero('RATE_LIMIT_LECTURA', 300, 10, 100000),
  limiteEscrituraPorMinuto: entero('RATE_LIMIT_ESCRITURA', 30, 1, 10000),
  maxCola: entero('MAX_COLA_DB', 100, 1, 10000),

  // Bitácora (NoSQL): MongoDB Atlas. Sin MONGODB_URI se guarda en PostgreSQL.
  bitacoraActiva: process.env.BITACORA_ACTIVA !== 'false',
  mongoUri: process.env.MONGODB_URI || '',
  mongoDb: process.env.MONGODB_DB || 'itiid_connect',
  bitacoraDias: entero('BITACORA_DIAS', 30, 1, 365),

  // Recordatorios por correo un día antes de la cita
  recordatoriosActivos: process.env.RECORDATORIOS !== 'false',
};

// Orígenes a los que se les permite mandar cambios (protección CSRF)
config.origenesPermitidos = [...new Set([config.appUrl, ...config.corsOrigins])];

if (!config.databaseUrl) {
  throw new Error('Falta DATABASE_URL. Copia .env.example como .env y ponle tu cadena de conexión.');
}
if (config.mongoUri && !/^mongodb(\+srv)?:\/\//.test(config.mongoUri)) {
  throw new Error('MONGODB_URI debe empezar con mongodb+srv:// o mongodb://');
}
if (config.produccion && config.secretoCodigos.length < 32) {
  throw new Error('En producción SECRETO_CODIGOS debe tener al menos 32 caracteres.');
}
if (config.produccion && !config.appUrl.startsWith('https://')) {
  throw new Error('En producción APP_URL debe ser la dirección https:// de la página.');
}

export default config;
