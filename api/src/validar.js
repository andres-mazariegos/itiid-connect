// Validaciones de entrada. Se revisa TODO antes de tocar la base:
// si algo viene mal, respondemos 400 y la consulta ni se ejecuta.
// (La base también valida con CHECK y con sus funciones; son dos
// candados, no uno.)
import { ErrorHttp } from './errores.js';

export const ESTADOS = ['pendiente', 'confirmada', 'cancelada', 'atendida'];
export const TIPOS = ['asesoria', 'tutoria', 'revision_calificacion'];
export const RESOLUCIONES = ['se_mantiene', 'se_corrige'];

export const RE_MATRICULA = /^[0-9]{6}$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const RE_CORREO = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,120}\.[a-z]{2,}$/;

export function esFechaValida(texto) {
  if (typeof texto !== 'string' || !RE_FECHA.test(texto)) return false;
  const d = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto;
}

export const esHora = (t) => typeof t === 'string' && RE_HORA.test(t);
export const minutos = (hora) => { const [h, m] = hora.split(':').map(Number); return h * 60 + m; };
export const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function idValido(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 && String(valor) === String(n);
}

export function revisar(problemas) {
  if (problemas.length) throw new ErrorHttp(400, 'Datos inválidos.', problemas);
}

export function soloCampos(cuerpo, permitidos) {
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

export function validarFecha(valor, nombre = 'fecha') {
  if (!esFechaValida(valor)) throw new ErrorHttp(400, `${nombre}: formato AAAA-MM-DD.`);
  return valor;
}

// Texto libre: recortado, sin caracteres de control, con largo máximo
export function texto(valor, { min = 0, max = 150 } = {}) {
  if (valor === undefined || valor === null) return min === 0 ? null : undefined;
  if (typeof valor !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const limpio = valor.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (limpio.length < min || limpio.length > max) return undefined;
  return limpio || null;
}

export function usuarioDeEntrada(valor) {
  const u = typeof valor === 'string' ? valor.trim().toLowerCase() : '';
  if (RE_MATRICULA.test(u)) return { matricula: u };
  if (RE_CORREO.test(u)) return { correo: u };
  throw new ErrorHttp(400, 'Escribe tu matrícula (6 dígitos) o tu correo.');
}

export function validarCorreo(valor) {
  const c = typeof valor === 'string' ? valor.trim().toLowerCase() : '';
  if (!RE_CORREO.test(c)) throw new ErrorHttp(400, 'Correo con formato inválido.');
  return c;
}

export function validarNuevaCita(cuerpo) {
  soloCampos(cuerpo, ['id_docente', 'fecha', 'hora_inicio', 'hora_fin', 'tipo', 'id_motivo', 'id_materia', 'unidad', 'detalle', 'cupo']);
  const c = cuerpo;
  const p = [];
  const tipo = c.tipo === undefined ? 'asesoria' : c.tipo;
  if (!TIPOS.includes(tipo)) p.push(`tipo: uno de ${TIPOS.join(', ')}.`);
  if (!idValido(c.id_docente)) p.push('id_docente: número entero positivo.');
  if (!idValido(c.id_motivo)) p.push('id_motivo: elige un motivo de la lista.');
  if (c.id_materia !== undefined && c.id_materia !== null && !idValido(c.id_materia)) p.push('id_materia: número entero positivo.');
  if (c.unidad !== undefined && c.unidad !== null && !(Number.isInteger(c.unidad) && c.unidad >= 1 && c.unidad <= 5)) {
    p.push('unidad: de 1 a 5.');
  }
  const cupo = c.cupo === undefined ? 1 : c.cupo;
  if (!(Number.isInteger(cupo) && cupo >= 1 && cupo <= 8)) p.push('cupo: de 1 a 8.');
  if (!esFechaValida(c.fecha)) p.push('fecha: formato AAAA-MM-DD.');
  if (!esHora(c.hora_inicio) || !esHora(c.hora_fin)) p.push('hora_inicio y hora_fin: formato HH:MM (24 h).');
  else {
    const dur = minutos(c.hora_fin) - minutos(c.hora_inicio);
    if (dur <= 0) p.push('hora_fin debe ser después de hora_inicio.');
    else if (dur > 60) p.push('Una cita dura máximo 1 hora.');
    if (minutos(c.hora_inicio) % 30 || minutos(c.hora_fin) % 30) p.push('Las citas empiezan y terminan en punto o y media.');
  }
  const detalle = texto(c.detalle, { min: 5, max: 150 });
  if (!detalle) p.push('detalle: cuéntale al docente qué necesitas (de 5 a 150 caracteres).');
  revisar(p);
  return {
    tipo,
    idDocente: Number(c.id_docente),
    idMotivo: Number(c.id_motivo),
    idMateria: c.id_materia ? Number(c.id_materia) : null,
    unidad: c.unidad || null,
    cupo,
    fecha: c.fecha,
    inicio: c.hora_inicio,
    fin: c.hora_fin,
    detalle,
  };
}

export function validarRespuestaDocente(cuerpo) {
  soloCampos(cuerpo, ['estado', 'observaciones', 'respuesta', 'resolucion']);
  const p = [];
  const cambios = {};
  if (cuerpo.estado !== undefined) {
    if (!ESTADOS.includes(cuerpo.estado)) p.push(`estado: uno de ${ESTADOS.join(', ')}.`);
    else cambios.estado = cuerpo.estado;
  }
  if (cuerpo.observaciones !== undefined) {
    const t = texto(cuerpo.observaciones, { max: 500 });
    if (t === undefined) p.push('observaciones: máximo 500 caracteres.');
    else cambios.observaciones = t;
  }
  if (cuerpo.respuesta !== undefined) {
    const t = texto(cuerpo.respuesta, { max: 500 });
    if (t === undefined) p.push('respuesta: máximo 500 caracteres.');
    else cambios.respuesta = t;
  }
  if (cuerpo.resolucion !== undefined) {
    if (cuerpo.resolucion !== null && !RESOLUCIONES.includes(cuerpo.resolucion)) p.push('resolucion: se_mantiene o se_corrige.');
    else cambios.resolucion = cuerpo.resolucion;
  }
  if (!Object.keys(cambios).length) p.push('No hay nada que cambiar.');
  revisar(p);
  return cambios;
}

export function validarHorasAtencion(cuerpo) {
  soloCampos(cuerpo, ['bloques']);
  const p = [];
  const bloques = cuerpo.bloques;
  if (!Array.isArray(bloques) || bloques.length > 40) throw new ErrorHttp(400, 'bloques: una lista (máximo 40).');
  const limpios = bloques.map((b, i) => {
    if (!b || typeof b !== 'object') { p.push(`Bloque ${i + 1}: formato inválido.`); return null; }
    const dia = Number(b.dia);
    if (!Number.isInteger(dia) || dia < 1 || dia > 6) p.push(`Bloque ${i + 1}: día de 1 (lunes) a 6 (sábado).`);
    if (!esHora(b.desde) || !esHora(b.hasta)) p.push(`Bloque ${i + 1}: horas HH:MM.`);
    else if (minutos(b.hasta) <= minutos(b.desde)) p.push(`Bloque ${i + 1}: la hora final va después de la inicial.`);
    else if (minutos(b.desde) < 7 * 60 || minutos(b.hasta) > 20 * 60) p.push(`Bloque ${i + 1}: entre 07:00 y 20:00.`);
    const para = b.para === undefined ? 'asesoria' : b.para;
    if (!['asesoria', 'tutoria'].includes(para)) p.push(`Bloque ${i + 1}: para asesoria o tutoria.`);
    return { dia, desde: b.desde, hasta: b.hasta, para };
  });
  revisar(p);
  return limpios;
}

export function paginacion(q, maxLimite = 100) {
  const limite = q.limite === undefined ? 20 : Number(q.limite);
  const pagina = q.pagina === undefined ? 1 : Number(q.pagina);
  const p = [];
  if (!Number.isInteger(limite) || limite < 1 || limite > maxLimite) p.push(`limite: de 1 a ${maxLimite}.`);
  if (!Number.isInteger(pagina) || pagina < 1 || pagina > 10_000) p.push('pagina: entero positivo.');
  revisar(p);
  return { limite, pagina, desplazamiento: (pagina - 1) * limite };
}
