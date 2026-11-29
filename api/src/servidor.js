// Punto de entrada: arranca el servidor y lo apaga con calma.
import config from './config.js';
import { crearApp } from './app.js';
import { cerrarPools } from './db.js';
import { vaciarTodo } from './bitacora.js';
import { iniciarRecordatorios } from './notificar.js';

const app = crearApp();

// '::' escucha en IPv6 e IPv4 (la red privada de Railway usa IPv6); si el
// equipo no tiene IPv6, se usa 0.0.0.0
function arrancar(host) {
  const srv = app.listen(config.puerto, host, (err) => {
    if (err) return; // Express 5 avisa el error aquí; lo atiende el 'error' de abajo
    console.log(JSON.stringify({
      nivel: 'info',
      evento: 'arranque',
      mensaje: `ITIID Connect escuchando en el puerto ${config.puerto}`,
      produccion: config.produccion,
      correo: config.resendApiKey ? 'resend' : 'consola',
    }));
    iniciarRecordatorios();
  });
  srv.once('error', (err) => {
    if (err.code === 'EAFNOSUPPORT' && host === '::') { servidor = arrancar('0.0.0.0'); return; }
    throw err;
  });
  srv.keepAliveTimeout = 65_000;
  srv.headersTimeout = 66_000;
  srv.requestTimeout = 30_000;
  return srv;
}
let servidor = arrancar('::');

// (Los tiempos para conexiones lentas o abandonadas se ponen en arrancar)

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
