// Validaciones de entrada. Se revisa TODO antes de tocar la base:
// si algo viene mal, respondemos 400 y la consulta ni se ejecuta.
// (La base también valida con CHECK; son dos candados, no uno.)
import { ErrorHttp } from './errores.js';

export const ESTADOS = ['pendiente', 'confirmada', 'cancelada', 'atendida'];
export const TIPOS = ['asesoria', 'tutoria', 'revision_calificacion'];

export const RE_MATRICULA = /^[0-9]{6}$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function esFechaValida(texto) {
  if (typeof texto !== 'string' || !RE_FECHA.test(texto)) return false;
  const d = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto;
}

export function minutos(hora) {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

export function idValido(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 && String(valor) === String(n);
}

// Lanza 400 con la lista de problemas si hay alguno
function revisar(problemas) {
  if (problemas.length) throw new ErrorHttp(400, 'Datos inválidos.', problemas);
}

function soloCampos(cuerpo, permitidos) {
  if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) {
    throw new ErrorHttp(400, 'Se esperaba un objeto JSON.');
  }
  const extra = Object.keys(cuerpo).filter((k) => !permitidos.includes(k));
  if (extra.length) throw new ErrorHttp(400, `Campos no permitidos: ${extra.join(', ')}`);
}

export function validarId(valor, nombre = 'id') {
  if (!idValido(valor)) throw new ErrorHttp(400, `El ${nombre} debe ser un número entero positivo.`);
  return Number(valor);
}

export function validarNuevaCita(cuerpo) {
  soloCampos(cuerpo, ['matricula', 'id_docente', 'fecha', 'hora_inicio', 'hora_fin', 'motivo', 'tipo']);
  const {
    matricula, id_docente: idDocente, fecha, hora_inicio: inicio, hora_fin: fin, motivo, tipo = 'asesoria',
  } = cuerpo;
  const p = [];
  if (!TIPOS.includes(tipo)) p.push(`tipo: uno de ${TIPOS.join(', ')}.`);

  if (typeof matricula !== 'string' || !RE_MATRICULA.test(matricula)) p.push('matricula: deben ser 6 dígitos.');
  if (!idValido(idDocente)) p.push('id_docente: número entero positivo.');
  if (!esFechaValida(fecha)) p.push('fecha: formato AAAA-MM-DD.');
  const horasOk = typeof inicio === 'string' && RE_HORA.test(inicio)
    && typeof fin === 'string' && RE_HORA.test(fin);
  if (!horasOk) p.push('hora_inicio y hora_fin: formato HH:MM (24 h).');
  else {
    const dur = minutos(fin) - minutos(inicio);
    if (dur <= 0) p.push('hora_fin debe ser después de hora_inicio.');
    else if (dur > 60) p.push('Una asesoría dura máximo 1 hora.');
    if (minutos(inicio) < 7 * 60 || minutos(fin) > 21 * 60) p.push('El horario debe estar entre 07:00 y 21:00.');
  }
  const motivoLimpio = typeof motivo === 'string' ? motivo.trim() : '';
  if (motivoLimpio.length < 5 || motivoLimpio.length > 150) p.push('motivo: entre 5 y 150 caracteres.');

  revisar(p);
  return {
    matricula, idDocente: Number(idDocente), fecha, inicio, fin, motivo: motivoLimpio, tipo,
  };
}

export function validarCambioCita(cuerpo) {
  soloCampos(cuerpo, ['estado', 'observaciones']);
  const p = [];
  const cambios = {};

  if ('estado' in cuerpo) {
    if (!ESTADOS.includes(cuerpo.estado)) p.push(`estado: uno de ${ESTADOS.join(', ')}.`);
    else cambios.estado = cuerpo.estado;
  }
  if ('observaciones' in cuerpo) {
    const o = cuerpo.observaciones;
    if (o !== null && (typeof o !== 'string' || o.length > 500)) p.push('observaciones: texto de máximo 500 caracteres o null.');
    else cambios.observaciones = o === null ? null : o.trim() || null;
  }
  if (!p.length && Object.keys(cambios).length === 0) p.push('Manda estado y/o observaciones.');

  revisar(p);
  return cambios;
}

export function validarFiltrosCitas(q) {
  const p = [];
  const f = {};
  if (q.estado !== undefined) {
    if (!ESTADOS.includes(q.estado)) p.push('estado inválido.');
    else f.estado = q.estado;
  }
  if (q.tipo !== undefined) {
    if (!TIPOS.includes(q.tipo)) p.push('tipo inválido.');
    else f.tipo = q.tipo;
  }
  if (q.matricula !== undefined) {
    if (!RE_MATRICULA.test(String(q.matricula))) p.push('matricula: 6 dígitos.');
    else f.matricula = String(q.matricula);
  }
  if (q.docente !== undefined) {
    if (!idValido(q.docente)) p.push('docente: número entero positivo.');
    else f.docente = Number(q.docente);
  }
  for (const k of ['desde', 'hasta']) {
    if (q[k] !== undefined) {
      if (!esFechaValida(String(q[k]))) p.push(`${k}: formato AAAA-MM-DD.`);
      else f[k] = String(q[k]);
    }
  }
  const limite = q.limite === undefined ? 20 : Number(q.limite);
  const pagina = q.pagina === undefined ? 1 : Number(q.pagina);
  if (!Number.isInteger(limite) || limite < 1 || limite > 100) p.push('limite: de 1 a 100.');
  if (!Number.isInteger(pagina) || pagina < 1 || pagina > 10_000) p.push('pagina: de 1 en adelante.');
  revisar(p);
  return { ...f, limite, pagina };
}
