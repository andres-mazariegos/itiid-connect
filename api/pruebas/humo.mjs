// Prueba de humo: recorre la API como lo haría la página y revisa cada
// código de respuesta. No necesita librerías.
//
//   npm run humo                         contra http://localhost:3000
//   node pruebas/humo.mjs https://tu-api.up.railway.app
//
// Para la parte con sesión usa las cuentas de "npm run cuentas-demo"
// (solo en local). En la nube, pon HUMO_CONTRASENA y que existan las
// cuentas 243790 / mvrl@demo... / coordinacion@demo... o se salta esa parte.
const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const CONTRASENA = process.env.HUMO_CONTRASENA || 'cafe con pan dulce 7C';

let fallas = 0;
function revisar(nombre, obtenido, esperado) {
  const ok = Array.isArray(esperado) ? esperado.includes(obtenido) : obtenido === esperado;
  if (!ok) fallas += 1;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${obtenido}${ok ? '' : ` (se esperaba ${esperado})`}`);
  return ok;
}

// Un "navegador" con su propia cookie
function cliente() {
  let cookie = '';
  return async function pedir(metodo, ruta, cuerpo, extra = {}) {
    const headers = { Accept: 'application/json', 'X-ITIID': '1', ...extra };
    if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(BASE + ruta, {
      method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const par = c.split(';')[0];
      cookie = par.endsWith('=') ? '' : par;
    }
    let datos = null;
    try { datos = await res.json(); } catch { /* sin cuerpo */ }
    return { estado: res.status, datos, setCookie: sc.join(' ') };
  };
}

const anonimo = cliente();

// ---------------- Públicas ----------------
revisar('GET /api/salud', (await anonimo('GET', '/api/salud')).estado, 200);
const cal = await anonimo('GET', '/api/calendario?desde=2026-11-01&hasta=2027-01-31');
revisar('GET /api/calendario', cal.estado, 200);
revisar('  ...fin de cuatrimestre 2026-12-15', cal.datos?.periodos?.find((p) => p.nombre === 'Agosto-Diciembre 2026')?.fin_cuatrimestre, '2026-12-15');
revisar('  ...16 de noviembre bloqueado', String(cal.datos?.dias?.some((d) => d.fecha === '2026-11-16' && d.bloquea_citas)), 'true');
const motivos = await anonimo('GET', '/api/motivos');
revisar('GET /api/motivos', motivos.estado, 200);
revisar('GET /api/auth/yo sin sesión', String((await anonimo('GET', '/api/auth/yo')).datos?.sesion), 'false');
revisar('GET /api/mi/perfil sin sesión', (await anonimo('GET', '/api/mi/perfil')).estado, 401);
revisar('POST sin encabezado X-ITIID (CSRF)', (await anonimo('POST', '/api/auth/entrar', { usuario: '243790', contrasena: 'x' }, { 'X-ITIID': '' })).estado, 403);
revisar('POST desde otro origen (CSRF)', (await anonimo('POST', '/api/auth/entrar', { usuario: '243790', contrasena: 'x' }, { Origin: 'https://sitio-malo.example' })).estado, 403);
const r1 = await anonimo('POST', '/api/auth/registro/codigo', { matricula: '999999' });
const r2 = await anonimo('POST', '/api/auth/registro/codigo', { matricula: '243655' });
revisar('Registro: misma respuesta exista o no la matrícula', String(r1.datos?.mensaje === r2.datos?.mensaje && r1.estado === r2.estado), 'true');
revisar('Contraseña débil rechazada', (await anonimo('POST', '/api/auth/registro/confirmar', { matricula: '243655', codigo: '123456', contrasena: '1234567890' })).estado, 400);
const malUsuario = await anonimo('POST', '/api/auth/entrar', { usuario: '999999', contrasena: 'no existe nada' });
const malClave = await anonimo('POST', '/api/auth/entrar', { usuario: '243810', contrasena: 'equivocada 123' });
revisar('Entrar: mismo mensaje con usuario o contraseña mal', String(malUsuario.estado === 401 && malUsuario.datos?.error === malClave.datos?.error), 'true');
revisar('JSON inválido', (await fetch(`${BASE}/api/auth/entrar`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ITIID': '1' }, body: '{malo' })).status, 400);
revisar('Content-Type que no es JSON', (await fetch(`${BASE}/api/auth/entrar`, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-ITIID': '1' }, body: 'hola' })).status, 415);
revisar('Ruta inexistente', (await anonimo('GET', '/api/no-existe')).estado, 404);

// ---------------- Estudiante ----------------
const est = cliente();
const entrada = await est('POST', '/api/auth/entrar', { usuario: '243790', contrasena: CONTRASENA });
if (entrada.estado !== 200) {
  console.log('\n(No hay cuentas de prueba: se salta la parte con sesión. En local corre "npm run cuentas-demo".)');
} else {
  revisar('Entrar como estudiante', entrada.estado, 200);
  revisar('  ...cookie HttpOnly y SameSite=Strict', String(/HttpOnly/i.test(entrada.setCookie) && /SameSite=Strict/i.test(entrada.setCookie)), 'true');
  const perfil = await est('GET', '/api/mi/perfil');
  revisar('GET /api/mi/perfil', perfil.estado, 200);
  const docentes = perfil.datos.docentes;
  revisar('  ...7 docentes y la tutora', docentes.length, 8);
  const tablero = await est('GET', '/api/mi/tablero?dias=10');
  revisar('GET /api/mi/tablero (horas en común)', tablero.estado, 200);

  const mvrl = docentes.find((d) => d.clave === 'MVRL');
  const tutora = docentes.find((d) => d.es_tutor);
  const otroDoc = docentes.find((d) => !d.es_tutor && d.id_docente !== mvrl.id_docente);
  const rato = tablero.datos.datos.find((d) => d.id_docente === mvrl.id_docente).libres[0];
  const mot = (tipo, sensible = false) => motivos.datos.datos.find((m) => m.tipo_cita === tipo && m.sensible === sensible).id_motivo;
  const fin = (h) => { const [a, b] = h.split(':').map(Number); const t = a * 60 + b + 30; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

  const nueva = await est('POST', '/api/citas', {
    id_docente: mvrl.id_docente, fecha: rato.fecha, hora_inicio: rato.desde, hora_fin: fin(rato.desde),
    tipo: 'revision_calificacion', id_motivo: mot('revision_calificacion'), id_materia: mvrl.materias_lista[0].id_materia,
    unidad: 3, detalle: '¿Por qué tengo 8 en la unidad 3?',
  });
  revisar('POST /api/citas (revisión de calificación)', nueva.estado, 201);
  const idCita = nueva.datos?.id_cita;
  revisar('POST la misma hora otra vez (choque)', (await est('POST', '/api/citas', {
    id_docente: mvrl.id_docente, fecha: rato.fecha, hora_inicio: rato.desde, hora_fin: fin(rato.desde),
    tipo: 'asesoria', id_motivo: mot('asesoria'), id_materia: mvrl.materias_lista[0].id_materia, detalle: 'Otra vez la misma',
  })).estado, 409);
  revisar('POST materia que ese docente no te da', (await est('POST', '/api/citas', {
    id_docente: otroDoc.id_docente, fecha: rato.fecha, hora_inicio: '16:00', hora_fin: '16:30',
    tipo: 'asesoria', id_motivo: mot('asesoria'), id_materia: mvrl.materias_lista[0].id_materia, detalle: 'Materia equivocada',
  })).estado, 422);
  revisar('POST tutoría con quien no es tu tutora', (await est('POST', '/api/citas', {
    id_docente: mvrl.id_docente, fecha: rato.fecha, hora_inicio: '17:00', hora_fin: '17:30',
    tipo: 'tutoria', id_motivo: mot('tutoria'), detalle: 'Quiero platicar',
  })).estado, 422);
  revisar('POST motivo sensible (va a SIAUP)', (await est('POST', '/api/citas', {
    id_docente: tutora.id_docente, fecha: rato.fecha, hora_inicio: '12:00', hora_fin: '12:30',
    tipo: 'tutoria', id_motivo: mot('tutoria', true), detalle: 'Necesito hablar',
  })).estado, 422);
  revisar('POST revisión después del fin de cuatrimestre', (await est('POST', '/api/citas', {
    id_docente: mvrl.id_docente, fecha: '2026-12-16', hora_inicio: '16:00', hora_fin: '16:30',
    tipo: 'revision_calificacion', id_motivo: mot('revision_calificacion'), id_materia: mvrl.materias_lista[0].id_materia, detalle: 'Muy tarde',
  })).estado, 422);
  revisar('POST datos inválidos', (await est('POST', '/api/citas', { id_docente: 'x' })).estado, 400);
  revisar('Estudiante entrando a ruta de docente', (await est('GET', '/api/docente/citas')).estado, 404);
  revisar('Estudiante entrando a ruta de coordinación', (await est('GET', '/api/coordinacion/indicadores')).estado, 404);

  // IDOR: otro estudiante no ve ni cancela la cita de Carlos
  const otro = cliente();
  await otro('POST', '/api/auth/entrar', { usuario: '243691', contrasena: CONTRASENA });
  const susCitas = await otro('GET', '/api/mi/citas');
  revisar('IDOR: otro estudiante no ve la cita', String(!susCitas.datos.datos.some((c) => c.id_cita === idCita)), 'true');
  revisar('IDOR: otro estudiante no la puede cancelar', (await otro('POST', `/api/citas/${idCita}/cancelar`)).estado, 404);

  // ---------------- Docente ----------------
  const doc = cliente();
  revisar('Entrar como docente (MVRL)', (await doc('POST', '/api/auth/entrar', { usuario: 'mvrl@demo.upchiapas.edu.mx', contrasena: CONTRASENA })).estado, 200);
  const lista = await doc('GET', '/api/docente/citas?estado=pendiente');
  revisar('GET /api/docente/citas', lista.estado, 200);
  revisar('  ...solo ve sus citas (RLS)', String(lista.datos.datos.every((c) => c.id_docente === mvrl.id_docente)), 'true');
  revisar('Saltarse un estado (pendiente -> atendida)', (await doc('PATCH', `/api/docente/citas/${idCita}`, { estado: 'atendida' })).estado, 422);
  revisar('Confirmar la cita', (await doc('PATCH', `/api/docente/citas/${idCita}`, { estado: 'confirmada' })).estado, 200);
  revisar('Cerrar revisión sin resolución', (await doc('PATCH', `/api/docente/citas/${idCita}`, { estado: 'atendida' })).estado, 422);
  revisar('Cerrar revisión con resolución', (await doc('PATCH', `/api/docente/citas/${idCita}`, {
    estado: 'atendida', resolucion: 'se_corrige', respuesta: 'Faltaba sumar la práctica 2. Queda en 9.',
  })).estado, 200);
  const misCitas = await est('GET', '/api/mi/citas');
  revisar('El estudiante ve la respuesta', misCitas.datos.datos.find((c) => c.id_cita === idCita)?.resolucion, 'se_corrige');
  revisar('GET /api/docente/horas', (await doc('GET', '/api/docente/horas')).estado, 200);

  // ---------------- Bloqueo por fuerza bruta ----------------
  const atacante = cliente();
  let ultimo = 0;
  for (let i = 0; i < 5; i += 1) ultimo = (await atacante('POST', '/api/auth/entrar', { usuario: '243702', contrasena: `adivina ${i} 12345` })).estado;
  revisar('5 contraseñas mal: la cuenta queda en pausa', ultimo, 429);
  revisar('  ...ni con la contraseña correcta entra', (await atacante('POST', '/api/auth/entrar', { usuario: '243702', contrasena: CONTRASENA })).estado, 429);

  // ---------------- Coordinación ----------------
  const coord = cliente();
  revisar('Entrar como coordinación', (await coord('POST', '/api/auth/entrar', { usuario: 'coordinacion@demo.upchiapas.edu.mx', contrasena: CONTRASENA })).estado, 200);
  revisar('GET /api/coordinacion/indicadores', (await coord('GET', '/api/coordinacion/indicadores')).estado, 200);
  const eventos = await coord('GET', '/api/coordinacion/eventos?alertas=1');
  revisar('Bitácora de seguridad registra el bloqueo', String(eventos.datos.datos.some((e) => e.tipo === 'cuenta_bloqueada')), 'true');
  const bloqueadas = await coord('GET', '/api/coordinacion/bloqueadas');
  for (const b of bloqueadas.datos.datos) await coord('POST', `/api/coordinacion/cuentas/${b.id_cuenta}/desbloquear`);
  revisar('Desbloquear la cuenta', (await atacante('POST', '/api/auth/entrar', { usuario: '243702', contrasena: CONTRASENA })).estado, 200);
  revisar('GET /api/coordinacion/bitacora', (await coord('GET', '/api/coordinacion/bitacora?limite=5')).estado, 200);

  revisar('Salir', (await est('POST', '/api/auth/salir')).estado, 204);
  revisar('  ...la sesión ya no sirve', (await est('GET', '/api/mi/perfil')).estado, 401);
}

console.log(fallas ? `\n${fallas} prueba(s) fallaron` : '\nTodo bien');
process.exit(fallas ? 1 : 0);
