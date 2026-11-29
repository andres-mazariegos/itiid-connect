# ITIID Connect

Base de datos relacional en PostgreSQL, alojada en la nube (Supabase), para organizar la información académica de la carrera de ITIID: docentes, estudiantes, grupos, materias, periodos, horarios, citas de asesoría y reportes.

La idea principal: **un estudiante solo puede agendar una cita con un docente si el docente está libre.** La base de datos revisa el horario de clases y las citas que ya existen. Si hay un cruce, rechaza la cita y deshace todo con `ROLLBACK`.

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
| API REST con Express: CRUD de citas, validación, códigos HTTP, límites y bitácora | [`api/src/`](api/src) |
| Colección `bitacora` en MongoDB Atlas: validador, índice TTL y consultas | [`nosql/bitacora.mongodb.js`](nosql/bitacora.mongodb.js) |
| Prueba de humo (CRUD completo) y prueba de estrés | [`api/pruebas/`](api/pruebas) |
| Consultas con `JOIN`, `GROUP BY`, `HAVING`, `UNION`, `EXPLAIN` y una revisión de cruces de horario | [`pruebas/01_consultas.sql`](pruebas/01_consultas.sql) |
| Pruebas de restricciones (datos que deben fallar) | [`pruebas/02_restricciones.sql`](pruebas/02_restricciones.sql) |
| Transacciones: `COMMIT`, `ROLLBACK` y conflictos | [`pruebas/03_transacciones.sql`](pruebas/03_transacciones.sql) |
| Pruebas de permisos por rol | [`pruebas/04_permisos.sql`](pruebas/04_permisos.sql) |
| CRUD de citas en Python | [`app/citas.py`](app/citas.py) |
| Dos estudiantes reservando el mismo horario al mismo tiempo | [`app/prueba_concurrencia.py`](app/prueba_concurrencia.py) |

## Modelo de datos

![Diagrama entidad-relación](docs/diagrama_er.png)

- **Entidades base** (verde): `docentes`, `estudiantes`, `grupos`, `materias`, `periodos`.
- `grupos` guarda también la carrera, porque algunos docentes dan clase a grupos de otras carreras (IN, IAS, IMA) y esas horas también cuentan para saber si están libres.
- **Entidades con llaves foráneas** (naranja): `inscripciones`, `asignaciones`, `horarios`, `citas`, `reportes`.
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
  1. ¿El estudiante existe y está activo?
  2. ¿El docente existe y está activo?  ->  se bloquea su fila (FOR UPDATE)
  3. ¿La fecha es válida (a partir de mañana y no domingo)?
  4. ¿El docente tiene clase a esa hora?
  5. ¿El docente ya tiene otra cita a esa hora?
  6. ¿El estudiante ya tiene otra cita a esa hora?
  7. Se inserta la cita
COMMIT     (si algo falla en 1-6: ERROR y ROLLBACK, no se guarda nada)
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
| `GET /api/docentes` | Lista de docentes | Todos | 200 |
| `GET /api/docentes/:id/horario` | Clases de la semana | Todos | 200, 400, 404 |
| `GET /api/docentes/:id/agenda?fecha=` | Horas ocupadas y libres de un día | Todos | 200, 400, 404 |
| `POST /api/citas` | **Crear** cita (llama a `registrar_cita`) | Todos | 201, 400, 404, 409, 415, 429 |
| `GET /api/citas?matricula=` | **Leer** las citas de un estudiante | Todos | 200, 400, 401 |
| `GET /api/citas` y `/api/citas/:id` | **Leer** todas, con filtros y páginas | Docente | 200, 401, 404 |
| `PATCH /api/citas/:id` | **Actualizar** estado u observaciones | Docente | 200, 400, 401, 404 |
| `DELETE /api/citas/:id` | **Borrar** una cita | Docente | 204, 401, 404 |
| `GET /api/resumen` | Citas por estado | Todos | 200 |
| `GET /api/historial` | Cambios de las citas (los escribe un trigger) | Docente | 200, 400, 401 |
| `GET /api/bitacora` | Últimas peticiones y números de la última hora (MongoDB) | Docente | 200, 401 |

"Docente" quiere decir que la petición lleva `Authorization: Bearer <ADMIN_TOKEN>`.

Lo que hace que aguante y sea segura:

- **Usuario propio para la API** (`api_itiid`): solo puede leer catálogos, crear citas con la función, cambiar estado/observaciones y borrar citas. No puede tocar docentes, reportes ni la bitácora ya guardada.
- **Pool de conexiones** a PostgreSQL (8 por defecto) y un pool aparte para la bitácora, para que registrar peticiones nunca le quite conexiones a quien agenda.
- **CORS cerrado**: solo el dominio del frontend (`CORS_ORIGINS`) puede leer la API desde un navegador.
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

## Cómo correrlo

### Opción A: en la nube con Supabase (plan Free)

1. Entra a [supabase.com](https://supabase.com), crea un proyecto **Free** y guarda la contraseña de la base de datos.
2. Abre **SQL Editor > New query** y ejecuta, en orden, `sql/01` → `sql/08` (el 09 solo si no vas a usar MongoDB Atlas). Antes de ejecutar `05_roles.sql`, cambia `CAMBIAR_ESTA_CLAVE` por una contraseña tuya. Los scripts cuentan la historia del proyecto: 01 a 05 son la primera versión con datos de prueba y 06 la migra a los horarios reales sin borrar nada. Si tienes el archivo `*_privado.sql` con los nombres reales, ejecútalo al final.
3. Ejecuta los archivos de `pruebas/`. En `02`, `03` y `04` selecciona **un bloque a la vez** y dale *Run*; los errores que dicen "Esperado" son la prueba.
4. Para conectarte desde tu computadora, usa **Connect > Session pooler**. Copia la cadena en un archivo `.env` (mira `.env.example`).
   - Para entrar con un usuario de la tabla anterior, el nombre va con la referencia del proyecto: `est_243790.TU_REFERENCIA`.

> Supabase pausa los proyectos Free que no se usan en una semana; se reactivan desde el panel.

Si ya tenías la primera versión cargada (la de los datos de prueba), no vuelvas a correr `01`: corre `06_migracion_de_horarios.sql`, después `07_api.sql` y `08_integridad_auditoria.sql`. Los pasos completos, con Railway, están en [`PASOS.md`](PASOS.md).

### API en tu computadora

```bash
cd api
npm install
copy .env.example .env      # DATABASE_URL (usuario api_itiid), ADMIN_TOKEN, MONGODB_URI, CORS_ORIGINS
npm run dev                 # http://localhost:3000/api/salud
npm run humo                # en otra terminal: prueba todo el CRUD
npm run estres              # 1000 peticiones, 50 al mismo tiempo
```

La página se corre desde su propio repositorio (`itiid-connect-web`) con `API_URL=http://localhost:3000`.

### Opción B: local con Docker

```bash
docker compose up -d                                  # crea la base en el puerto 5433 y ejecuta sql/01..09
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

## Equipo

- Carlos Andrés Mazariegos Laguna
- Heber Alexander Escobar Nuricumbo
- Axel Rodrigo Cuc López

Ingeniería en Tecnologías de la Información e Innovación Digital · UP Chiapas · 2026
