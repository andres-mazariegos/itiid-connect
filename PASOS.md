# Pasos para la Unidad III: base, cuentas, API, página y Railway

**Objetivo:** que un estudiante de ITIID cree su cuenta con su matrícula, vea los ratos en que él y cada uno de sus docentes (y su tutora) están libres según los horarios reales y el Calendario Escolar 2026-2027, y pida una asesoría, una tutoría o una revisión de calificación antes del fin de cuatrimestre.

Esta guía va en orden. Cada paso dice **dónde** se hace (Supabase, Atlas, Resend, tu terminal, GitHub o Railway) y **qué debe salir** para saber que quedó bien.

| Pieza | Dónde vive | Qué hace |
|---|---|---|
| PostgreSQL | Supabase (el proyecto de Heber) | Horarios, calendario, cuentas, sesiones, citas, reglas y RLS |
| MongoDB | Atlas M0 (el cluster de la U2) | Bitácora de cada petición a la API |
| Correo | Resend (el mismo de Umbral) | Códigos de verificación, avisos de citas y recordatorios con `.ics` |
| API y página | Railway, dos servicios en un proyecto | La página solo le habla a la API; la API habla con las bases |

Tres avisos antes de empezar:

- **Lo que hizo Heber en Supabase se queda.** No se corre `01_esquema.sql` ni se borra el esquema.
- **Ya no se entra solo con la matrícula.** Cada quien crea su cuenta y la universidad le manda el código a su correo institucional. Sin sesión, la API no enseña ningún horario ni ninguna cita.
- **Ninguna contraseña, token ni cadena de conexión va en el chat del equipo, en capturas o en GitHub.** Solo en el `.env` de tu compu y en las variables de Railway.

## Paso 1. Copiar la versión nueva encima de tus repos

Con `ITIID-Connect-Final.zip` en Descargas. Esto **sobrescribe** archivos dentro de `GitHub\itiid-connect` y `GitHub\itiid-connect-web` en tu Escritorio (no toca tu `.env` ni `.git`):

```powershell
$zip  = "$HOME\Downloads\ITIID-Connect-Final.zip"
$tmp  = "$env:TEMP\itiid-final"
$base = "$HOME\OneDrive\Desktop\GitHub"
Expand-Archive $zip -DestinationPath $tmp -Force
robocopy "$tmp\itiid-connect"     "$base\itiid-connect"     /E /XD node_modules .git /XF .env
robocopy "$tmp\itiid-connect-web" "$base\itiid-connect-web" /E /XD node_modules .git /XF .env
```

Tres archivos de la API se reemplazaron por otros y hay que borrarlos:

```powershell
cd "$base\itiid-connect"
git rm api/src/rutas/citas.js api/src/rutas/docentes.js api/src/rutas/estudiantes.js
git status
```

`git status` debe mostrar como **nuevos**: `LICENSE`, `logo.png`, `preview.png`, `sql/11_cuentas_y_seguridad.sql`, `sql/12_agenda.sql`, `sql/13_coordinacion.sql`, `api/scripts/` y en `api/src/` los archivos `contrasenas.js`, `correo.js`, `eventos.js`, `notificar.js`, `sesion.js`, `totp.js` y `rutas/auth.js`, `rutas/estudiante.js`, `rutas/docente.js`, `rutas/coordinacion.js`. **No debe aparecer ningún `.env` ni la carpeta `entrega`.**

El archivo `entrega\nombres_docentes_privado.sql` del zip **no** se copia a los repos: déjalo en Descargas.

## Paso 2. Probar en tu compu con Docker

El script 10 cambió mucho (calendario real) y hay cuatro scripts nuevos, así que la base de Docker se **borra y se vuelve a crear**. Solo es la copia local; Supabase no se toca.

Abre Docker Desktop y espera a que diga *Engine running*. Luego:

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect"
docker compose down -v
$env:POSTGRES_PASSWORD = "local243790"
docker compose up -d
Start-Sleep -Seconds 20
docker logs itiid_postgres 2>&1 | Select-String "ERROR|ready to accept"
```

Debe salir `database system is ready to accept connections` y **ninguna** línea con `ERROR`. Docker corre solo los scripts 01 al 13 en orden.

Contraseña local del usuario de la API (la misma de tu `.env`):

```powershell
docker exec itiid_postgres psql -U postgres -d itiid -c "ALTER ROLE api_itiid PASSWORD 'local243790'"
```

Tu `api\.env` ya tiene `DATABASE_URL`. Compáralo con `api\.env.example` y agrega lo nuevo (`APP_URL=http://localhost:8080`, `TRUST_PROXY=1`, `SECRETO_CODIGOS` vacío). Si todavía tiene `ADMIN_TOKEN`, bórralo: ya no se usa.

Cuentas de prueba (solo en local; el script se niega a correr contra la nube):

```powershell
cd api
npm install
npm run cuentas-demo
```

Crea las cuentas de 243790, 243691, 243702 y 243810, de los docentes MVRL y TUT7C (`mvrl@demo.upchiapas.edu.mx`, `tut7c@demo.upchiapas.edu.mx`) y de `coordinacion@demo.upchiapas.edu.mx`. Todas con la contraseña `cafe con pan dulce 7C`.

Terminal 1, la API:

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect\api"
npm run dev
```

Terminal 2, la página:

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect-web"
$env:API_URL = "http://localhost:3000"
npm start
```

Terminal 3, la prueba de humo:

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect\api"
npm run humo
```

Deben salir **49** líneas `OK` y al final `Todo bien`.

Abre `http://localhost:8080` y prueba:

1. **Entrar** con `243790` y la contraseña de arriba. Debe salir el tablero con 8 renglones (la tutora primero) y, en rojo, los días que faltan para el 15 de diciembre.
2. **Pedir cita** > Tutoría > motivo *Salud o atención psicológica*: la página te manda a SIAUP y no guarda nada.
3. **Pedir cita** > Revisión de calificación > Optativa I, unidad 3, un hueco marcado. Sale el folio.
4. **Calendario**: los días pasados en gris, el 16 de noviembre como suspensión y el 15 de diciembre como fin de cuatrimestre.
5. **Salir** y entrar como `mvrl@demo.upchiapas.edu.mx`: en la agenda está la revisión; confírmala.
6. **Crear cuenta** con `243655`: el código de 6 dígitos aparece en la terminal 1 (sin Resend, el correo se escribe en la consola).
7. Pon mal la contraseña de `243691` cinco veces: la sexta dice que la cuenta está en pausa 15 minutos. Entra como coordinación > **Seguridad** y desbloquéala.

## Paso 3. Actualizar Supabase (SQL Editor)

Proyecto `itiid-connect` > **SQL Editor** > **New query**. Cada archivo se pega **completo** y se le da **Run**. Todos van dentro de `BEGIN ... COMMIT`: si algo falla no se aplica nada.

En orden. Los que Heber ya corrió **no** se repiten:

| Script | Qué agrega | ¿Se corre? |
|---|---|---|
| `06_migracion_de_horarios.sql` | Horarios reales de 7C, docentes con clave | Solo si no se ha corrido (si `SELECT count(*) FROM itiid.bloques_horario` da 97, ya está) |
| `07_api.sql` | Rol de la API, bitácora de respaldo | Sí (se puede repetir) |
| `08_integridad_auditoria.sql` | `EXCLUDE` contra citas encimadas, historial | Sí (se puede repetir) |
| `10_identificacion_calendario.sql` | Tutora del grupo, Calendario Escolar 2026-2027 completo, periodos | Sí |
| `11_cuentas_y_seguridad.sql` | Cuentas, códigos, invitaciones, sesiones, bitácora de seguridad, RLS por sesión | Sí |
| `12_agenda.sql` | Horas de atención, motivos, máquina de estados, compartidas, nueva `registrar_cita` | Sí |
| `13_coordinacion.sql` | Indicadores por materia y unidad | Sí |

No se corren `01` (borraría todo) ni `09` (la bitácora va en Atlas).

### 3.1 Contraseña del usuario de la API

`api_itiid` se crea **sin contraseña** para que ninguna quede en GitHub. En una consulta nueva, solo esta línea, con una clave larga de letras, números y guiones (un `@`, `#` o `/` rompe la cadena de conexión):

```sql
ALTER ROLE api_itiid PASSWORD 'escribe-aqui-una-clave-larga';
```

**Run**, luego **borra el texto** y no guardes la consulta.

### 3.2 Comprobar las reglas (captura esta pantalla)

```sql
SET search_path TO itiid;

-- El calendario real: evaluación docente, estancias, fin de cuatrimestre
SELECT * FROM calendario_entre('2026-11-30', '2026-12-20');

-- Los 7 docentes de 7C y la tutora, para Carlos (id 1)
SELECT * FROM docentes_de_estudiante(1);

-- Ratos libres en común con MVRL: sin clases de ninguno, sin citas, dentro de su horario de atención
SELECT * FROM horas_en_comun(1, 1, '2026-12-01', '2026-12-04');
```

Y las tres reglas de `registrar_cita` (la primera da un folio; las otras dos, error):

```sql
SET search_path TO itiid;
SELECT registrar_cita('243790', 1, '2026-12-03', '16:00', '16:30', '¿Por qué tengo 8 en la U3?',
       'revision_calificacion', 6, 1, 3::SMALLINT) AS folio;
SELECT registrar_cita('243790', 1, '2026-12-17', '16:00', '16:30', 'Muy tarde',
       'revision_calificacion', 6, 1, 3::SMALLINT);     -- Fuera de plazo (fin de cuatrimestre 15/12/2026)
SELECT registrar_cita('243790', 10, '2026-12-07', '12:00', '12:30', 'Quiero hablar',
       'tutoria', 16);                                  -- No permitido: ese motivo se atiende en SIAUP
```

La máquina de estados (cambia `7` por el folio que te salió):

```sql
SET search_path TO itiid;
UPDATE citas SET estado = 'atendida' WHERE id_cita = 7;   -- ERROR: de pendiente a atendida
UPDATE citas SET estado = 'cancelada', observaciones = 'Prueba del paso 3.2' WHERE id_cita = 7;   -- sí
```

### 3.3 Pruebas de siempre

Corre `pruebas/01_consultas.sql` completo y `02`, `03` y `04` un bloque a la vez. Deben salir los mismos errores esperados: **9** en restricciones, **2** en transacciones y **5** en permisos.

### 3.4 Nombres reales (solo para la presentación)

`nombres_docentes_privado.sql` (no está en GitHub) pone los nombres completos de los docentes y de la tutora. Con las cuentas, solo los ve quien inició sesión, pero aun así córrelo solo para la presentación. Para regresar a las claves:

```sql
UPDATE itiid.docentes SET nombre = 'Docente', apellidos = clave_docente WHERE clave_docente <> 'MVRL';
```

## Paso 4. MongoDB Atlas para la bitácora

Si ya hiciste esto en la versión anterior, salta al paso 5.

1. **Database Access** > **Add New Database User**: `itiid_api`, contraseña **Autogenerate** (solo letras y números), **Specific Privileges** > `readWrite` sobre `itiid_connect`. Nada más.
2. **Network Access** > **Add IP Address** > `0.0.0.0/0`. Railway no da IP fija; lo que protege la base es el usuario limitado, su contraseña y TLS.
3. Colección con validador, entrando con tu usuario administrador de la U2:

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect"
mongosh "mongodb+srv://comercio-u2.zepcsbi.mongodb.net/" --apiVersion 1 --username TU_USUARIO_ADMIN --file nosql/bitacora.mongodb.js
```

Debe imprimir `Colección bitacora creada con validador`, los índices (`_id_`, `ttl_fecha`, `ruta_fecha`, `estado_fecha`) y `Esperado, el validador rechazó el documento`.

4. **Connect** > **Drivers** > Node.js: cambia `<db_username>` por `itiid_api` y `<db_password>` por su contraseña. Esa es tu `MONGODB_URI`.

## Paso 5. Resend para los correos

Se usa la misma cuenta y el mismo dominio de Umbral (`mazariegoscarlos.com`, ya verificado). No se toca nada de Umbral.

1. [resend.com](https://resend.com) > **API Keys** > **Create API Key**. Nombre `itiid-connect`, permiso **Sending access**, dominio `mazariegoscarlos.com`.
2. Cópiala (solo se muestra una vez). Esa es tu `RESEND_API_KEY`.
3. El remitente será `ITIID Connect <citas@mazariegoscarlos.com>`. No hace falta crear ese buzón.

El plan gratis manda 100 correos al día, de sobra para la clase. Si un código no llega, que revisen la carpeta de correo no deseado del correo institucional.

## Paso 6. Las demás claves

**Cadena de PostgreSQL.** Supabase > **Connect** > **Session pooler**. Cambia `postgres.wmqxsxmiaotwzijijtip` por `api_itiid.wmqxsxmiaotwzijijtip` y `[YOUR-PASSWORD]` por la del paso 3.1, sin corchetes. Se usa el Session pooler porque la conexión directa del plan gratis es solo IPv6.

**Llave de los códigos** (`SECRETO_CODIGOS`, firma con HMAC los códigos de 6 dígitos):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Guarda `DATABASE_URL`, `MONGODB_URI`, `RESEND_API_KEY` y `SECRETO_CODIGOS` en un lugar seguro.

## Paso 7. Subir a GitHub

Comprueba que el `.env` está protegido (debe imprimir `api/.env`; si no imprime nada, **no hagas commit**):

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect"
git check-ignore api/.env
```

### 7.1 Backend

```powershell
git add sql/10_identificacion_calendario.sql sql/11_cuentas_y_seguridad.sql sql/12_agenda.sql sql/13_coordinacion.sql
git commit -m "Base: calendario escolar 2026-2027, cuentas verificadas, agenda con motivos y máquina de estados, indicadores"

git add api
git commit -m "API: cuentas con Argon2id, sesión en cookie HttpOnly, MFA, invitaciones, correos con .ics y roles"

git add pruebas app
git commit -m "Pruebas y app de consola alineadas con la nueva registrar_cita"

git add README.md PASOS.md docs LICENSE logo.png preview.png .gitignore
git commit -m "README completo, licencia MIT, logo y vista previa"

git push
```

Si Heber o Axel ya subieron cambios, `git push` lo rechaza: `git pull --rebase` y otra vez `git push`.

### 7.2 Frontend

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect-web"
git check-ignore .env

git add server.js .env.example .gitignore package.json railway.json
git commit -m "Servidor sin dependencias: CSP estricta y proxy de /api al mismo dominio"

git add public
git commit -m "Cuentas, tablero de horas en común, pedir cita por motivo, calendario escolar y paneles de docente y coordinación"

git add README.md LICENSE logo.png preview.png
git commit -m "README completo, licencia MIT, logo y vista previa"

git push
```

### 7.3 La sección About de cada repo

En GitHub, en la página del repo, el engrane junto a **About**:

| Repo | Description | Website | Topics |
|---|---|---|---|
| `itiid-connect` | `Base de datos y API de ITIID Connect: asesorías, tutorías y revisiones de calificación con los horarios reales de la UP Chiapas (PostgreSQL en Supabase, MongoDB Atlas, Node.js).` | el dominio de la página | `postgresql`, `supabase`, `mongodb`, `nodejs`, `express`, `railway` |
| `itiid-connect-web` | `Página de ITIID Connect: ve cuándo tú y tu docente están libres y pide tu cita antes del fin de cuatrimestre (UP Chiapas).` | el dominio de la página | `javascript`, `html`, `css`, `railway` |

Que Heber y Axel sean colaboradores de los dos: **Settings** > **Collaborators** > **Add people**.

## Paso 8. Publicar en Railway

### 8.1 La API

1. Proyecto de Railway > **Create** > **GitHub Repo** > `itiid-connect` (si ya existe el servicio, solo se redespliega con el `push`).
2. **Settings** > **Source** > **Root Directory**: `/api`. Nombre del servicio: `itiid-connect-api`. Región: **US East (Virginia)**, cerca de Supabase (`us-east-2`).
3. **Variables**:

| Nombre | Valor |
|---|---|
| `DATABASE_URL` | la del paso 6 |
| `MONGODB_URI` | la del paso 4 |
| `RESEND_API_KEY` | la del paso 5 |
| `CORREO_REMITENTE` | `ITIID Connect <citas@mazariegoscarlos.com>` |
| `SECRETO_CODIGOS` | la del paso 6 |
| `APP_URL` | `https://` + el dominio de la página (paso 8.2), sin `/` al final |
| `CORS_ORIGINS` | lo mismo que `APP_URL` |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `2` |
| `PORT` | `8080` |

Si ya tenía `ADMIN_TOKEN`, bórrala.

4. **No** le generes dominio público a la API: la página le habla por la red privada de Railway. Así nadie puede llegarle a la API sin pasar por la página.

### 8.2 La página

1. **Create** > **GitHub Repo** > `itiid-connect-web`. Nombre: `itiid-connect-web`.
2. **Variables**: `API_URL` = `http://itiid-connect-api.railway.internal:8080` y `NODE_ENV` = `production`.
3. **Settings** > **Networking** > **Generate Domain**, o dominio propio: **Custom Domain** > `itiid.mazariegoscarlos.com` y en Porkbun un registro `CNAME` con host `itiid` y el valor que te dé Railway (sin tocar el de `umbral`).
4. Ese dominio va en `APP_URL` y `CORS_ORIGINS` de la API (paso 8.1).

Abre `https://DOMINIO/api/salud`. Debe decir `"base":"ok"`, `"base_bitacora":"ok"` y `"destino":"mongodb"`.

### 8.3 La primera cuenta de coordinación

Las cuentas de docente y coordinación no se registran solas: se invitan. La primera se crea desde tu compu, apuntando a Supabase. En `api\.env` cambia **por un momento** `DATABASE_URL` a la de Supabase y `APP_URL` al dominio de la página, y corre:

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect\api"
npm run invitar -- coordinacion 243790@ids.upchiapas.edu.mx
```

Imprime un enlace que vence en 72 horas y sirve una vez. Ábrelo, pon tu contraseña y ya tienes coordinación. **Regresa tu `.env` a la base de Docker.**

Desde la página, en **Coordinación** > **Docentes** > **Invitar**, invita a la maestra con su clave `MVRL` y su correo. La página te da el enlace y también se lo manda por correo. Luego, en **Mi cuenta**, actívate la verificación en dos pasos (Google Authenticator o Microsoft Authenticator).

Heber, Axel y cualquier compañero solo entran a **Crear cuenta** con su matrícula.

## Paso 9. Probar lo publicado

```powershell
cd "$HOME\OneDrive\Desktop\GitHub\itiid-connect\api"
node pruebas/humo.mjs https://DOMINIO-DE-LA-PAGINA
node pruebas/estres.mjs https://DOMINIO-DE-LA-PAGINA 1000 50
```

En la nube no existen las cuentas de prueba, así que la parte con sesión de la prueba de humo se salta. Lo público, los `401` sin sesión, los `403` por CSRF y los `429` sí se revisan. En la de estrés vas a ver muchos `429`: es el límite por IP funcionando. Abre al mismo tiempo **Railway** > **Metrics** para la captura.

En el salón todos salen con la misma IP de la escuela. Si el día de la presentación aparece "Demasiadas peticiones", sube `RATE_LIMIT_LECTURA` a `2000` en la API.

La bitácora de seguridad no se puede alterar, ni siquiera desde Supabase. Después de entrar unas veces a la página:

```sql
SET search_path TO itiid;
SELECT fecha, tipo, usuario, detalle FROM eventos_seguridad ORDER BY fecha DESC LIMIT 10;
DELETE FROM eventos_seguridad WHERE id_evento = (SELECT max(id_evento) FROM eventos_seguridad);
-- ERROR: La bitácora de seguridad no se puede modificar ni borrar
```

Falla de conexión: en Atlas > **Network Access** borra un momento la regla `0.0.0.0/0`. La página sigue funcionando y `/api/salud` dice `"base_bitacora":"sin conexión"`. Al regresar la regla, en unos segundos vuelve a `ok`.

## Paso 10. Respaldo

Supabase Free no hace respaldos automáticos. Esto **crea** la carpeta `respaldos-itiid` en tu Escritorio, fuera de los repos:

```powershell
mkdir "$HOME\OneDrive\Desktop\respaldos-itiid"; cd "$HOME\OneDrive\Desktop\respaldos-itiid"
docker exec itiid_postgres pg_dump "CADENA_SESSION_POOLER_CON_USUARIO_POSTGRES" --schema=itiid -Fc -f /tmp/r.dump
docker cp itiid_postgres:/tmp/r.dump itiid_respaldo.dump
mongodump --uri="TU_MONGODB_URI" --db=itiid_connect --archive=bitacora.gz --gzip
```

## Paso 11. Capturas para la documentación

Pantalla completa y **sin contraseñas, tokens ni cadenas visibles**. En las de la página, que se vea el dominio en la barra.

| Clave | Qué capturar | Dónde | Quién |
|---|---|---|---|
| C1 | `calendario_entre`, `docentes_de_estudiante` y `horas_en_comun` | Supabase, paso 3.2 | Heber |
| C2 | El folio, "Fuera de plazo" y "No permitido... SIAUP" | Supabase, paso 3.2 | Heber |
| C3 | "Cambio de estado no permitido" | Supabase, paso 3.2 | Heber |
| C4 | La tabla `cuentas` con la columna `hash_contrasena` (`$argon2id$...`) | Supabase > Table Editor > `itiid` | Heber |
| C5 | El `DELETE` rechazado en `eventos_seguridad` | Supabase, paso 9 | Heber |
| C6 | La tabla `citas` antes y después de crear, confirmar y cancelar | Supabase > Table Editor | Heber |
| C7 | Salida de `bitacora.mongodb.js` | Terminal, paso 4 | Carlos |
| C8 | Un documento de la bitácora y las pestañas **Indexes** y **Validation** | Atlas > Browse Collections | Carlos |
| C9 | Los dos servicios activos y las variables con valores ocultos | Railway | Carlos |
| C10 | `/api/salud` con las dos bases en `ok` | Navegador | Carlos |
| C11 | Prueba de humo y prueba de estrés con la gráfica de Metrics | Terminal y Railway, paso 9 | Carlos |
| C12 | Las cabeceras de seguridad (CSP, HSTS, nosniff) | Navegador > F12 > Network > el documento > Headers | Carlos |
| C13 | La cookie `__Host-itiid` con **HttpOnly**, **Secure** y **SameSite Strict** | F12 > Application > Cookies | Carlos |
| C14 | Crear cuenta: el aviso del código y el correo recibido | La página y el correo institucional | Axel |
| C15 | Cuenta en pausa tras 5 intentos | La página | Axel |
| C16 | El tablero de horas en común con el aviso de días para el fin de cuatrimestre | La página | Axel |
| C17 | Pedir cita: lista de motivos y el aviso de SIAUP con *Salud o atención psicológica* | La página | Axel |
| C18 | Revisión de calificación con su folio y luego con su resolución | La página (estudiante y docente) | Axel |
| C19 | Calendario escolar con días pasados en gris y la leyenda | La página | Axel |
| C20 | Asesoría compartida: abierta con cupo y un compañero unido | Dos navegadores, dos cuentas | Axel |
| C21 | El conflicto: dos cuentas piden la misma hora del mismo docente | Dos navegadores | Axel |
| C22 | Indicadores de coordinación y la bitácora de seguridad | La página como coordinación | Carlos |
| C23 | El correo de aviso con el archivo `.ics` | Correo | Carlos |

## Evidencias para la rúbrica

| Criterio | Evidencia |
|---|---|
| Arquitectura (10) | Diagrama del README, los dos servicios en Railway, la red privada (C9) |
| Conexión a la nube y credenciales (10) | Variables ocultas (C9), `git check-ignore`, `/api/salud` (C10) |
| CRUD (15) | Pedir (crear), Mis citas (leer), confirmar y responder (actualizar), cancelar (C6, C18) |
| Consumo y visualización (10) | Tablero, calendario e indicadores con estados de cargando, vacío y error (C16, C19, C22) |
| Validación y códigos HTTP (7) | `409` conflicto, `422` fuera de plazo, `400` datos malos, `401` sin sesión, `429` límite (C2, C11, C21) |
| Seguridad (4) | Argon2id (C4), cookie (C13), cabeceras (C12), pausa por intentos (C15), bitácora inalterable (C5), RLS por sesión |
| Repositorio y evidencias (4) | Commits en los dos repos, README, LICENSE, logo, vista previa y About |

## Si algo sale mal

| Mensaje | Qué pasa | Qué hacer |
|---|---|---|
| `password authentication failed for user "api_itiid"` | La contraseña no es la del paso 3.1 | Repite el `ALTER ROLE` y actualiza `DATABASE_URL` |
| `Tenant or user not found` | Falta `.wmqxsxmiaotwzijijtip` en el usuario | Copia otra vez la cadena del Session pooler |
| `En producción SECRETO_CODIGOS debe tener al menos 32 caracteres` | Falta o es corta | Genérala con el comando del paso 6 |
| La página dice "No hay conexión con el servidor" | `API_URL` mal o la API sin `PORT=8080` | Revisa las dos variables |
| Entra pero al pedir algo dice "Petición rechazada: origen no permitido" | `APP_URL` de la API no coincide con el dominio de la página | Que sea exactamente `https://` + el dominio |
| El código no llega | `RESEND_API_KEY` vacía o mal | Revisa la variable y los logs de Resend; mira el correo no deseado |
| `permission denied for table ...` | Faltó un script o se corrió en otro orden | Corre otra vez 07, 10, 11, 12 y 13 |
| `"base_bitacora":"sin conexión"` | Atlas no deja entrar a Railway | Revisa la regla `0.0.0.0/0` |
| "Sin conexión con la base de datos" | Supabase pausó el proyecto | Supabase > **Restore project** |
| En Docker: `database "itiid" does not exist` o errores al arrancar | Quedó el volumen anterior | `docker compose down -v` y otra vez `up -d` |

## Certificado de Supabase (opcional)

La conexión ya va cifrada. Para que además la API compruebe que el certificado es de Supabase: **Project Settings** > **Database** > **SSL Configuration** > **Download certificate**, copia todo el `.crt` y pégalo en una variable de Railway llamada `DB_CA_CERT`.
