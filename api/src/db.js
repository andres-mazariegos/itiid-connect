// Conexión a PostgreSQL (Supabase) con un "pool": un grupito de conexiones
// abiertas que se reutilizan. Abrir una conexión nueva por cada petición
// sería lento y, bajo estrés, Supabase nos cerraría la puerta.
import pg from 'pg';
import config from './config.js';

// Las columnas DATE llegan como texto 'YYYY-MM-DD' (sin líos de zona horaria)
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
// count(*) llega como texto (bigint); lo pasamos a número
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

function opcionesSsl(url) {
  const host = url.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return false;
  if (config.dbCaCert) return { ca: config.dbCaCert, rejectUnauthorized: true };
  return { rejectUnauthorized: false };
}

// Quitamos sslmode de la URL para que mande la configuración de arriba
const url = new URL(config.databaseUrl);
url.searchParams.delete('sslmode');
url.searchParams.delete('ssl');

const base = {
  connectionString: url.toString(),
  ssl: opcionesSsl(url),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000, // si no hay conexión libre en 5 s, error 503
  statement_timeout: 8_000,       // ninguna consulta tarda más de 8 s
  query_timeout: 10_000,
  keepAlive: true,
  application_name: 'itiid-connect-api',
};

// Pool principal: atiende las peticiones
export const pool = new pg.Pool({ ...base, max: config.poolMax });

// Pool chiquito solo para la bitácora: así registrar peticiones nunca le
// quita conexiones a quien está agendando una cita.
export const poolBitacora = new pg.Pool({ ...base, max: 2 });

for (const p of [pool, poolBitacora]) {
  // Si Supabase corta una conexión que estaba quieta, no tiramos la API
  p.on('error', (err) => {
    console.error(JSON.stringify({ nivel: 'error', evento: 'pool', mensaje: err.message }));
  });
}

export function consulta(texto, valores) {
  return pool.query(texto, valores);
}

export async function cerrarPools() {
  await Promise.allSettled([pool.end(), poolBitacora.end()]);
}

// Ejecuta varias consultas en UNA transacción "a nombre" de la cuenta que
// inició sesión. set_config(..., true) solo dura esa transacción, y las
// políticas RLS de la base la leen para filtrar las citas.
export async function comoCuenta(idCuenta, trabajo) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query("SELECT set_config('itiid.id_cuenta', $1, true)", [String(idCuenta || '')]);
    const resultado = await trabajo(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    cliente.release();
  }
}
