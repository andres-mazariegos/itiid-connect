# ITIID Connect

## Objetivo

**Un estudiante de ITIID escribe su matrícula, ve a los docentes que le dan clase este cuatrimestre y a su tutora, ve cuándo tienen hora libre y les pide una asesoría, una tutoría o una revisión de calificación antes de que la calificación se capture en SIAUP.**

- **Sin cuentas ni contraseñas.** SIAUP ya es el portal oficial; aquí la matrícula basta. La base solo regresa nombre con inicial del apellido, grupo y tutora.
- **Solo tus docentes.** La base sabe tu grupo (`inscripciones`) y quién le da clase (`asignaciones`); la tutora viene de `grupos.id_tutor`.
- **Horas libres reales.** Se calculan en SQL con los horarios reales del cuatrimestre Agosto-Diciembre 2026 y las citas activas.
- **Plazo de SIAUP.** La revisión de calificación solo se acepta hasta la fecha de captura guardada en `fechas_academicas` (15 de diciembre de 2026).

Todo eso lo hace cumplir **PostgreSQL** (Supabase) dentro de la función `registrar_cita`, en una transacción. Si algo no se cumple (no es tu docente, fuera de plazo, choque con clase u otra cita), rechaza la cita y deshace todo con `ROLLBACK`.

En la Unidad III le pusimos encima una **API en Node.js con Express** (este repositorio) y una **página web** ([itiid-connect-web](https://github.com/andres-mazariegos/itiid-connect-web)), cada una como un servicio en Railway. La página nunca habla directo con las bases: todo pasa por la API, y las credenciales solo viven en variables de entorno del servidor.

```
Navegador  ->  Frontend (Railway)  ->  API Express (Railway)  ->  PostgreSQL en Supabase   citas, horarios, roles, RLS
                HTML/CSS/JS                validación, límites,  ->  MongoDB Atlas           bitácora de peticiones (NoSQL)
                sin credenciales           CORS, códigos HTTP
```

**¿Por qué dos bases?** Las citas necesitan transacciones y llaves foráneas: dos alumnos no pueden ganar la misma hora y una cita no puede apuntar a un docente que no existe. Eso lo hace muy bien una base relacional. La bitácora es otra cosa: miles de registros que solo se escriben y se leen en conjunto, que pueden cambiar de forma y que conviene borrar solos después de 30 días. Para eso usamos una base de documentos (MongoDB Atlas) con un validador `$jsonSchema` y un índice TTL.

> Proyecto escolar de la materia *Optativa I: Bases de Datos en la Nube*, 7.º cuatrimestre, Universidad Politécnica de Chiapas. Los horarios de clase son los reales del cuatrimestre Agosto-Diciembre 2026; los docentes aparecen solo con la clave de su horario ([por qué](docs/nombres_docentes.md)) y los estudiantes son ficticios, excepto nosotros tres.

## Qué incluye

| Tema | Dónde está |
|---|---|
| 10 tablas con PK, FK, `NOT NULL`, `UNIQUE` y `CHECK` | [`sql/01_esquema.sql`](sql/01_esquema.sql) |
| Datos de prueba de la primera versión | [`sql/02_datos.sql`](sql/02_datos.sql) |
| Índices | [`sql/03_indices.sql`](sql/03_indices.sql) |
| Función `registrar_cita` (transacción + validación de conflictos) y vistas | [`sql/04_registrar_cita.sql`](sql/04_registrar_cita.sql) |
| Roles, permisos y seguridad por fila (RLS) | [`sql/05_roles.sql`](sql/05_roles.sql) |
| Migración a los horarios reales: 9 docentes, 14 materias, 14 grupos y 97 bloques de clase, sin borrar el esquema | [`sql/06_migracion_de_horarios.sql`](sql/06_migracion_de_horarios.sql) |
| Agenda por día, vistas para la API y usuario de mínimo privilegio | [`sql/07_api.sql`](sql/07_api.sql) |
| Restricción `EXCLUDE` anti-traslape e historial de cambios con trigger | [`sql/08_integridad_auditoria.sql`](sql/08_integridad_auditoria.sql) |
| Bitácora en PostgreSQL, solo si no se usa MongoDB Atlas (opcional) | [`sql/09_bitacora_postgres_opcional.sql`](sql/09_bitacora_postgres_opcional.sql) |
| **El objetivo en la base:** tutor del grupo, tipo de cita, calendario con la captura en SIAUP, identificación con matrícula, docentes del estudiante, horas libres y `registrar_cita` con las reglas nuevas | [`sql/10_identificacion_calendario.sql`](sql/10_identificacion_calendario.sql) |
| API REST con Express: identificación, tablero, CRUD de citas, validación, códigos HTTP, límites y bitácora | [`api/src/`](api/src) |
| Colección `bitacora` en MongoDB Atlas: validador, índice TTL y consultas | [`nosql/bitacora.mongodb.js`](nosql/bitacora.mongodb.js) |
| Prueba de humo (28 casos: identificación, CRUD y reglas) y prueba de estrés | [`api/pruebas/`](api/pruebas) |
| Consultas con `JOIN`, `GROUP BY`, `HAVING`, `UNION`, `EXPLAIN` y una revisión de cruces de horario | [`pruebas/01_consultas.sql`](pruebas/01_consultas.sql) |
| Pruebas de restricciones (datos que deben fallar) | [`pruebas/02_restricciones.sql`](pruebas/02_restricciones.sql) |
| Transacciones: `COMMIT`, `ROLLBACK` y conflictos | [`pruebas/03_transacciones.sql`](pruebas/03_transacciones.sql) |
| Pruebas de permisos por rol | [`pruebas/04_permisos.sql`](pruebas/04_permisos.sql) |
| CRUD de citas en Python | [`app/citas.py`](app/citas.py) |
| Dos estudiantes reservando el mismo horario al mismo tiempo | [`app/prueba_concurrencia.py`](app/prueba_concurrencia.py) |

## Modelo de datos

![Diagrama entidad-relación](docs/diagrama_er.png)

- **Entidades base** (azul marino): `docentes`, `estudiantes`, `materias`, `periodos`.
- `grupos.id_tutor` apunta a `docentes`: el tutor del grupo. `fechas_academicas` guarda el calendario de cada periodo (inicio, fin, días inhábiles y captura de calificaciones en SIAUP).
- `grupos` guarda también la carrera, porque algunos docentes dan clase a grupos de otras carreras (IN, IAS, IMA) y esas horas también cuentan para saber si están libres.
- **Entidades con llaves foráneas** (azul): `grupos`, `fechas_academicas`, `inscripciones`, `asignaciones`, `horarios`, `citas`, `reportes`. `citas.tipo` es `asesoria`, `tutoria` o `revision_calificacion`.
- `inscripciones` resuelve la relación N:M entre estudiantes y grupos (por periodo).
- `asignaciones` une a un docente con una materia, un grupo y un periodo; `horarios` dice cuándo y dónde es esa clase.

Algunas reglas que pusimos con `CHECK` y `UNIQUE`:

- La matrícula son 6 dígitos y no se repite. El correo tampoco se repite.
- Una cita termina después de empezar y dura máximo una hora.
- Un estudiante solo puede estar en un grupo por periodo.
- Una materia no se asigna dos veces al mismo grupo en el mismo periodo.
- Un reporte siempre es sobre un estudiante o sobre un grupo.

## Cómo funciona `registrar_cita`

```
BEGIN
  1. ¿El estudiante existe, está activo e inscrito en el cuatrimestre?
  2. ¿El tipo es asesoria, tutoria o revision_calificacion?
  3. ¿El docente existe y está activo?  ->  se bloquea su fila (FOR UPDATE)
  4. ¿Es SU docente? (le da clase a su grupo; para tutoría, es su tutor)   -> "No permitido"
  5. ¿La fecha es válida? (a partir de mañana, no domingo, dentro del
     cuatrimestre, no día inhábil)                                         -> "Fuera de plazo"
  6. Si es revisión de calificación: ¿es a más tardar el día de captura
     en SIAUP?                                                             -> "Fuera de plazo"
  7. ¿El docente tiene clase a esa hora?                                   -> "Conflicto"
  8. ¿El docente ya tiene otra cita a esa hora?                            -> "Conflicto"
  9. ¿El estudiante ya tiene otra cita a esa hora?                         -> "Conflicto"
 10. Se inserta la cita con su tipo
COMMIT     (si algo falla: ERROR y ROLLBACK, no se guarda nada)
```

**Tres candados contra los cruces.** La API revisa el formato, `registrar_cita` revisa clases y citas con el docente bloqueado, y la tabla tiene dos restricciones `EXCLUDE` (con `btree_gist`) que rechazan cualquier par de citas activas que se encimen, aunque alguien inserte a mano. Cada cambio queda en `historial_citas` gracias a un trigger.

**Caso de complejidad:** si dos estudiantes piden el mismo horario al mismo tiempo, el `FOR UPDATE` hace que el segundo espere a que el primero termine. Cuando el segundo vuelve a revisar, el horario ya está ocupado y su cita se rechaza. Así se cumple ACID: o se guarda todo o nada (atomicidad), nunca quedan dos citas cruzadas (consistencia), una operación no pisa a la otra (aislamiento) y lo confirmado se queda guardado (durabilidad).

```text
$ python app/prueba_concurrencia.py
[243702] REGISTRADA cita 14  (2.0 s)
[243691] RECHAZADA: Conflicto: el docente ya tiene una cita en ese horario  (2.0 s)
```

## Roles y permisos

| Rol | Usuario de ejemplo | Qué puede hacer |
|---|---|---|
| `rol_admin` | `admin_itiid` | Todo sobre los datos del esquema |
| `rol_docente` | `doc_mvrl` | Consultar; ver y atender **solo sus** citas (cambiar estado y observaciones); levantar reportes |
| `rol_estudiante` | `est_243790` | Ver docentes, materias y horarios; ver **solo sus** citas; agendar únicamente con `registrar_cita` y a su nombre |
| `rol_consulta` | `consulta_itiid` | Solo lectura |

"Solo sus citas" se logra con **Row Level Security** en la tabla `citas`. Además, todo vive en el esquema `itiid` y no en `public`, porque en Supabase lo que está en `public` queda expuesto por su API web.

## API (Unidad III)

| Método y ruta | Qué hace | Quién | Respuestas |
|---|---|---|---|
| `GET /api/salud` | Revisa que la API y la base respondan | Todos | 200, 503 |
| `GET /api/estudiantes/:matricula` | **Identificarse:** nombre con inicial, grupo, sus docentes y su tutora | Todos | 200, 400, 404, 429 |
| `GET /api/estudiantes/:matricula/tablero?dias=` | Horas libres de sus docentes en los próximos días (`horas_libres`) | Todos | 200, 400, 404 |
| `GET /api/calendario` | Fechas del cuatrimestre: captura en SIAUP, días inhábiles | Todos | 200 |
| `GET /api/docentes` | Lista de docentes | Todos | 200 |
| `GET /api/docentes/:id/horario` | Clases de la semana | Todos | 200, 400, 404 |
| `GET /api/docentes/:id/agenda?fecha=` | Horas ocupadas y libres de un día | Todos | 200, 400, 404 |
| `POST /api/citas` | **Crear** cita con `tipo` (llama a `registrar_cita`) | Todos | 201, 400, 404, 409, 415, 422, 429 |
| `GET /api/citas?matricula=` | **Leer** las citas de un estudiante | Todos | 200, 400, 401 |
| `GET /api/citas` y `/api/citas/:id` | **Leer** todas, con filtros y páginas | Docente | 200, 401, 404 |
| `PATCH /api/citas/:id` | **Actualizar** estado u observaciones | Docente | 200, 400, 401, 404 |
| `DELETE /api/citas/:id` | **Borrar** una cita | Docente | 204, 401, 404 |
| `GET /api/resumen` | Citas por estado y por tipo | Todos | 200 |
| `GET /api/historial` | Cambios de las citas (los escribe un trigger) | Docente | 200, 400, 401 |
| `GET /api/bitacora` | Últimas peticiones y números de la última hora (MongoDB) | Docente | 200, 401 |

"Docente" quiere decir que la petición lleva `Authorization: Bearer <ADMIN_TOKEN>`.

Lo que hace que aguante y sea segura:

- **Usuario propio para la API** (`api_itiid`): solo puede leer catálogos, crear citas con la función, cambiar estado/observaciones y borrar citas. No puede tocar docentes, reportes ni la bitácora ya guardada.
- **Pool de conexiones** a PostgreSQL (8 por defecto) y un pool aparte para la bitácora, para que registrar peticiones nunca le quite conexiones a quien agenda.
- **CORS cerrado**: solo el dominio del frontend (`CORS_ORIGINS`) puede leer la API desde un navegador.
- **Identificación con lo mínimo**: la matrícula no es un secreto, así que la base solo regresa nombre con inicial, grupo y tutora; misma respuesta 404 si no existe o está de baja; máximo 40 identificaciones por minuto por IP; la bitácora guarda `/api/estudiantes/:matricula`, sin el número.
- **Límites por IP**: 300 lecturas y 30 escrituras por minuto; 10 intentos fallidos de clave cada 15 minutos. Pasado el límite responde `429`.
- **Rechazo controlado**: si hay más de 100 peticiones esperando conexión, responde `503` al instante en lugar de quedarse colgada.
- **Caché** de 60 s para docentes y horarios (casi no cambian).
- **Tiempos máximos**: 8 s por consulta (también configurado en el rol de la base) y 10 kB por cuerpo de petición.
- **Validación doble**: la API revisa formatos y la base revisa reglas con `CHECK` y con `registrar_cita`.
- **Consultas con parámetros** (`$1, $2...`): sin inyección SQL.
- **Encabezados de seguridad** con Helmet y una política CSP que solo deja cargar archivos del propio servidor. La página usa `textContent`, nunca `innerHTML`, con datos del servidor.
- **Errores sin detalles internos**: el cliente recibe un mensaje claro y un `id_peticion` para buscarlo en la bitácora.
- **Bitácora**: cada petición (método, ruta sin parámetros, código, milisegundos, IP) se guarda como documento en MongoDB Atlas, por lotes cada 2 segundos. Si Atlas no responde, la API sigue atendiendo y reintenta. Sin `MONGODB_URI`, la bitácora se guarda en la tabla `itiid.bitacora_api` de PostgreSQL.

Resultados de la prueba de estrés en local, con PostgreSQL 16 en la misma máquina (5000 peticiones, 200 al mismo tiempo, sin límite por IP): 1463 peticiones por segundo, todas con 200, el 95 % en menos de 305 ms y las 5000 guardadas en la bitácora. En la nube los tiempos serán mayores por la red; esos se miden con el paso 7 de `PASOS.md`. Con el límite activo, la misma IP recibe `429` después de 300 peticiones y la API sigue respondiendo. Seis estudiantes pidiendo el mismo horario al mismo tiempo: una cita `201` y cinco `409`.

## Cumplimiento de la rúbrica (Unidad III)

| Criterio | Dónde se ve en este repositorio | Evidencia |
|---|---|---|
| 1. Servicio en la nube | Supabase (PostgreSQL, plan Free) y MongoDB Atlas (M0); API y página en Railway | [`PASOS.md`](PASOS.md) pasos 2, 3 y 7; `GET /api/salud` con las dos bases en `ok` |
| 2. Estructura de datos | 12 tablas con PK, FK, `CHECK`, `UNIQUE`, `EXCLUDE`; tutor, tipo de cita y calendario; validador `$jsonSchema` en Atlas | [`sql/01`](sql/01_esquema.sql), [`sql/06`](sql/06_migracion_de_horarios.sql), [`sql/08`](sql/08_integridad_auditoria.sql), [`sql/10`](sql/10_identificacion_calendario.sql), [`nosql/`](nosql/bitacora.mongodb.js), [`docs/diagrama_er.png`](docs/diagrama_er.png) |
| 3. Conexión e integración | Pool de `pg` por el Session pooler con TLS; driver oficial de MongoDB; usuario `api_itiid` | [`api/src/db.js`](api/src/db.js), [`api/src/destinos.js`](api/src/destinos.js), [`.env.example`](.env.example) |
| 4. Manipulación y persistencia (CRUD) | Crear con `registrar_cita`, leer con `vw_citas`, actualizar estado, borrar; historial por trigger | [`api/src/rutas/citas.js`](api/src/rutas/citas.js), [`app/citas.py`](app/citas.py), `GET /api/historial` |
| 5. Consultas y consumo | `JOIN`, `GROUP BY`, `HAVING`, `UNION ALL`, `EXPLAIN`; `horas_libres` con `generate_series`, islas con `ROW_NUMBER` y `LATERAL`; filtros por tipo, estado, docente y fechas | [`pruebas/01_consultas.sql`](pruebas/01_consultas.sql), [`sql/10`](sql/10_identificacion_calendario.sql), [`api/src/rutas/estudiantes.js`](api/src/rutas/estudiantes.js) |
| 6. Seguridad y acceso | Roles, RLS, mínimo privilegio, `SECURITY DEFINER`, credenciales solo en variables, CORS, límites, Helmet | [`sql/05_roles.sql`](sql/05_roles.sql), [`sql/07_api.sql`](sql/07_api.sql), [`pruebas/04_permisos.sql`](pruebas/04_permisos.sql), [`api/src/seguridad.js`](api/src/seguridad.js) |
| 7. Validación y errores | Validación doble (API y base); 400, 401, 404, 409, 422, 429, 503 con mensajes claros | [`api/src/validar.js`](api/src/validar.js), [`api/src/errores.js`](api/src/errores.js), [`pruebas/02_restricciones.sql`](pruebas/02_restricciones.sql), [`pruebas/03_transacciones.sql`](pruebas/03_transacciones.sql), [`api/pruebas/humo.mjs`](api/pruebas/humo.mjs) |
| Defensa individual | Guía de estudio con consultas, demostración en vivo, diagnóstico de fallas y aportaciones | Entregada aparte en PDF (no se sube al repositorio) |
| Evidencias | 34 figuras numeradas en la documentación; capturas pendientes en `PASOS.md` paso 11 | Documentación en PDF (plantilla de la materia) |

Resultados que se pueden repetir en local: `pruebas/02` da 9 errores esperados, `pruebas/03` da 2 y `pruebas/04` da 5; `node api/pruebas/humo.mjs` pasa 28 de 28.

## Cómo correrlo

### Opción A: en la nube con Supabase (plan Free)

1. Entra a [supabase.com](https://supabase.com), crea un proyecto **Free** y guarda la contraseña de la base de datos.
2. Abre **SQL Editor > New query** y ejecuta, en orden, `sql/01` → `sql/08` y después `sql/10` (el 09 solo si no vas a usar MongoDB Atlas). Antes de ejecutar `05_roles.sql`, cambia `CAMBIAR_ESTA_CLAVE` por una contraseña tuya. Los scripts cuentan la historia del proyecto: 01 a 05 son la primera versión con datos de prueba y 06 la migra a los horarios reales sin borrar nada. Si tienes el archivo `*_privado.sql` con los nombres reales, ejecútalo al final.
3. Ejecuta los archivos de `pruebas/`. En `02`, `03` y `04` selecciona **un bloque a la vez** y dale *Run*; los errores que dicen "Esperado" son la prueba.
4. Para conectarte desde tu computadora, usa **Connect > Session pooler**. Copia la cadena en un archivo `.env` (mira `.env.example`).
   - Para entrar con un usuario de la tabla anterior, el nombre va con la referencia del proyecto: `est_243790.TU_REFERENCIA`.

> Supabase pausa los proyectos Free que no se usan en una semana; se reactivan desde el panel.

Si ya tenías la primera versión cargada (la de los datos de prueba), no vuelvas a correr `01`: corre `06_migracion_de_horarios.sql`, después `07_api.sql`, `08_integridad_auditoria.sql` y `10_identificacion_calendario.sql`. Los pasos completos, con Railway, están en [`PASOS.md`](PASOS.md).

### API en tu computadora

```bash
cd api
npm install
copy .env.example .env      # DATABASE_URL (usuario api_itiid), ADMIN_TOKEN, MONGODB_URI, CORS_ORIGINS
npm run dev                 # http://localhost:3000/api/salud
npm run humo                # en otra terminal: 28 pruebas (identificación, CRUD y reglas)
npm run estres              # 1000 peticiones, 50 al mismo tiempo
```

La página se corre desde su propio repositorio (`itiid-connect-web`) con `API_URL=http://localhost:3000`.

### Opción B: local con Docker

```bash
docker compose up -d                                  # crea la base en el puerto 5433 y ejecuta sql/01..10
docker exec -it itiid_postgres psql -U postgres -d itiid
docker exec -it itiid_postgres psql -U postgres -d itiid -c "ALTER ROLE api_itiid PASSWORD 'clave_local';"
```

En `api/.env` la cadena local queda así: `DATABASE_URL=postgresql://api_itiid:clave_local@127.0.0.1:5433/itiid`. Usamos el puerto **5433** porque en Windows es común tener otro PostgreSQL ocupando el 5432.

### CRUD en Python

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows  (en Linux/Mac: source .venv/bin/activate)
pip install -r requirements.txt
copy .env.example .env          # y pon tu DATABASE_URL
python app/citas.py
```

```text
ITIID Connect · conectado como postgres

  1. Ver citas
  2. Ver horarios de docentes
  3. Agendar cita
  4. Cambiar estado de una cita
  5. Eliminar cita
  0. Salir
```

Si entras con el usuario de un estudiante, el mismo programa solo te deja ver tus citas y agendar a tu nombre. Los permisos los decide la base de datos, no el programa.

## Lo que aprendimos

- Que una base de datos puede proteger sus propias reglas: un dato mal capturado se rechaza aunque venga de cualquier programa.
- Cuándo hace falta una transacción y por qué `FOR UPDATE` evita que dos personas "ganen" el mismo horario.
- Que los huecos en los `id` (por ejemplo, que después de la cita 6 siga la 10) son normales: un intento fallido también gasta un número de la secuencia.
- Que en la nube la seguridad se piensa desde el principio: esquema propio, roles mínimos y contraseñas fuera del repositorio.
- Que una API no solo "conecta": es el lugar donde se valida, se limita, se registra y se decide qué ve cada quien.
- Que cambiar una base que ya está en uso se hace con una migración (`ALTER TABLE`), no borrando todo y empezando de cero.
- Que el objetivo del sistema también se puede escribir como reglas de la base: "solo tus docentes" y "antes de la captura en SIAUP" son un `EXISTS` y una comparación de fechas dentro de la transacción.

## Equipo

- Carlos Andrés Mazariegos Laguna
- Heber Alexander Escobar Nuricumbo
- Axel Rodrigo Cuc López

Ingeniería en Tecnologías de la Información e Innovación Digital · UP Chiapas · 2026
