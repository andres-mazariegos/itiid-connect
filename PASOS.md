# Pasos para la Unidad III: migración, MongoDB, API, frontend y Railway

Esta guía va en orden. Cada paso dice dónde se hace (Supabase, Atlas, tu terminal, GitHub o Railway) y qué debe salir para saber que quedó bien.

Al final quedan tres piezas en la nube:

| Pieza | Dónde vive | Qué guarda o hace |
|---|---|---|
| PostgreSQL | Supabase (lo que montó Heber) | Docentes, horarios, citas, roles y RLS |
| MongoDB | Atlas, cluster gratis M0 (el de la U2) | Bitácora de cada petición a la API |
| API y frontend | Railway (plan Hobby), dos servicios | La API habla con las dos bases; la página solo habla con la API |

Antes de empezar, dos avisos:

- **Lo que hizo Heber en Supabase se queda.** No se vuelve a correr `01_esquema.sql` ni se borra el esquema. El script `06` solo agrega lo que falta y cambia los datos de prueba por los horarios reales. Los datos de prueba no se pierden: se copian al esquema `itiid_respaldo_v1`.
- **La página en Railway es pública.** Cualquiera con el enlace la puede abrir. Por eso el repositorio solo tiene las claves de los docentes (MVRL, HISC...). Si en Supabase corren `nombres_docentes_privado.sql`, los nombres completos y sus horarios quedan visibles en internet. Lo recomendable es no correrlo en la base que usa Railway, o correrlo solo para la presentación y luego regresar a las claves (paso 2.6).

## Paso 1. Poner los archivos nuevos (tu terminal)

El zip trae dos carpetas:

- `itiid-connect/`: el **backend** (API, scripts SQL, script de MongoDB). Va encima del repo que ya tienes.
- `itiid-connect-web/`: el **frontend**. Será un repo nuevo (paso 6).

En Kali, desde tu carpeta personal:

```bash
cd ~/itiid-connect
git pull
unzip -o ~/Descargas/ITIID-Connect-U3.zip -d /tmp/u3
cp -r /tmp/u3/itiid-connect/. ~/itiid-connect/
cp -r /tmp/u3/itiid-connect-web ~/itiid-connect-web
git status
```

En Windows (PowerShell), si los repos van en el Escritorio:

```powershell
cd $HOME\OneDrive\Desktop\itiid-connect
git pull
Expand-Archive $HOME\Downloads\ITIID-Connect-U3.zip -DestinationPath $env:TEMP\u3 -Force
Copy-Item $env:TEMP\u3\itiid-connect\* . -Recurse -Force
Copy-Item $env:TEMP\u3\itiid-connect-web ..\itiid-connect-web -Recurse
git status
```

`git status` debe mostrar como nuevos `PASOS.md`, `nosql/`, `api/` y `sql/09_bitacora_postgres_opcional.sql`, y como modificados `README.md`, `.gitignore`, `sql/06_migracion_de_horarios.sql`, `sql/07_api.sql` y `pruebas/03_transacciones.sql`. **No debe aparecer ningún `.env`.**

Qué cambió en lo que ya estaba en GitHub:

- `06_migracion_de_horarios.sql` tenía marcados como `PENDIENTE` 8 docentes, 13 materias y los 97 bloques de clase, así que solo cargaba 1 docente y 0 horarios. Ya trae todos los datos reales, dos citas de ejemplo que caían en hora de clase se movieron, y si la carga sale incompleta ahora marca error en lugar de solo un aviso.
- `07_api.sql` ahora actualiza `vw_citas` (le agrega al final `id_docente`, `hora_inicio` y `hora_fin`, que usa la API) y `vw_carga_docente` (el grupo dice la carrera, porque hay un 7A de ITIID, otro de IN y otro de IAS).
- `pruebas/03_transacciones.sql`: el bloque B probaba un choque con clase el lunes a las 10:30, que era clase en los datos de prueba pero no en el horario real. Ahora usa las 14:30 (MVRL da clase a 7C de 14:00 a 16:00).

## Paso 2. Actualizar la base en Supabase (SQL Editor)

Proyecto `itiid-connect` > **SQL Editor** > **New query**. Cada archivo se pega completo y se le da **Run**.

Por las capturas de Heber, en Supabase sigue la primera versión (01 a 05, con "Laura Gómez"). Entonces **solo** se corren, en este orden: `06_migracion_de_horarios.sql`, `07_api.sql` y `08_integridad_auditoria.sql`. No vuelvan a correr 01: borraría todo.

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

Vuelve a correr `pruebas/01_consultas.sql` completo. En `02`, `03` y `04`, un bloque a la vez como antes. Deben salir los mismos errores "esperados": 9 en restricciones, 2 en transacciones y 5 en permisos.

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

```bash
cd ~/itiid-connect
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

## Paso 5. Probar en tu compu (opcional, recomendado)

Necesitas Node.js 20 o más nuevo (`node -v`). Si no lo tienes, ojo: esto **instala Node** en Kali:

```bash
sudo apt update && sudo apt install -y nodejs npm
```

Terminal 1, la API:

```bash
cd ~/itiid-connect/api
npm install
cp .env.example .env
nano .env        # DATABASE_URL, ADMIN_TOKEN, MONGODB_URI y CORS_ORIGINS=http://localhost:8080
npm run dev
```

Terminal 2, el frontend:

```bash
cd ~/itiid-connect-web
API_URL=http://localhost:3000 npm start
```

Abre `http://localhost:8080`. El puntito verde debe decir "Conectado a PostgreSQL y a MongoDB Atlas".

Terminal 3, la prueba de humo:

```bash
cd ~/itiid-connect/api
npm run humo
```

Deben salir 18 líneas con `OK` y al final `Todo bien`. Esa prueba crea una cita, la actualiza y la borra, así que no deja basura.

## Paso 6. Subir a GitHub

### 6.1 Backend (el repo que ya existe)

Primero confirma que el `.env` está protegido. Este comando debe imprimir `api/.env`; si no imprime nada, **no hagas commit** y avísame:

```bash
cd ~/itiid-connect
git check-ignore api/.env
```

Después, en cinco commits para que el historial se entienda:

```bash
git add sql/06_migracion_de_horarios.sql sql/07_api.sql sql/09_bitacora_postgres_opcional.sql pruebas/03_transacciones.sql
git commit -m "Completa la migración con los 97 bloques reales y actualiza las vistas para la API"

git add nosql
git commit -m "Colección bitacora en MongoDB Atlas con validador e índice TTL"

git add api/package.json api/package-lock.json api/.env.example api/railway.json api/src
git commit -m "API REST con Express: CRUD de citas, validación, límites y bitácora en MongoDB"

git add api/pruebas
git commit -m "Pruebas de humo y de estrés de la API"

git add README.md PASOS.md .gitignore docs
git commit -m "Documentación de la arquitectura y guía de despliegue en Railway"

git push
```

### 6.2 Frontend (repo nuevo)

En GitHub: **New repository** > nombre `itiid-connect-web`, público, **sin** README ni .gitignore (ya vienen en la carpeta). Descripción: "Frontend de ITIID Connect: agenda de asesorías con horarios reales (UP Chiapas)".

```bash
cd ~/itiid-connect-web
git init -b main
git add .gitignore .env.example package.json railway.json server.js
git commit -m "Servidor estático con encabezados de seguridad y configuración por entorno"

git add public/index.html public/404.html public/css public/img public/fuentes
git commit -m "Página con el estilo de las carreras de la UP Chiapas, diseño responsivo"

git add public/js README.md
git commit -m "Lista de docentes, pestañas, agenda por día, mis citas y panel docente"

git remote add origin https://github.com/andres-mazariegos/itiid-connect-web.git
git push -u origin main
```

Invita a Heber y a Axel en **Settings** > **Collaborators**, igual que en el otro repo.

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

```bash
cd ~/itiid-connect/api
node pruebas/humo.mjs https://DOMINIO-DE-LA-API TU_ADMIN_TOKEN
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

Supabase Free no incluye respaldos automáticos y en Atlas M0 la propia documentación recomienda `mongodump`. Ojo: esto **instala** las herramientas cliente de PostgreSQL en Kali:

```bash
sudo apt install -y postgresql-client
mkdir -p ~/respaldos-itiid && cd ~/respaldos-itiid
pg_dump "CADENA_SESSION_POOLER_CON_USUARIO_POSTGRES" --schema=itiid -Fc -f itiid_respaldo.dump
pg_restore --list itiid_respaldo.dump | head -20
mongodump --uri="TU_MONGODB_URI" --db=itiid_connect --archive=bitacora.gz --gzip
mongorestore --uri="TU_MONGODB_URI" --archive=bitacora.gz --gzip --nsFrom="itiid_connect.*" --nsTo="itiid_restaurada.*"
```

Si `pg_dump` dice que la versión del servidor es más nueva, instala la versión que te pida (por ejemplo `postgresql-client-17`). Los archivos de respaldo **no** se suben a GitHub.

## Paso 11. Capturas que faltan en la documentación

Los números son los de las figuras del documento. Cada captura va en pantalla completa y **sin contraseñas visibles**. Después de pegarlas en el Word (Insertar > Imagen, en el lugar del recuadro punteado, y borras el recuadro) se exporta otra vez a PDF.

| Figura | Qué capturar | Dónde | Quién |
|---|---|---|---|
| 9 | La fila final del script 06 (9, 14, 14, 36, 97...) | Supabase, SQL Editor, al correr `06_migracion_de_horarios.sql` | Heber |
| 10 | El error "conflicting key value violates exclusion constraint" | Supabase, SQL Editor, el `INSERT` del paso 2.2b | Heber |
| 23, 25, 27 | La tabla `citas` antes y después de crear, cambiar y borrar | Supabase > Table Editor > esquema `itiid` > `citas` | Heber |
| 7 | El cluster M0 activo | Atlas > Clusters | Carlos |
| 11 | La salida del script: colección creada, índices y "Esperado, el validador rechazó..." | Terminal con `mongosh ... --file nosql/bitacora.mongodb.js` (paso 3.3) | Carlos |
| 3 | Un documento de la bitácora abierto | Atlas > Browse Collections > `itiid_connect` > `bitacora` (después de usar la página) | Carlos |
| 4 | Las pestañas **Indexes** (ttl_fecha, ruta_fecha, estado_fecha) y **Validation** | Atlas > misma colección | Carlos |
| 20 | `mongodump` y `mongorestore` terminados | Terminal (paso 10) | Carlos |
| 8 | Los dos servicios en estado Active | Railway > el proyecto | Carlos |
| 19 | Las variables con los valores ocultos | Railway > itiid-connect-api > Variables | Carlos |
| 21 | `/api/salud` con `"base":"ok"`, `"base_bitacora":"ok"`, `"destino":"mongodb"` | Navegador | Carlos |
| 32 | 18 líneas OK y "Todo bien" | Terminal con `node pruebas/humo.mjs https://DOMINIO-API TU_ADMIN_TOKEN` | Carlos |
| 33 | La prueba de estrés y la gráfica de CPU al mismo tiempo | Terminal con `node pruebas/estres.mjs https://DOMINIO-API 1000 50` y Railway > Metrics | Carlos |
| 34 | `/api/salud` con `"base_bitacora":"sin conexión"` y luego otra vez en `ok` | Paso 8, quitando y regresando la regla de Network Access en Atlas | Carlos |
| 22, 24, 26, 28, 29, 30 | Agendar, Mis citas, Historial, Agenda del día, Horario semanal, Panel con bitácora | La página publicada (que se vea el dominio en la barra) | Axel |
| 31 | El mensaje "Conflicto: el docente ya tiene una cita en ese horario" | Dos pestañas con la página en el mismo docente, día y hora libre: agenda en una y luego en la otra | Axel |

## Evidencias para la rúbrica

| Criterio | Captura |
|---|---|
| Arquitectura (10) | El diagrama del README y los dos servicios dentro del proyecto de Railway |
| Conexión a la nube y credenciales seguras (10) | Variables de Railway con los valores ocultos, `git check-ignore api/.env`, `/api/salud` con las dos bases en `ok` |
| CRUD (15) | Agendar desde la página (crear), "Mis citas" (leer), cambiar estado en el panel (actualizar), borrar en el panel (borrar), con la tabla `citas` de Supabase antes y después |
| Consumo y visualización (10) | La línea del día con clases y horas libres, el horario semanal y los estados de cargando, vacío y error |
| Validación y códigos HTTP (7) | Un `409` al agendar en hora de clase, un `400` con matrícula mala y la bitácora con 201, 204, 400, 401, 404 y 429 |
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
