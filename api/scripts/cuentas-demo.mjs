// SOLO PARA TU COMPU: crea cuentas de prueba sin mandar correos, para
// probar la página y correr la prueba de humo.
//
//   npm run cuentas-demo
//
// Crea: estudiantes 243790, 243691, 243702 y 243810; la docente MVRL; la
// tutora TUT7C; y una cuenta de coordinación. Todas con la contraseña de
// DEMO_CONTRASENA (por omisión: "cafe con pan dulce 7C").
// No corre contra una base que no sea local, para no crear cuentas
// débiles en Supabase por accidente.
import pg from 'pg';
import config from '../src/config.js';
import { hashContrasena } from '../src/contrasenas.js';

const url = new URL(config.databaseUrl);
if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
  console.log('cuentas-demo solo funciona con una base local (localhost). En la nube usa el registro con código y las invitaciones.');
  process.exit(1);
}
const contrasena = process.env.DEMO_CONTRASENA || 'cafe con pan dulce 7C';
const cliente = new pg.Client({ connectionString: config.databaseUrl });
await cliente.connect();

async function cuenta(rol, { matricula, clave, correo }) {
  let idEst = null; let idDoc = null; let mail = correo;
  if (matricula) {
    const r = await cliente.query('SELECT id_estudiante, lower(correo) AS correo FROM itiid.estudiantes WHERE matricula = $1', [matricula]);
    idEst = r.rows[0].id_estudiante; mail = r.rows[0].correo;
  }
  if (clave) {
    const r = await cliente.query('SELECT id_docente FROM itiid.docentes WHERE clave_docente = $1', [clave]);
    idDoc = r.rows[0].id_docente;
    mail = mail || `${clave.toLowerCase()}@demo.upchiapas.edu.mx`;
  }
  const hash = await hashContrasena(contrasena); // sal distinta en cada cuenta
  await cliente.query(
    `INSERT INTO itiid.cuentas (rol, id_estudiante, id_docente, correo, hash_contrasena)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (correo) DO UPDATE SET hash_contrasena = EXCLUDED.hash_contrasena,
       intentos_fallidos = 0, bloqueada_hasta = NULL`,
    [rol, idEst, idDoc, mail, hash],
  );
  console.log(`  ${rol.padEnd(13)} ${matricula || mail}`);
}

console.log(`Cuentas de prueba (contraseña: "${contrasena}"):`);
for (const m of ['243790', '243691', '243702', '243810']) await cuenta('estudiante', { matricula: m });
await cuenta('docente', { clave: 'MVRL' });
await cuenta('docente', { clave: 'TUT7C' });
await cuenta('coordinacion', { correo: 'coordinacion@demo.upchiapas.edu.mx' });
await cliente.end();
