// Bitácora: cada petición que llega a la API queda registrada.
// Se guarda en MongoDB Atlas (o en PostgreSQL si no hay Atlas, ver destinos.js).
//
// Para aguantar el estrés NO se escribe una vez por petición: las peticiones
// se juntan en una "cola" en memoria y cada 2 segundos (o cada 200 registros)
// se guardan todas de un jalón. Si la base de la bitácora está caída, la cola
// tiene un tope para no llenar la memoria del servidor, y la API sigue
// atendiendo: perder un registro de bitácora no debe tumbar una cita.
import { randomUUID } from 'node:crypto';
import config from './config.js';
import { destino } from './destinos.js';

const LOTE = 200;
const INTERVALO_MS = 2_000;
const TOPE_COLA = 10_000;
const METODOS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'];

let cola = [];
let guardando = false;
let listo = false;
let descartados = 0;
let guardados = 0;
let ultimoError = null;

function log(nivel, evento, mensaje) {
  console[nivel === 'error' ? 'error' : 'log'](JSON.stringify({ nivel, evento, mensaje }));
}

// Conecta con el destino; si falla, reintenta cada 10 s sin tumbar la API
async function iniciar() {
  try {
    await destino.iniciar();
    listo = true;
    ultimoError = null;
    log('info', 'bitacora', `Bitácora guardándose en ${destino.nombre}`);
  } catch (err) {
    ultimoError = err.message;
    log('error', 'bitacora', `No se pudo conectar con ${destino.nombre}: ${err.message}`);
    setTimeout(iniciar, 10_000).unref();
  }
}
if (config.bitacoraActiva) iniciar();

async function vaciar() {
  if (!listo || guardando || cola.length === 0) return;
  guardando = true;
  const lote = cola.splice(0, LOTE);
  try {
    const rechazados = await destino.guardar(lote);
    guardados += lote.length - rechazados;
    descartados += rechazados;
    ultimoError = null;
  } catch (err) {
    // Si falla, se regresan a la cola (si caben) para intentar después
    if (cola.length + lote.length <= TOPE_COLA) cola = lote.concat(cola);
    else descartados += lote.length;
    ultimoError = err.message;
    log('error', 'bitacora', err.message);
  } finally {
    guardando = false;
  }
  if (cola.length >= LOTE) setImmediate(vaciar);
}

const temporizador = setInterval(vaciar, INTERVALO_MS);
temporizador.unref();

// Middleware: le pone un id a cada petición y la anota al terminar
export function registrarPeticiones(req, res, next) {
  const inicio = process.hrtime.bigint();
  req.id = randomUUID();
  res.setHeader('X-Request-Id', req.id);

  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - inicio) / 1e6;
    const registro = {
      fecha: new Date().toISOString(),
      id_peticion: req.id,
      metodo: METODOS.includes(req.method) ? req.method : 'OTRO',
      // Solo la ruta, sin "?..." y con la matrícula tapada: /api/estudiantes/:matricula
      ruta: (req.originalUrl.split('?')[0] || '/').replace(/\/estudiantes\/[^/]+/, '/estudiantes/:matricula').slice(0, 200),
      estado_http: res.statusCode,
      duracion_ms: Math.round(ms * 100) / 100,
      ip: (req.ip || '').slice(0, 64),
      agente: (req.get('user-agent') || '').slice(0, 200),
    };

    // También a la consola: Railway lo muestra en la pestaña "Logs"
    console.log(JSON.stringify({
      nivel: registro.estado_http >= 500 ? 'error' : 'info',
      id: registro.id_peticion, metodo: registro.metodo, ruta: registro.ruta,
      estado: registro.estado_http, ms: registro.duracion_ms, ip: registro.ip,
    }));

    if (!config.bitacoraActiva) return;
    if (cola.length >= TOPE_COLA) { descartados += 1; return; }
    cola.push(registro);
    if (cola.length >= LOTE) vaciar();
  });

  next();
}

export function estadoBitacora() {
  return {
    destino: destino.nombre, conectada: listo, en_cola: cola.length,
    guardados, descartados, ultimo_error: ultimoError,
  };
}

export async function leerBitacora(limite) {
  const [datos, ultimaHora] = await Promise.all([destino.ultimas(limite), destino.resumenHora()]);
  return { datos, ultima_hora: ultimaHora };
}

export async function pingBitacora() {
  if (!listo) return false;
  try { await destino.ping(); return true; } catch { return false; }
}

// Al apagar el servidor se guarda lo que quede pendiente
export async function vaciarTodo() {
  clearInterval(temporizador);
  for (let i = 0; i < 100 && cola.length > 0 && listo; i++) {
    // eslint-disable-next-line no-await-in-loop
    await vaciar();
    // eslint-disable-next-line no-await-in-loop
    if (guardando) await new Promise((r) => setTimeout(r, 50));
  }
  await destino.cerrar();
}
