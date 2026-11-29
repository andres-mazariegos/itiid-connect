// Sesiones con cookie.
//  - El token es aleatorio (32 bytes) y viaja en una cookie HttpOnly: el
//    JavaScript de la página no la puede leer, así que un XSS no la roba.
//  - SameSite=Strict: el navegador no la manda desde otros sitios (CSRF).
//  - En producción se llama __Host-itiid: el navegador exige HTTPS, sin
//    dominio y Path=/ (nadie de un subdominio la puede pisar).
//  - En la base solo se guarda su SHA-256: si alguien roba la tabla
//    sesiones, no puede entrar con eso.
import config from './config.js';
import { pool } from './db.js';
import { ErrorHttp } from './errores.js';
import { registrarEvento } from './eventos.js';
import { nuevoToken, sha256 } from './contrasenas.js';

export const NOMBRE_COOKIE = config.produccion ? '__Host-itiid' : 'itiid_sesion';

function leerCookies(req) {
  const salida = {};
  for (const parte of (req.get('cookie') || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) salida[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return salida;
}

function ponerCookie(res, valor, segundos) {
  const partes = [`${NOMBRE_COOKIE}=${valor}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${segundos}`];
  if (config.produccion) partes.push('Secure');
  res.append('Set-Cookie', partes.join('; '));
}

export async function abrirSesion(req, res, idCuenta) {
  const token = nuevoToken();
  const segundos = config.sesionHoras * 3600;
  await pool.query(
    `INSERT INTO itiid.sesiones (id_cuenta, hash_token, expira_en, ip, agente)
     VALUES ($1, $2, now() + make_interval(secs => $3), $4, $5)`,
    [idCuenta, sha256(token), segundos, req.ip || null, (req.get('user-agent') || '').slice(0, 200)],
  );
  await pool.query('UPDATE itiid.cuentas SET ultimo_acceso = now() WHERE id_cuenta = $1', [idCuenta]);
  ponerCookie(res, token, segundos);
}

export async function cerrarSesion(req, res) {
  const token = leerCookies(req)[NOMBRE_COOKIE];
  if (token) {
    await pool.query('UPDATE itiid.sesiones SET revocada_en = now() WHERE hash_token = $1 AND revocada_en IS NULL', [sha256(token)]);
  }
  ponerCookie(res, '', 0);
}

// Lee la cookie y, si la sesión sirve, deja la cuenta en req.cuenta
export async function cargarSesion(req, res, next) {
  try {
    const token = leerCookies(req)[NOMBRE_COOKIE];
    if (!token || token.length > 100) return next();
    const { rows } = await pool.query(
      `SELECT s.id_sesion, s.ultima_actividad, c.id_cuenta, c.rol, c.id_estudiante, c.id_docente, c.correo,
              c.totp_activo, e.matricula
       FROM itiid.sesiones s
       JOIN itiid.cuentas c ON c.id_cuenta = s.id_cuenta AND c.estado = 'activa'
       LEFT JOIN itiid.estudiantes e ON e.id_estudiante = c.id_estudiante
       WHERE s.hash_token = $1 AND s.revocada_en IS NULL AND s.expira_en > now()
         AND s.ultima_actividad > now() - make_interval(mins => $2)`,
      [sha256(token), config.sesionInactividadMin],
    );
    if (!rows.length) { ponerCookie(res, '', 0); return next(); }
    const s = rows[0];
    req.cuenta = {
      idCuenta: s.id_cuenta, rol: s.rol, idEstudiante: s.id_estudiante, idDocente: s.id_docente,
      correo: s.correo, matricula: s.matricula, totpActivo: s.totp_activo, idSesion: s.id_sesion,
    };
    // La actividad se anota cada 5 minutos como mucho (no en cada petición)
    if (Date.now() - new Date(s.ultima_actividad).getTime() > 5 * 60_000) {
      pool.query('UPDATE itiid.sesiones SET ultima_actividad = now() WHERE id_sesion = $1', [s.id_sesion]).catch(() => {});
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requiere(...roles) {
  return (req, res, next) => {
    if (!req.cuenta) return next(new ErrorHttp(401, 'Inicia sesión para continuar.'));
    if (!roles.includes(req.cuenta.rol)) {
      registrarEvento('acceso_denegado', { idCuenta: req.cuenta.idCuenta, ip: req.ip, detalle: req.originalUrl.split('?')[0] });
      // 404 y no 403: a quien no le toca, la ruta "no existe"
      return next(new ErrorHttp(404, 'Esa ruta no existe en la API.'));
    }
    return next();
  };
}

// CSRF: además de SameSite=Strict, todo lo que cambia datos debe traer el
// encabezado X-ITIID (un formulario de otro sitio no lo puede poner) y, si
// el navegador manda Origin, debe ser el de nuestra página.
export function protegerCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-itiid') !== '1') return next(new ErrorHttp(403, 'Petición rechazada (falta el encabezado de la página).'));
  const origen = req.get('origin');
  if (origen && !config.origenesPermitidos.includes(origen)) {
    return next(new ErrorHttp(403, 'Petición rechazada: origen no permitido.'));
  }
  return next();
}
