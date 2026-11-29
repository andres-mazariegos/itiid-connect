// Lee y revisa las variables de entorno UNA sola vez al arrancar.
// Si falta algo importante, la API no arranca (mejor fallar al inicio
// que fallar a media presentación).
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
  // Certificado de Supabase (opcional, recomendado). Si no está, la conexión
  // sigue cifrada con TLS pero sin verificar el certificado del servidor.
  dbCaCert: process.env.DB_CA_CERT ? process.env.DB_CA_CERT.replace(/\\n/g, '\n') : null,

  // Seguridad
  adminToken: process.env.ADMIN_TOKEN || '',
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
};

if (!config.databaseUrl) {
  throw new Error('Falta DATABASE_URL. Copia .env.example como .env y ponle tu cadena de conexión.');
}

if (config.mongoUri && !/^mongodb(\+srv)?:\/\//.test(config.mongoUri)) {
  throw new Error('MONGODB_URI debe empezar con mongodb+srv:// o mongodb://');
}

if (config.produccion && config.corsOrigins.length === 0) {
  throw new Error('En producción pon en CORS_ORIGINS el dominio del frontend (ej. https://itiid-web.up.railway.app).');
}

if (config.produccion && config.adminToken.length < 24) {
  throw new Error('En producción ADMIN_TOKEN debe tener al menos 24 caracteres.');
}

export default config;
