// Crea una invitación y muestra el enlace. Sirve para la PRIMERA cuenta de
// coordinación (después, coordinación invita desde la página).
//
//   npm run invitar -- coordinacion tu.correo@ids.upchiapas.edu.mx
//   npm run invitar -- docente correo@upchiapas.edu.mx MVRL
//
// Usa la DATABASE_URL del .env. El enlace se muestra una sola vez.
import pg from 'pg';
import config from '../src/config.js';
import { nuevoToken, sha256 } from '../src/contrasenas.js';

const [rol, correoCrudo, clave] = process.argv.slice(2);
if (!['coordinacion', 'docente'].includes(rol) || !correoCrudo) {
  console.log('Uso: npm run invitar -- coordinacion|docente correo [CLAVE_DOCENTE]');
  process.exit(1);
}
const correo = correoCrudo.trim().toLowerCase();
const url = new URL(config.databaseUrl);
const local = ['localhost', '127.0.0.1'].includes(url.hostname);
const cliente = new pg.Client({ connectionString: config.databaseUrl, ssl: local ? false : { rejectUnauthorized: false } });
await cliente.connect();
let idDocente = null;
if (clave) {
  const r = await cliente.query('SELECT id_docente FROM itiid.docentes WHERE clave_docente = $1', [clave.toUpperCase()]);
  if (!r.rows.length) { console.log(`No existe el docente con clave ${clave}`); process.exit(1); }
  idDocente = r.rows[0].id_docente;
} else if (rol === 'docente') {
  console.log('Para un docente indica su clave (ej. MVRL).'); process.exit(1);
}
const token = nuevoToken();
await cliente.query(
  `INSERT INTO itiid.invitaciones (rol, id_docente, correo, hash_token, expira_en)
   VALUES ($1, $2, $3, $4, now() + INTERVAL '72 hours')`,
  [rol, idDocente, correo, sha256(token)],
);
await cliente.end();
console.log(`\nInvitación de ${rol} para ${correo} (vence en 72 horas, un solo uso):\n\n  ${config.appUrl}/#invitacion=${token}\n`);
