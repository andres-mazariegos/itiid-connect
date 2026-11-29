// =====================================================================
// ITIID Connect · nosql/bitacora.mongodb.js
// Colección "bitacora" en MongoDB Atlas: una petición = un documento.
//
// Se corre UNA vez desde mongosh, conectado al cluster de Atlas:
//   mongosh "mongodb+srv://TU_CLUSTER.mongodb.net/" --username TU_USUARIO --file nosql/bitacora.mongodb.js
// (o se pega en la pestaña Mongosh de Atlas / MongoDB Compass)
//
// Qué hace:
//   1. Crea la base itiid_connect y la colección bitacora con un validador
//      ($jsonSchema): un documento sin método, ruta o código HTTP se rechaza.
//   2. Crea los índices que usa la API (la API también los crea al arrancar).
//   3. Muestra cómo se consulta.
// =====================================================================
const bd = db.getSiblingDB('itiid_connect');

const esquema = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['fecha', 'id_peticion', 'metodo', 'ruta', 'estado_http', 'duracion_ms'],
    properties: {
      fecha:       { bsonType: 'date', description: 'Cuándo terminó la petición' },
      id_peticion: { bsonType: 'string', minLength: 36, maxLength: 36, description: 'UUID; también va en el encabezado X-Request-Id' },
      metodo:      { enum: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD', 'OTRO'] },
      ruta:        { bsonType: 'string', maxLength: 200, description: 'Ruta sin parámetros de consulta' },
      estado_http: { bsonType: 'int', minimum: 100, maximum: 599 },
      duracion_ms: { bsonType: 'number', minimum: 0 },
      ip:          { bsonType: 'string', maxLength: 64 },
      agente:      { bsonType: 'string', maxLength: 200 },
      servicio:    { bsonType: 'string' },
    },
  },
};

if (bd.getCollectionNames().includes('bitacora')) {
  bd.runCommand({ collMod: 'bitacora', validator: esquema, validationLevel: 'strict', validationAction: 'error' });
  print('La colección ya existía: se actualizó el validador.');
} else {
  bd.createCollection('bitacora', { validator: esquema, validationLevel: 'strict', validationAction: 'error' });
  print('Colección bitacora creada con validador.');
}

// TTL: MongoDB borra solo los documentos con más de 30 días.
// Así la bitácora no se come los 512 MB del plan gratis (M0).
bd.bitacora.createIndex({ fecha: 1 }, { name: 'ttl_fecha', expireAfterSeconds: 30 * 24 * 3600 });
// Para buscar por ruta o por código HTTP, de lo más nuevo a lo más viejo
bd.bitacora.createIndex({ ruta: 1, fecha: -1 }, { name: 'ruta_fecha' });
bd.bitacora.createIndex({ estado_http: 1, fecha: -1 }, { name: 'estado_fecha' });

printjson(bd.bitacora.getIndexes().map((i) => i.name));

// ---------------------------------------------------------------------
// Prueba del validador: este documento NO debe guardarse (falta la ruta)
// ---------------------------------------------------------------------
try {
  bd.bitacora.insertOne({ fecha: new Date(), id_peticion: 'x', metodo: 'GET', estado_http: 200, duracion_ms: 1 });
  print('ERROR: el validador dejó pasar un documento incompleto');
} catch (e) {
  print('Esperado, el validador rechazó el documento: ' + e.message.split('\n')[0]);
}

// ---------------------------------------------------------------------
// Consultas de ejemplo (después de usar la API un rato)
// ---------------------------------------------------------------------
// Últimas 5 peticiones
printjson(bd.bitacora.find({}, { _id: 0, fecha: 1, metodo: 1, ruta: 1, estado_http: 1, duracion_ms: 1 })
  .sort({ fecha: -1 }).limit(5).toArray());

// Peticiones por ruta y código en la última hora, con tiempo promedio
printjson(bd.bitacora.aggregate([
  { $match: { fecha: { $gt: new Date(Date.now() - 3600 * 1000) } } },
  { $group: { _id: { ruta: '$ruta', estado: '$estado_http' }, veces: { $sum: 1 }, ms_promedio: { $avg: '$duracion_ms' } } },
  { $sort: { veces: -1 } },
  { $limit: 10 },
]).toArray());

// ¿La consulta por código HTTP usa el índice? (debe decir IXSCAN, no COLLSCAN)
const plan = bd.bitacora.find({ estado_http: 429 }).sort({ fecha: -1 }).explain('executionStats');
print('Etapa ganadora: ' + JSON.stringify(plan.queryPlanner.winningPlan.inputStage
  ? plan.queryPlanner.winningPlan.inputStage.stage : plan.queryPlanner.winningPlan.stage));
