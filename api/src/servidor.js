// Punto de entrada: arranca el servidor y lo apaga con calma.
import config from './config.js';
import { crearApp } from './app.js';
import { cerrarPools } from './db.js';
import { vaciarTodo } from './bitacora.js';

const app = crearApp();

const servidor = app.listen(config.puerto, '0.0.0.0', () => {
  console.log(JSON.stringify({
    nivel: 'info',
    evento: 'arranque',
    mensaje: `ITIID Connect escuchando en el puerto ${config.puerto}`,
    produccion: config.produccion,
  }));
});

// Tiempos para que conexiones lentas o abandonadas no se queden colgadas
servidor.keepAliveTimeout = 65_000;
servidor.headersTimeout = 66_000;
servidor.requestTimeout = 30_000;

// Railway manda SIGTERM al redesplegar: terminamos lo pendiente y cerramos
let apagando = false;
async function apagar(senal) {
  if (apagando) return;
  apagando = true;
  console.log(JSON.stringify({ nivel: 'info', evento: 'apagado', senal }));
  servidor.close(async () => {
    await vaciarTodo();
    await cerrarPools();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => apagar('SIGTERM'));
process.on('SIGINT', () => apagar('SIGINT'));
process.on('unhandledRejection', (err) => {
  console.error(JSON.stringify({ nivel: 'error', evento: 'unhandledRejection', mensaje: String(err) }));
});
