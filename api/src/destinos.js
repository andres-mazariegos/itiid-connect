// Dónde se guarda la bitácora de peticiones.
//
//  - MongoDB Atlas (NoSQL): si existe la variable MONGODB_URI. Es el destino
//    principal: muchas escrituras pequeñas, documentos que pueden cambiar de
//    forma y borrado automático de lo viejo con un índice TTL.
//  - PostgreSQL (tabla itiid.bitacora_api): si no hay MONGODB_URI. Sirve como
//    respaldo para correr el proyecto sin Atlas.
//
// Los dos destinos ofrecen las mismas tres funciones: guardar, ultimas y resumenHora.
import { MongoClient } from 'mongodb';
import config from './config.js';
import { poolBitacora } from './db.js';

// ---------------------------------------------------------------------
// PostgreSQL
// ---------------------------------------------------------------------
const SQL_INSERT = `
  INSERT INTO itiid.bitacora_api
    (fecha, id_peticion, metodo, ruta, estado_http, duracion_ms, ip, agente)
  SELECT * FROM unnest(
    $1::timestamptz[], $2::uuid[], $3::varchar[], $4::varchar[],
    $5::smallint[], $6::numeric[], $7::varchar[], $8::varchar[]
  )`;

const destinoPostgres = {
  nombre: 'postgresql',

  async iniciar() {},

  async guardar(lote) {
    const col = (k) => lote.map((r) => r[k]);
    await poolBitacora.query(SQL_INSERT, [
      col('fecha'), col('id_peticion'), col('metodo'), col('ruta'),
      col('estado_http'), col('duracion_ms'), col('ip'), col('agente'),
    ]);
    return 0;
  },

  async ultimas(limite) {
    const { rows } = await poolBitacora.query(
      `SELECT fecha, metodo, ruta, estado_http, duracion_ms, ip
       FROM itiid.bitacora_api ORDER BY fecha DESC LIMIT $1`,
      [limite],
    );
    return rows;
  },

  async resumenHora() {
    const { rows } = await poolBitacora.query(
      `SELECT count(*)                                                  AS peticiones,
              round(avg(duracion_ms), 2)                                AS promedio_ms,
              round(percentile_cont(0.95) WITHIN GROUP (ORDER BY duracion_ms)::numeric, 2) AS p95_ms,
              count(*) FILTER (WHERE estado_http BETWEEN 200 AND 399)   AS exitosas,
              count(*) FILTER (WHERE estado_http BETWEEN 400 AND 499
                               AND estado_http <> 429)                  AS errores_cliente,
              count(*) FILTER (WHERE estado_http = 429)                 AS frenadas_429,
              count(*) FILTER (WHERE estado_http >= 500)                AS errores_servidor
       FROM itiid.bitacora_api
       WHERE fecha > now() - interval '1 hour'`,
    );
    return rows[0];
  },

  async ping() {
    await poolBitacora.query('SELECT 1');
  },

  async cerrar() {},
};

// ---------------------------------------------------------------------
// MongoDB Atlas
// ---------------------------------------------------------------------
let cliente = null;
let coleccion = null;

const destinoMongo = {
  nombre: 'mongodb',

  async iniciar() {
    cliente = new MongoClient(config.mongoUri, {
      maxPoolSize: 5,                  // la bitácora no necesita más
      serverSelectionTimeoutMS: 5_000,
      appName: 'itiid-connect-api',
    });
    await cliente.connect();
    coleccion = cliente.db(config.mongoDb).collection('bitacora');

    // createIndex no hace nada si el índice ya existe
    await coleccion.createIndex(
      { fecha: 1 },
      { name: 'ttl_fecha', expireAfterSeconds: config.bitacoraDias * 24 * 3600 },
    );
    await coleccion.createIndex({ ruta: 1, fecha: -1 }, { name: 'ruta_fecha' });
    await coleccion.createIndex({ estado_http: 1, fecha: -1 }, { name: 'estado_fecha' });
  },

  async guardar(lote) {
    // ordered: false -> si un documento falla, los demás sí se guardan
    try {
      await coleccion.insertMany(
        lote.map((r) => ({ ...r, fecha: new Date(r.fecha), servicio: 'itiid-connect-api' })),
        { ordered: false },
      );
      return 0;
    } catch (err) {
      // Si el validador rechazó algunos documentos, los demás sí se guardaron:
      // no se reintenta el lote (se duplicaría), solo se cuentan los rechazados.
      if (Array.isArray(err.writeErrors) && err.writeErrors.length) return err.writeErrors.length;
      throw err;
    }
  },

  async ultimas(limite) {
    return coleccion
      .find({}, { projection: { _id: 0, fecha: 1, metodo: 1, ruta: 1, estado_http: 1, duracion_ms: 1, ip: 1 } })
      .sort({ fecha: -1 })
      .limit(limite)
      .toArray();
  },

  async resumenHora() {
    const [r] = await coleccion.aggregate([
      { $match: { fecha: { $gt: new Date(Date.now() - 3600_000) } } },
      {
        $group: {
          _id: null,
          peticiones: { $sum: 1 },
          promedio_ms: { $avg: '$duracion_ms' },
          p95: { $percentile: { input: '$duracion_ms', p: [0.95], method: 'approximate' } },
          exitosas: { $sum: { $cond: [{ $lt: ['$estado_http', 400] }, 1, 0] } },
          errores_cliente: {
            $sum: {
              $cond: [{
                $and: [{ $gte: ['$estado_http', 400] }, { $lt: ['$estado_http', 500] },
                  { $ne: ['$estado_http', 429] }],
              }, 1, 0],
            },
          },
          frenadas_429: { $sum: { $cond: [{ $eq: ['$estado_http', 429] }, 1, 0] } },
          errores_servidor: { $sum: { $cond: [{ $gte: ['$estado_http', 500] }, 1, 0] } },
        },
      },
    ]).toArray();

    if (!r) {
      return {
        peticiones: 0, promedio_ms: null, p95_ms: null, exitosas: 0,
        errores_cliente: 0, frenadas_429: 0, errores_servidor: 0,
      };
    }
    const redondear = (n) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);
    return {
      peticiones: r.peticiones,
      promedio_ms: redondear(r.promedio_ms),
      p95_ms: redondear(r.p95 && r.p95[0]),
      exitosas: r.exitosas,
      errores_cliente: r.errores_cliente,
      frenadas_429: r.frenadas_429,
      errores_servidor: r.errores_servidor,
    };
  },

  async ping() {
    await cliente.db(config.mongoDb).command({ ping: 1 });
  },

  async cerrar() {
    if (cliente) await cliente.close();
  },
};

export const destino = config.mongoUri ? destinoMongo : destinoPostgres;
