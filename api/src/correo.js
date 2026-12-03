// Envío de correos con Resend (https://resend.com), el mismo servicio de
// Umbral. Sin RESEND_API_KEY el correo se escribe en la consola del
// servidor: así se prueba en local sin mandar nada.
import config from './config.js';

const escapar = (t) => String(t).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function plantilla(titulo, parrafos) {
  const cuerpo = parrafos.map((p) => `<p style="margin:0 0 14px">${escapar(p)}</p>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Language" content="es"></head><body style="font-family:Arial,sans-serif;color:#10264F;font-size:15px;line-height:1.5">
<div style="max-width:520px;margin:0 auto;padding:24px">
<p style="font-weight:bold;font-size:18px;margin:0 0 18px">${escapar(titulo)}</p>${cuerpo}
<p style="color:#556074;font-size:12px;margin-top:28px">ITIID Connect, Universidad Politécnica de Chiapas. Si no pediste este correo, ignóralo.</p>
</div></body></html>`;
}

export async function enviarCorreo({ para, asunto, titulo, parrafos, adjuntos = [] }) {
  const texto = parrafos.join('\n\n');
  if (!config.resendApiKey) {
    console.log(JSON.stringify({ nivel: 'info', evento: 'correo_local', para, asunto, texto }));
    return { local: true };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: config.correoRemitente,
      to: [para],
      subject: asunto,
      text: texto,
      html: plantilla(titulo || asunto, parrafos),
      attachments: adjuntos.map((a) => ({ filename: a.nombre, content: Buffer.from(a.contenido).toString('base64') })),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detalle = await res.text().catch(() => '');
    throw new Error(`Resend respondió ${res.status}: ${detalle.slice(0, 200)}`);
  }
  return res.json();
}

// Archivo .ics: el estudiante lo abre y la cita queda en su calendario
// (Google, Outlook o el del celular).
export function archivoIcs({ id, fecha, inicio, fin, titulo, lugar, descripcion }) {
  const f = fecha.replace(/-/g, '');
  const h = (t) => `${t.replace(':', '')}00`;
  const limpiar = (t) => String(t || '').replace(/[\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
  const ahora = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ITIID Connect//UP Chiapas//ES', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:cita-${id}@itiid-connect`,
    `DTSTAMP:${ahora}`,
    `DTSTART;TZID=America/Mexico_City:${f}T${h(inicio)}`,
    `DTEND;TZID=America/Mexico_City:${f}T${h(fin)}`,
    `SUMMARY:${limpiar(titulo)}`,
    `LOCATION:${limpiar(lugar)}`,
    `DESCRIPTION:${limpiar(descripcion)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:Cita en 30 minutos', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}

// 2437**@ids.upchiapas.edu.mx
export function taparCorreo(correo) {
  const [usuario, dominio] = String(correo).split('@');
  if (!dominio) return '***';
  return `${usuario.slice(0, Math.min(4, usuario.length - 1))}${'*'.repeat(Math.max(2, usuario.length - 4))}@${dominio}`;
}
