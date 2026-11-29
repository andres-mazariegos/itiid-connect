# Pasos para la Unidad III: migración, MongoDB, API, frontend y Railway

**Objetivo del proyecto:** un estudiante escribe su matrícula, ve a los docentes que le dan clase este cuatrimestre y a su tutora, ve cuándo tienen hora libre y les pide una asesoría, una tutoría o una revisión de calificación antes de la captura en SIAUP.

Esta guía va en orden. Cada paso dice dónde se hace (Supabase, Atlas, tu terminal, GitHub o Railway) y qué debe salir para saber que quedó bien.

Al final quedan tres piezas en la nube:

| Pieza | Dónde vive | Qué guarda o hace |
|---|---|---|
| PostgreSQL | Supabase (lo que montó Heber) | Docentes, tutores, horarios, calendario, citas, roles y RLS |
| MongoDB | Atlas, cluster gratis M0 (el de la U2) | Bitácora de cada petición a la API |
| API y frontend | Railway (plan Hobby), dos servicios | La API habla con las dos bases; la página solo habla con la API |

Antes de empezar, dos avisos:

- **Lo que hizo Heber en Supabase se queda.** No se vuelve a correr `01_esquema.sql` ni se borra el esquema. El script `06` solo agrega lo que falta y cambia los datos de prueba por los horarios reales. Los datos de prueba no se pierden: se copian al esquema `itiid_respaldo_v1`.
- **La página en Railway es pública.** Cualquiera con el enlace la puede abrir. Por eso el repositorio solo tiene las claves de los docentes (MVRL, HISC...). Si en Supabase corren `nombres_docentes_privado.sql`, los nombres completos y sus horarios quedan visibles en internet. Lo recomendable es no correrlo en la base que usa Railway, o correrlo solo para la presentación y luego regresar a las claves (paso 2.6).

## Paso 1. Dos repositorios: qué va en cada uno

El proyecto **no** es Next.js ni una sola app: son dos programas separados, cada uno en su repositorio y cada uno como un servicio en Railway.

| Repositorio | Qué tiene | Estado |
|---|---|---|
| `itiid-connect` (backend) | Scripts SQL, script de MongoDB, la API en `api/`, pruebas, README y este archivo | Ya existe en GitHub (andres-mazariegos/itiid-connect) |
| `itiid-connect-web` (frontend) | La página (`public/`) y un servidor chiquito (`server.js`) que la entrega | Hay que crearlo (paso 6.2) |

La página nunca se conecta a las bases: solo le habla a la API por HTTPS. Por eso el frontend no tiene ninguna contraseña.

En Windows (PowerShell), con el zip `ITIID-Connect-Final.zip` en Descargas, se copia **encima** del repo que ya tienes. Ojo: esto **crea** la carpeta `itiid-connect-web` junto a `itiid-connect` en tu Escritorio:

```powershell
$zip = "$HOME\Downloads\ITIID-Connect-Final.zip"
$tmp = "$env:TEMP\itiid-final"
Expand-Archive $zip -DestinationPath $tmp -Force
$base = "$HOME\OneDrive\Desktop"
robocopy "$tmp\itiid-connect" "$base\itiid-connect" /E /XD node_modules .git /XF .env
robocopy "$tmp\itiid-connect-web" "$base\itiid-connect-web" /E /XD node_modules .git /XF .env
cd "$base\itiid-connect"
git status
```

`git status` debe mostrar como nuevos `sql/10_identificacion_calendario.sql`, `api/src/rutas/estudiantes.js` y `docs/diagrama_er.dot`, y como modificados el README, este archivo, la API, las pruebas, `app/` y `docs/diagrama_er.png`. **No debe aparecer ningún `.env`.**

## Paso 2. Actualizar la base en Supabase (SQL Editor)

Proyecto `itiid-connect` > **SQL Editor** > **New query**. Cada archivo se pega completo y se le da **Run**.

Por las capturas de Heber, en Supabase sigue la primera versión (01 a 05, con "Laura Gómez"). Entonces **solo** se corren, en este orden: `06_migracion_de_horarios.sql`, `07_api.sql`, `08_integridad_auditoria.sql` y `10_identificacion_calendario.sql`. No vuelvan a correr 01: borraría todo. (El 09 no se corre porque usamos MongoDB Atlas para la bitácora.)

### 2.1 Migración a horarios reales

Pega todo `sql/06_migracion_de_horarios.sql` y dale **Run**. Va dentro de `BEGIN ... COMMIT`: si algo falla no se aplica nada y te dice en qué línea.

Debe salir una fila así:

| docentes | materias | grupos | asignaciones | bloques_horario | citas |
|---|---|---|---|---|---|
| 9 | 14 | 14 | 36 | 97 | 6 |

Captura esa pantalla: es la evidencia de la migración.

### 2.2 Objetos para la API

Pega todo `sql/07_api.sql` y dale **Run**. Crea la tabla `bitacora_api`, la función `agenda_docente`, la vista `vw_resumen_citas`, el rol `rol_api` y el usuario `api_itiid`. Si lo corres dos veces no pasa nada.

### 2.2b Candados extra y historial

Pega todo `sql/08_integridad_auditoria.sql` y dale **Run**. Hace dos cosas:

- Agrega dos restricciones `EXCLUDE` a la tabla `citas`: la base ya no acepta dos citas activas del mismo docente (ni del mismo estudiante) que se encimen, aunque alguien haga un `INSERT` a mano sin pasar por la función.
- Crea la tabla `historial_citas` y un **trigger** que anota solito cada vez que una cita se crea, cambia de estado o se borra (antes y después).

Al final debe mostrar dos filas: `citas_docente_sin_traslape` y `citas_estudiante_sin_traslape`.

Para comprobarlo tú mismo (debe dar error "conflicting key value violates exclusion constraint"):

```sql
SET search_path TO itiid;
-- La cita 1 es de la docente 1 el 2026-12-01 de 10:00 a 10:30
INSERT INTO citas (id_estudiante, id_docente, fecha, hora_inicio, hora_fin, motivo)
VALUES (3, 1, '2026-12-01', '10:15', '10:45', 'prueba de traslape');
```

### 2.2c El objetivo: matrícula, tutora, tipo de cita y plazo de SIAUP

Pega todo `sql/10_identificacion_calendario.sql` y dale **Run**. Agrega:

- `grupos.id_tutor` y a la tutora de 7C con la clave `TUT7C` (su nombre real va en el archivo privado, paso 2.6).
- `citas.tipo`: `asesoria`, `tutoria` o `revision_calificacion`.
- La tabla `fechas_academicas` con el calendario del cuatrimestre; la captura de calificaciones en SIAUP es el **15 de diciembre de 2026**. Si el calendario oficial dice otra fecha: `UPDATE itiid.fechas_academicas SET fecha = '2026-12-XX' WHERE tipo = 'captura_calificaciones';`
- Las funciones `perfil_estudiante`, `docentes_de_estudiante` y `horas_libres`, y la nueva `registrar_cita` con las reglas "solo tus docentes" y "revisión antes de la captura".

Para comprobarlo (los dos últimos deben dar error):

```sql
SET search_path TO itiid;
SELECT * FROM perfil_estudiante('243790');           -- Carlos Andrés M., 7C, tutora
SELECT * FROM docentes_de_estudiante('243790');      -- 7 docentes + la tutora
SELECT registrar_cita('243790', 1, '2026-12-14', '17:00', '17:30', '¿Por qué tengo 8 en la U3?', 'revision_calificacion');
SELECT registrar_cita('243790', 1, '2026-12-16', '17:00', '17:30', 'Revisión tardía', 'revision_calificacion');  -- Fuera de plazo
SELECT registrar_cita('243790', 2, '2026-12-14', '18:00', '18:30', 'Dudas', 'asesoria');                          -- No permitido
```

Captura esa pantalla (Figura "Reglas nuevas de registrar_cita" de la documentación).

### 2.3 Contraseña del usuario de la API

El usuario `api_itiid` se crea **sin contraseña** para que ninguna quede escrita en GitHub. Pónsela tú en una consulta nueva, solo esta línea:

```sql
ALTER ROLE api_itiid PASSWORD 'escribe-aqui-una-clave-larga';
```

Dale **Run**, luego **borra el texto** y no guardes esa consulta (Supabase guarda las consultas en la lista de la izquierda). Esa contraseña solo va a vivir en el `.env` de tu compu y en las variables de Railway.

Usa solo letras, números, guiones y guiones bajos. Un `@`, `#` o `/` en la contraseña rompe la cadena de conexión.

### 2.4 El usuario del docente

`06` renombró `doc_lgomez` a `doc_mvrl` y conserva su contraseña. Las pruebas que hizo Heber se pueden repetir igual, solo cambiando el nombre del usuario:

```sql
RESET ROLE;
SET search_path TO itiid;
SET ROLE doc_mvrl;
SELECT id_cita, fecha, motivo, estado FROM citas;   -- solo sus 3 citas
RESET ROLE;
```

### 2.5 Revisar que todo sigue funcionando

Vuelve a correr `pruebas/01_consultas.sql` completo. En `02`, `03` y `04`, un bloque a la vez como antes. Deben salir los mismos errores "esperados": 9 en restricciones, 2 en transacciones y 5 en permisos. El script 10 no cambia esos números.

### 2.6 Nombres reales (opcional, lee el aviso de arriba)

Para la presentación puedes correr `nombres_docentes_privado.sql` (no está en GitHub, te lo paso aparte). Para regresar a las claves después:

```sql
UPDATE itiid.docentes SET nombre = 'Docente', apellidos = clave_docente;
```

## Paso 3. MongoDB Atlas para la bitácora

Se usa el mismo cluster gratis de la U2 (`comercio-u2`), pero con una **base nueva** (`itiid_connect`) y un **usuario nuevo** que solo puede tocar esa base. Lo de la U2 no se toca.

### 3.1 Usuario de la API

Atlas > **Database Access** > **Add New Database User**:

- Usuario: `itiid_api`. Contraseña: **Autogenerate** y guárdala (solo letras y números).
- **Database User Privileges** > **Specific Privileges** > **Add Specific Privilege**: rol `readWrite`, base `itiid_connect`. Nada de `atlasAdmin` ni de "read and write to any database".

### 3.2 Acceso de red

Atlas > **Network Access** > **Add IP Address** > **Allow access from anywhere** (`0.0.0.0/0`). Railway no da IP fija en el plan Hobby, así que no hay una IP concreta que permitir. Lo que protege la base es el usuario con permiso solo sobre `itiid_connect`, su contraseña larga y que la conexión siempre va cifrada (TLS). Esto se explica como limitación en la documentación.

### 3.3 Crear la colección con su validador

Con el `mongosh` que instalaste en la U2, entrando con **tu usuario administrador de la U2** (el que puede crear validadores):

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect
mongosh "mongodb+srv://comercio-u2.zepcsbi.mongodb.net/" --apiVersion 1 --username TU_USUARIO_ADMIN --file nosql/bitacora.mongodb.js
```

Debe imprimir `Colección bitacora creada con validador`, la lista de índices (`_id_`, `ttl_fecha`, `ruta_fecha`, `estado_fecha`) y `Esperado, el validador rechazó el documento`. Captura esa salida.

### 3.4 Cadena de conexión

Atlas > **Connect** > **Drivers** > Node.js. Copia la cadena y cambia `<db_username>` por `itiid_api` y `<db_password>` por su contraseña. Esa es tu `MONGODB_URI`.

## Paso 4. Cadena de conexión de PostgreSQL y clave del panel

En Supabase: botón verde **Connect** > pestaña **Connection string** > **Session pooler**. Copia la cadena. Se ve así:

```
postgresql://postgres.wmqxsxmiaotwzijijtip:[YOUR-PASSWORD]@aws-0-REGION.pooler.supabase.com:5432/postgres
```

Cámbiale dos cosas:

1. `postgres.wmqxsxmiaotwzijijtip` por `api_itiid.wmqxsxmiaotwzijijtip` (la API no entra como `postgres`).
2. `[YOUR-PASSWORD]` por la contraseña del paso 2.3, sin los corchetes.

Se usa el **Session pooler** porque Railway sale a internet por IPv4 y la conexión directa de Supabase gratis solo funciona por IPv6.

Genera también la clave del panel docente (`ADMIN_TOKEN`). Necesita Node; si no lo tienes, escribe tú una de 30 letras y números al azar:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Guarda las tres cosas (`DATABASE_URL`, `MONGODB_URI`, `ADMIN_TOKEN`) en un lugar seguro. No las pegues en el chat del equipo, en capturas ni en el repo.

## Paso 5. Probar en tu compu (Windows, con Docker)

Ya lo tienes funcionando del intento anterior (Docker en el puerto 5433). Como la base de Docker ya existía, el script 10 **no** se corre solo; córrelo una vez:

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect
docker start itiid_postgres
docker exec itiid_postgres psql -U postgres -d itiid -v ON_ERROR_STOP=1 -f /docker-entrypoint-initdb.d/10_identificacion_calendario.sql
```

Debe terminar con `COMMIT`. (La carpeta `sql` está conectada al contenedor, por eso el archivo ya está adentro.)

Terminal 1, la API (el `.env` ya lo tienes):

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect\api
npm install
npm run dev
```

Terminal 2, el frontend:

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect-web
$env:API_URL = "http://localhost:3000"
npm start
```

Abre `http://localhost:8080`, escribe `243790` y da **Ver mis docentes**. Debe salir "Hola, Carlos Andrés M.", el aviso de días para la captura en SIAUP y el tablero con 8 renglones (la tutora y los 7 docentes de 7C).

Terminal 3, la prueba de humo:

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect\api
npm run humo
```

Deben salir 28 líneas con `OK` y al final `Todo bien`.

## Paso 6. Subir a GitHub

### 6.1 Backend (el repo que ya existe)

Antes de cualquier commit, que Git sepa quién eres (una sola vez por computadora):

```powershell
git config --global user.name "Carlos Andrés Mazariegos Laguna"
git config --global user.email "243790@ids.upchiapas.edu.mx"
```

Confirma que el `.env` está protegido. Este comando debe imprimir `api/.env`; si no imprime nada, **no hagas commit**:

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect
git check-ignore api/.env
```

Commits separados, para que el historial se entienda:

```powershell
git add sql/10_identificacion_calendario.sql
git commit -m "Objetivo en la base: tutor del grupo, tipo de cita, calendario SIAUP e identificación con matrícula"

git add api/src pruebas/03_transacciones.sql api/pruebas app
git commit -m "API: /estudiantes, tablero de horas libres, calendario y tipo de cita; pruebas actualizadas"

git add README.md PASOS.md docs .gitignore
git commit -m "README con objetivo y cumplimiento de la rúbrica; diagrama ER actualizado"

git push
```

Si Heber ya hizo cambios en GitHub, `git push` lo rechaza: corre `git pull --rebase` y vuelve a hacer `git push`.

### 6.2 Frontend (repo nuevo), paso a paso

1. Entra a [github.com/new](https://github.com/new).
2. **Owner**: `andres-mazariegos`. **Repository name**: `itiid-connect-web`.
3. **Description**: `Frontend de ITIID Connect: horas libres de tus docentes y citas (UP Chiapas)`.
4. **Public**. No marques "Add a README", ni .gitignore, ni licencia (ya vienen en la carpeta).
5. **Create repository**. GitHub te muestra una página con comandos: no los uses, usa estos:

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect-web
git init -b main
git add .gitignore .env.example package.json railway.json server.js
git commit -m "Servidor estático sin dependencias, con CSP y configuración por entorno"

git add public/index.html public/404.html public/css public/img public/fuentes
git commit -m "Diseño propio: hoja de horario con marcatextos, tipografía Overpass, responsivo"

git add public/js README.md
git commit -m "Identificación con matrícula, tablero de horas libres, pedir cita, tus citas y panel docente"

git remote add origin https://github.com/andres-mazariegos/itiid-connect-web.git
git push -u origin main
```

La primera vez Windows abre una ventana para iniciar sesión en GitHub: entra con tu cuenta.

6. En GitHub, repo `itiid-connect-web` > **Settings** > **Collaborators** > **Add people**: Heber y Axel.

### 6.3 Que Heber y Axel tengan todo

Cada uno, en su computadora:

```powershell
cd $HOME\Desktop
git clone https://github.com/andres-mazariegos/itiid-connect.git
git clone https://github.com/andres-mazariegos/itiid-connect-web.git
```

Si ya tenían clonado el backend: `cd itiid-connect` y `git pull`. No hace falta "merge" a mano: lo de Heber (01 a 05 y sus pruebas) ya está en el mismo repositorio y lo nuevo va encima.

## Paso 7. Publicar en Railway (dos servicios en un proyecto)

### 7.1 La API

1. [railway.com](https://railway.com) (plan Hobby) > **New Project** > **Deploy from GitHub repo** > `itiid-connect`. Si no aparece, dale permiso a Railway sobre el repo en **Configure GitHub App**.
2. En el servicio: **Settings** > **Source** > **Root Directory**: `/api`.
3. **Settings** > nombre del servicio: `itiid-connect-api`.
4. **Settings** > **Networking** > **Generate Domain**. Anótalo, por ejemplo `itiid-connect-api.up.railway.app`.
5. **Settings** > **Deploy** > región: **US East (Virginia)**. El Supabase de Heber está en East US (Ohio), `us-east-2`, y entre más cerca, más rápido responde.

### 7.2 El frontend

1. En el mismo proyecto: **Create** > **GitHub Repo** > `itiid-connect-web`. Nombre del servicio: `itiid-connect-web`.
2. **Variables**: `API_URL` = `https://` + el dominio de la API (sin `/` al final) y `NODE_ENV` = `production`.
3. **Settings** > **Networking** > **Generate Domain**. Anótalo.

### 7.3 Variables de la API

Regresa al servicio de la API > **Variables**:

| Nombre | Valor |
|---|---|
| `DATABASE_URL` | la de Supabase (paso 4) |
| `MONGODB_URI` | la de Atlas (paso 3.4) |
| `ADMIN_TOKEN` | la clave del panel docente |
| `CORS_ORIGINS` | `https://` + el dominio del frontend |
| `NODE_ENV` | `production` |

`PORT` no la pongas: Railway la asigna sola. Al guardar, la API se vuelve a desplegar. Railway revisa `/api/salud`; si la base no responde, el despliegue marca error y la versión anterior sigue en línea.

Para revisar, abre `https://DOMINIO-DE-LA-API/api/salud`. Debe decir `"base":"ok"`, `"base_bitacora":"ok"` y `"destino":"mongodb"`. Luego abre el dominio del frontend.

### 7.4 Dominio propio con mazariegoscarlos.com (opcional)

No hace falta comprar otro dominio ni tocar el de Umbral. Un dominio aguanta muchos **subdominios**: `umbral.mazariegoscarlos.com` sigue igual y para este proyecto se crean dos nuevos:

| Servicio | Subdominio |
|---|---|
| Frontend | `itiid.mazariegoscarlos.com` |
| API | `itiid-api.mazariegoscarlos.com` |

1. Railway > servicio `itiid-connect-web` > **Settings** > **Networking** > **Custom Domain** > escribe `itiid.mazariegoscarlos.com`. Railway te muestra un registro **CNAME** (algo como `abc123.up.railway.app`) y a veces un **TXT** de verificación.
2. En [Porkbun](https://porkbun.com) > **Domain Management** > `mazariegoscarlos.com` > **DNS** > **Add record**:
   - Type `CNAME`, Host `itiid`, Answer: lo que te dio Railway.
   - Si Railway pidió TXT: Type `TXT`, Host el que te dio (ej. `_railway-verify.itiid`), Answer el valor.
   - No borres ni cambies el registro de `umbral`.
3. Repite con el servicio de la API y el host `itiid-api`.
4. Espera a que Railway marque los dos dominios en verde (de unos minutos a una hora). El certificado HTTPS lo pone Railway solo.
5. Actualiza las variables:
   - Frontend: `API_URL` = `https://itiid-api.mazariegoscarlos.com`
   - API: `CORS_ORIGINS` = `https://itiid.mazariegoscarlos.com,https://DOMINIO-RAILWAY-DEL-FRONTEND` (los dos separados por coma, sin espacios)

## Paso 8. Probar lo publicado

Desde tu compu (con Node instalado):

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect\api
node pruebas/humo.mjs https://DOMINIO-DE-LA-API TU_ADMIN_TOKEN     # 28 OK
node pruebas/estres.mjs https://DOMINIO-DE-LA-API 1000 50
```

En la prueba de estrés vas a ver muchos `429`: es el límite por IP funcionando (300 lecturas por minuto). La API no se cae, solo frena a quien manda de más. Para la captura, abre al mismo tiempo **Railway > Metrics** y verás el pico de CPU y memoria. Anota lo que salga (peticiones por segundo, mediana, 95 %): esos números van en la tabla de pruebas de la documentación.

Ojo en el salón: todos salen a internet con la misma IP de la escuela. Si el día de la presentación varios abren la página a la vez y ven "Demasiadas peticiones", sube `RATE_LIMIT_LECTURA` a `2000` en las variables de la API (se redespliega sola).

Prueba de falla de conexión (P-07 de la documentación): en Atlas > **Network Access**, borra un momento la regla `0.0.0.0/0`. La página sigue agendando citas y `/api/salud` dice `"base_bitacora":"sin conexión"` con los registros esperando en `en_cola`. Vuelve a poner la regla: en unos segundos se guardan y `en_cola` regresa a 0.

## Paso 9. Ver la bitácora

- En la página: **Panel docente** > escribe el `ADMIN_TOKEN` > baja a **Bitácora de peticiones**.
- En Atlas: **Browse Collections** > `itiid_connect` > `bitacora`.
- Con `mongosh` (entrando con `itiid_api`):

```javascript
use itiid_connect
db.bitacora.countDocuments()
db.bitacora.aggregate([
  { $group: { _id: { ruta: "$ruta", estado: "$estado_http" }, veces: { $sum: 1 }, ms: { $avg: "$duracion_ms" } } },
  { $sort: { veces: -1 } }, { $limit: 10 }
])
```

Los documentos se borran solos a los 30 días (índice TTL `ttl_fecha`), así que no se llena el plan gratis de 512 MB.

## Paso 10. Respaldo (los planes gratis no lo hacen por ti)

Supabase Free no incluye respaldos automáticos y en Atlas M0 la propia documentación recomienda `mongodump`. En Windows ya tienes PostgreSQL instalado (es el que ocupaba el puerto 5432), así que `pg_dump` ya está en tu computadora; `mongodump` viene en las *MongoDB Database Tools* que usaste en la U2. Ojo: esto **crea** la carpeta `respaldos-itiid` en tu Escritorio (fuera de los repos, para que no se suba a GitHub):

```powershell
$pg = (Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\pg_dump.exe" | Select-Object -Last 1).FullName
mkdir $HOME\OneDrive\Desktop\respaldos-itiid; cd $HOME\OneDrive\Desktop\respaldos-itiid
& $pg "CADENA_SESSION_POOLER_CON_USUARIO_POSTGRES" --schema=itiid -Fc -f itiid_respaldo.dump
mongodump --uri="TU_MONGODB_URI" --db=itiid_connect --archive=bitacora.gz --gzip
mongorestore --uri="TU_MONGODB_URI" --archive=bitacora.gz --gzip --nsFrom="itiid_connect.*" --nsTo="itiid_restaurada.*"
```

Si `pg_dump` dice que la versión del servidor es más nueva que la tuya, haz el respaldo desde el contenedor de Docker, que trae PostgreSQL 18: `docker exec itiid_postgres pg_dump "CADENA" --schema=itiid -Fc -f /tmp/r.dump` y luego `docker cp itiid_postgres:/tmp/r.dump .` Los archivos de respaldo **no** se suben a GitHub.

## Paso 11. Capturas que faltan en la documentación

Los números son los de las figuras del documento. Cada captura va en pantalla completa y **sin contraseñas visibles**. Después de pegarlas en el Word (Insertar > Imagen, en el lugar del recuadro punteado, y borras el recuadro) se exporta otra vez a PDF.

| Figura | Qué capturar | Dónde | Quién |
|---|---|---|---|
| 9 | La fila final del script 06 (9, 14, 14, 36, 97...) | Supabase, SQL Editor, al correr `06_migracion_de_horarios.sql` | Heber |
| 10 | Las pruebas del paso 2.2c: un folio, "Fuera de plazo" y "No permitido" | Supabase, SQL Editor, después de correr `10_identificacion_calendario.sql` | Heber |
| 11 | El error "conflicting key value violates exclusion constraint" | Supabase, SQL Editor, el `INSERT` del paso 2.2b | Heber |
| 24, 26, 28 | La tabla `citas` antes y después de crear, cambiar y borrar (que se vea la columna `tipo`) | Supabase > Table Editor > esquema `itiid` > `citas` | Heber |
| 7 | El cluster M0 activo | Atlas > Clusters | Carlos |
| 12 | La salida del script: colección creada, índices y "Esperado, el validador rechazó..." | Terminal con `mongosh ... --file nosql/bitacora.mongodb.js` (paso 3.3) | Carlos |
| 3 | Un documento de la bitácora abierto | Atlas > Browse Collections > `itiid_connect` > `bitacora` (después de usar la página) | Carlos |
| 4 | Las pestañas **Indexes** (ttl_fecha, ruta_fecha, estado_fecha) y **Validation** | Atlas > misma colección | Carlos |
| 21 | `mongodump` y `mongorestore` terminados | Terminal (paso 10) | Carlos |
| 8 | Los dos servicios en estado Active | Railway > el proyecto | Carlos |
| 20 | Las variables con los valores ocultos | Railway > itiid-connect-api > Variables | Carlos |
| 22 | `/api/salud` con `"base":"ok"`, `"base_bitacora":"ok"`, `"destino":"mongodb"` | Navegador | Carlos |
| 33 | 28 líneas OK y "Todo bien" | Terminal con `node pruebas/humo.mjs https://DOMINIO-API TU_ADMIN_TOKEN` | Carlos |
| 34 | La prueba de estrés y la gráfica de CPU al mismo tiempo | Terminal con `node pruebas/estres.mjs https://DOMINIO-API 1000 50` y Railway > Metrics | Carlos |
| 35 | `/api/salud` con `"base_bitacora":"sin conexión"` y luego otra vez en `ok` | Paso 8, quitando y regresando la regla de Network Access en Atlas | Carlos |
| 29 | El tablero con la matrícula 243790: saludo, aviso de días para SIAUP y horas libres | La página publicada (que se vea el dominio en la barra) | Axel |
| 30 | Pedir cita con "Revisión de calificación" elegida | La página publicada | Axel |
| 23, 25, 27, 31 | Cita pedida con su folio, Tus citas, Historial de cambios, Panel con bitácora | La página publicada | Axel |
| 32 | El mensaje "Conflicto: el docente ya tiene una cita en ese horario" | Dos pestañas: una con 243790 y otra con 243691, mismo docente, día y hora; se pide en una y luego en la otra | Axel |

## Evidencias para la rúbrica

| Criterio | Captura |
|---|---|
| Arquitectura (10) | El diagrama del README y los dos servicios dentro del proyecto de Railway |
| Conexión a la nube y credenciales seguras (10) | Variables de Railway con los valores ocultos, `git check-ignore api/.env`, `/api/salud` con las dos bases en `ok` |
| CRUD (15) | Pedir cita desde el tablero (crear), "Tus citas" (leer), cambiar estado en el panel (actualizar), borrar en el panel (borrar), con la tabla `citas` de Supabase antes y después |
| Consumo y visualización (10) | El tablero de horas libres de tus docentes, el aviso del plazo de SIAUP y los estados de cargando, vacío y error |
| Validación y códigos HTTP (7) | Un `409` al agendar en hora de clase, un `422` por "Fuera de plazo", un `400` con matrícula mala y la bitácora con 201, 204, 400, 401, 404 y 429 |
| Seguridad (4) | La prueba con `doc_mvrl` del paso 2.4, el `401` sin clave, el usuario `itiid_api` con permiso solo sobre `itiid_connect` y los `429` de la prueba de estrés |
| Repositorio y evidencias (4) | Los commits en los dos repos y este archivo |

## Si algo sale mal

| Mensaje | Qué pasa | Qué hacer |
|---|---|---|
| `password authentication failed for user "api_itiid"` | La contraseña no es la del paso 2.3 | Vuelve a correr el `ALTER ROLE` y actualiza la variable |
| `Tenant or user not found` | Al usuario le falta `.wmqxsxmiaotwzijijtip` o la región del host no es la de tu proyecto | Copia otra vez la cadena del Session pooler y solo cambia usuario y contraseña |
| `bad auth : authentication failed` en los logs | Usuario o contraseña de Atlas mal | Revisa `MONGODB_URI`; si la contraseña tiene símbolos, genera otra solo con letras y números |
| `"base_bitacora":"sin conexión"` | Atlas no deja entrar a Railway | Revisa que exista la regla `0.0.0.0/0` en Network Access |
| La página carga pero dice "No hay conexión con el servidor" | `API_URL` del frontend mal escrita o `CORS_ORIGINS` de la API sin el dominio del frontend | Revisa las dos variables: con `https://` y sin `/` al final |
| `En producción pon en CORS_ORIGINS...` en los logs | Falta esa variable en la API | Agrégala (paso 7.3) |
| `Falta DATABASE_URL` en los logs de Railway | La variable no existe o tiene otro nombre | Revisa **Variables**, que se llame exactamente `DATABASE_URL` |
| `En producción ADMIN_TOKEN debe tener al menos 24 caracteres` | La clave es muy corta | Genera una con el comando del paso 4 |
| `permission denied for table ...` | No se corrió `07_api.sql` o se corrió `06` después | Corre `07_api.sql` otra vez |
| La página dice "Sin conexión con la base de datos" | Supabase pausó el proyecto por inactividad | En Supabase dale **Restore project** |

## Certificado de Supabase (opcional, más seguro)

Por defecto la conexión va cifrada, pero la API no revisa que el certificado sea de Supabase. Para que sí lo revise: Supabase > **Project Settings** > **Database** > **SSL Configuration** > **Download certificate**. Abre el archivo `.crt` con un editor, copia todo (incluidas las líneas `BEGIN` y `END`) y pégalo en una variable nueva de Railway llamada `DB_CA_CERT`.
