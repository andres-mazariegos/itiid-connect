// Eventos de seguridad (no repudio): inicios de sesión, fallos, bloqueos,
// códigos enviados... Se guardan en la tabla eventos_seguridad, que la
// base solo deja AGREGAR (un trigger impide editar o borrar).
// Nunca detenemos una petición porque falle este registro.
import { pool } from './db.js';

export function taparUsuario(u) {
  const t = String(u || '').slice(0, 120);
  if (/^\d{6}$/.test(t)) return `${t.slice(0, 3)}***`;
  const [a, d] = t.split('@');
  return d ? `${a.slice(0, 2)}***@${d}` : `${t.slice(0, 2)}***`;
}

export function registrarEvento(tipo, { idCuenta = null, usuario = null, ip = null, detalle = null } = {}) {
  pool.query(
    `INSERT INTO itiid.eventos_seguridad (tipo, id_cuenta, usuario, ip, detalle)
     VALUES ($1, $2, $3, $4, $5)`,
    [tipo, idCuenta, usuario ? taparUsuario(usuario) : null, ip || null, detalle ? String(detalle).slice(0, 200) : null],
  ).catch((err) => {
    console.error(JSON.stringify({ nivel: 'error', evento: 'eventos_seguridad', mensaje: err.message }));
  });
}
