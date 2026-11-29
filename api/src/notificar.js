// Correos que manda el sistema solo:
//  - cuando el docente confirma, cancela o atiende una cita
//  - un día antes de cada cita confirmada (recordatorio con archivo .ics)
// Si un correo falla, se anota en la consola y la cita sigue igual.
import config from './config.js';
import { pool } from './db.js';
import { archivoIcs, enviarCorreo } from './correo.js';

const NOMBRE_TIPO = { asesoria: 'Asesoría', tutoria: 'Tutoría', revision_calificacion: 'Revisión de calificación' };
const fechaBonita = (f) => new Date(`${f}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
const log = (mensaje) => console.error(JSON.stringify({ nivel: 'error', evento: 'notificar', mensaje }));

// db: el cliente de la transacción (ya trae la cuenta del docente)
export async function avisarCambio(db, idCita) {
  const { rows } = await db.query(
    `SELECT c.id_cita, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, to_char(c.hora_inicio, 'HH24:MI') AS desde,
            to_char(c.hora_fin, 'HH24:MI') AS hasta, c.tipo, c.estado, c.respuesta, c.resolucion, c.observaciones,
            d.nombre || ' ' || d.apellidos AS docente, ma.nombre AS materia,
            ARRAY(SELECT lower(e.correo) FROM itiid.estudiantes e
                  WHERE e.id_estudiante = c.id_estudiante
                     OR e.id_estudiante IN (SELECT id_estudiante FROM itiid.cita_participantes WHERE id_cita = c.id_cita)) AS correos
     FROM itiid.citas c
     JOIN itiid.docentes d ON d.id_docente = c.id_docente
     LEFT JOIN itiid.materias ma ON ma.id_materia = c.id_materia
     WHERE c.id_cita = $1`,
    [idCita],
  );
  const c = rows[0];
  if (!c || !['confirmada', 'cancelada', 'atendida'].includes(c.estado)) return;
  const que = `${NOMBRE_TIPO[c.tipo]}${c.materia ? ` de ${c.materia}` : ''} con ${c.docente}`;
  const cuando = `${fechaBonita(c.fecha)}, de ${c.desde} a ${c.hasta}`;
  let asunto; let parrafos; const adjuntos = [];
  if (c.estado === 'confirmada') {
    asunto = `Cita confirmada: ${cuando}`;
    parrafos = [`Tu ${que.charAt(0).toLowerCase()}${que.slice(1)} quedó confirmada para el ${cuando}.`,
      'Te adjuntamos el archivo para agregarla a tu calendario.', c.observaciones ? `Nota del docente: ${c.observaciones}` : ''];
    adjuntos.push({
      nombre: `cita-${c.id_cita}.ics`,
      contenido: archivoIcs({ id: c.id_cita, fecha: c.fecha, inicio: c.desde, fin: c.hasta, titulo: que, lugar: 'UP Chiapas', descripcion: `Folio ${c.id_cita}. ${config.appUrl}` }),
    });
  } else if (c.estado === 'cancelada') {
    asunto = 'Tu cita fue cancelada';
    parrafos = [`Tu ${que.charAt(0).toLowerCase()}${que.slice(1)} del ${cuando} fue cancelada.`,
      c.observaciones ? `Motivo: ${c.observaciones}` : '', `Puedes pedir otra en ${config.appUrl}.`];
  } else {
    asunto = c.tipo === 'revision_calificacion' ? 'Respuesta a tu revisión de calificación' : 'Tu cita quedó atendida';
    parrafos = [
      `${que} del ${cuando}: atendida.`,
      c.resolucion ? `Resultado: la calificación ${c.resolucion === 'se_corrige' ? 'se corrige' : 'se mantiene'}.` : '',
      c.respuesta ? `Respuesta del docente: ${c.respuesta}` : '',
    ];
  }
  await Promise.all(c.correos.map((para) => enviarCorreo({ para, asunto, parrafos: parrafos.filter(Boolean), adjuntos })
    .catch((err) => log(err.message))));
}

async function mandarRecordatorios() {
  try {
    const { rows } = await pool.query(
      "SELECT id_cita, to_char(fecha, 'YYYY-MM-DD') AS fecha, desde, hasta, tipo, docente, materia, correo FROM itiid.citas_para_recordatorio()",
    );
    const porCita = new Map();
    for (const r of rows) {
      if (!porCita.has(r.id_cita)) porCita.set(r.id_cita, { ...r, correos: [] });
      porCita.get(r.id_cita).correos.push(r.correo.toLowerCase());
    }
    for (const c of porCita.values()) {
      const que = `${NOMBRE_TIPO[c.tipo]}${c.materia ? ` de ${c.materia}` : ''} con ${c.docente}`;
      await Promise.all(c.correos.map((para) => enviarCorreo({
        para,
        asunto: `Mañana: ${que}`,
        parrafos: [`Te recordamos tu cita de mañana, ${fechaBonita(c.fecha)}, de ${c.desde} a ${c.hasta}: ${que}.`,
          `Si ya no puedes ir, cancélala en ${config.appUrl} para que alguien más use ese horario.`],
        adjuntos: [{ nombre: `cita-${c.id_cita}.ics`, contenido: archivoIcs({ id: c.id_cita, fecha: c.fecha, inicio: c.desde, fin: c.hasta, titulo: que, lugar: 'UP Chiapas', descripcion: `Folio ${c.id_cita}` }) }],
      }).catch((err) => log(err.message))));
      await pool.query('SELECT itiid.marcar_recordatorio($1)', [c.id_cita]);
    }
  } catch (err) {
    log(err.message);
  }
}

export function iniciarRecordatorios() {
  if (!config.recordatoriosActivos) return;
  setTimeout(mandarRecordatorios, 30_000).unref();
  setInterval(mandarRecordatorios, 30 * 60_000).unref();
}
