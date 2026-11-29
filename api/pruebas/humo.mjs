// Prueba de humo: recorre el CRUD completo y revisa los códigos HTTP.
// Uso:  node pruebas/humo.mjs https://tu-app.up.railway.app  CLAVE_ADMIN
// (sin argumentos usa http://localhost:3000 y ADMIN_TOKEN del .env)
import 'dotenv/config';

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const TOKEN = process.argv[3] || process.env.ADMIN_TOKEN;
let fallas = 0;

async function pedir(metodo, ruta, cuerpo, conToken = false) {
  const headers = {};
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
  if (conToken) headers.Authorization = `Bearer ${TOKEN}`;
  const res = await fetch(BASE + ruta, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  const texto = await res.text();
  let datos = null;
  try { datos = JSON.parse(texto); } catch { /* vacío */ }
  return { estado: res.status, datos, headers: res.headers };
}

function revisar(nombre, obtenido, esperado) {
  const ok = obtenido === esperado;
  if (!ok) fallas += 1;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${obtenido}${ok ? '' : ` (se esperaba ${esperado})`}`);
}

// Próximo día hábil con una hora libre del docente 1
function manana(dias) {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + dias);
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const salud = await pedir('GET', '/api/salud');
revisar('GET /api/salud', salud.estado, 200);

const docs = await pedir('GET', '/api/docentes');
revisar('GET /api/docentes', docs.estado, 200);
const idDocente = docs.datos.datos[0].id_docente;

revisar('GET horario docente inexistente', (await pedir('GET', '/api/docentes/9999/horario')).estado, 404);
revisar('GET horario con id inválido', (await pedir('GET', '/api/docentes/abc/horario')).estado, 400);

// Buscamos una hora libre real con la agenda
let fecha; let libre;
for (let i = 2; i < 12 && !libre; i++) {
  fecha = manana(i);
  const ag = await pedir('GET', `/api/docentes/${idDocente}/agenda?fecha=${fecha}`);
  libre = ag.datos.libres.at(-1);
}
const nueva = await pedir('POST', '/api/citas', {
  matricula: '243790', id_docente: idDocente, fecha,
  hora_inicio: libre.hora_inicio, hora_fin: libre.hora_fin, motivo: 'Prueba de humo de la API',
});
revisar('POST /api/citas (crear)', nueva.estado, 201);
const id = nueva.datos.id_cita;

const repetida = await pedir('POST', '/api/citas', {
  matricula: '243691', id_docente: idDocente, fecha,
  hora_inicio: libre.hora_inicio, hora_fin: libre.hora_fin, motivo: 'Misma hora, otro alumno',
});
revisar('POST misma hora (conflicto)', repetida.estado, 409);

revisar('POST datos inválidos', (await pedir('POST', '/api/citas', { matricula: '12' })).estado, 400);
revisar('POST matrícula que no existe', (await pedir('POST', '/api/citas', {
  matricula: '000000', id_docente: idDocente, fecha, hora_inicio: '07:00', hora_fin: '07:30', motivo: 'No existo',
})).estado, 404);

revisar('GET /api/citas sin matrícula ni clave', (await pedir('GET', '/api/citas')).estado, 401);
revisar('GET /api/citas?matricula=243790', (await pedir('GET', '/api/citas?matricula=243790')).estado, 200);
revisar('GET /api/citas/:id con clave', (await pedir('GET', `/api/citas/${id}`, undefined, true)).estado, 200);

revisar('PATCH sin clave', (await pedir('PATCH', `/api/citas/${id}`, { estado: 'confirmada' })).estado, 401);
revisar('PATCH estado inválido', (await pedir('PATCH', `/api/citas/${id}`, { estado: 'feliz' }, true)).estado, 400);
revisar('PATCH (actualizar)', (await pedir('PATCH', `/api/citas/${id}`, { estado: 'confirmada', observaciones: 'Ok' }, true)).estado, 200);

revisar('DELETE (borrar)', (await pedir('DELETE', `/api/citas/${id}`, undefined, true)).estado, 204);
revisar('DELETE otra vez', (await pedir('DELETE', `/api/citas/${id}`, undefined, true)).estado, 404);
// Identificación con matrícula y calendario (sql/10)
const yo = await pedir('GET', '/api/estudiantes/243790');
revisar('GET /api/estudiantes/243790 (identificarse)', yo.estado, 200);
revisar('  ...sin correo y con inicial del apellido', String(!JSON.stringify(yo.datos).includes('@') && yo.datos.estudiante.nombre.endsWith('.')), 'true');
revisar('GET matrícula que no existe', (await pedir('GET', '/api/estudiantes/000000')).estado, 404);
revisar('GET matrícula mal escrita', (await pedir('GET', '/api/estudiantes/12ab')).estado, 400);
revisar('GET tablero de horas libres', (await pedir('GET', '/api/estudiantes/243790/tablero?dias=7')).estado, 200);
const cal = await pedir('GET', '/api/calendario');
revisar('GET /api/calendario', cal.estado, 200);
const captura = cal.datos.datos.find((f) => f.tipo === 'captura_calificaciones');

const ajeno = yo.datos.docentes.find((d) => !d.es_tutor).id_docente;
const todos = docs.datos.datos.map((d) => d.id_docente);
const noEsMio = todos.find((x) => !yo.datos.docentes.some((d) => d.id_docente === x));
revisar('POST con un docente que no es de tu grupo', (await pedir('POST', '/api/citas', {
  matricula: '243790', id_docente: noEsMio, fecha, hora_inicio: libre.hora_inicio, hora_fin: libre.hora_fin, motivo: 'No es mi docente',
})).estado, 422);
revisar('POST tutoría con quien no es tu tutor', (await pedir('POST', '/api/citas', {
  matricula: '243790', id_docente: ajeno, fecha, hora_inicio: libre.hora_inicio, hora_fin: libre.hora_fin, motivo: 'Tutoría', tipo: 'tutoria',
})).estado, 422);
if (captura) {
  const despues = new Date(`${captura.fecha}T00:00:00Z`); despues.setUTCDate(despues.getUTCDate() + 1);
  if (despues.getUTCDay() === 0) despues.setUTCDate(despues.getUTCDate() + 1);
  revisar('POST revisión de calificación después de la captura en SIAUP', (await pedir('POST', '/api/citas', {
    matricula: '243790', id_docente: ajeno, fecha: despues.toISOString().slice(0, 10),
    hora_inicio: '19:00', hora_fin: '19:30', motivo: '¿Por qué tengo esa calificación?', tipo: 'revision_calificacion',
  })).estado, 422);
}
revisar('POST tipo inválido', (await pedir('POST', '/api/citas', {
  matricula: '243790', id_docente: ajeno, fecha, hora_inicio: '19:00', hora_fin: '19:30', motivo: 'Tipo raro', tipo: 'chisme',
})).estado, 400);

revisar('GET ruta inexistente', (await pedir('GET', '/api/nada')).estado, 404);
revisar('GET /api/bitacora con clave', (await pedir('GET', '/api/bitacora?limite=5', undefined, true)).estado, 200);

console.log(fallas ? `\n${fallas} prueba(s) fallaron` : '\nTodo bien');
process.exit(fallas ? 1 : 0);
