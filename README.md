<p align="center"><img src="logo.png" width="120" alt="Logo de ITIID Connect"></p>

# ITIID Connect · Base de datos y API

**¿Cuándo tiene hora libre tu profe?** ITIID Connect cruza tu horario, el de tus docentes y el Calendario Escolar 2026-2027 de la UP Chiapas, y te marca los ratos en que **los dos** están libres. Ahí pides una asesoría, una tutoría o una revisión de calificación antes de que la calificación quede en SIAUP.

Proyecto final de **Optativa I: Bases de Datos en la Nube**, 7.° C de Ingeniería en Tecnologías de la Información e Innovación Digital, Universidad Politécnica de Chiapas.

![Vista previa: horas libres en común de un estudiante de 7C](preview.png)

| Repositorio | Qué tiene |
|---|---|
| **itiid-connect** (este) | PostgreSQL (scripts SQL), MongoDB (script de la colección), API en Node.js, pruebas |
| [itiid-connect-web](https://github.com/andres-mazariegos/itiid-connect-web) | La página (HTML, CSS y JavaScript sin frameworks) y su servidor |

## Objetivo

Un estudiante crea su cuenta con su matrícula, ve a los docentes que le dan clase este cuatrimestre y a su tutora, ve cuándo **los dos** están libres y les pide:

- **Asesoría**, con los docentes que le dan clase (dudas, práctica, proyecto, examen);
- **Revisión de calificación**, con folio y respuesta del docente, solo hasta el fin de cuatrimestre (15 de diciembre de 2026), cuando la calificación ya debe estar en SIAUP;
- **Tutoría**, con su tutora, en los bloques que ella abre.

## Qué lo hace distinto de SIAUP

| | SIAUP (Atención Integral) | ITIID Connect |
|---|---|---|
| Con quién | Solo con tu tutor | Tus docentes del cuatrimestre y tu tutora |
| Horarios | Bloques fijos que publica el tutor | Calculados: horas de atención del docente − sus clases − **tus clases** − citas − días sin labores |
| Revisión de calificación | No existe | Trámite con folio, resultado (se mantiene / se corrige) y plazo |
| Calendario escolar | Imagen aparte | En la base (rangos de fechas) y en la página |
| Asesorías en grupo | No | Asesorías compartidas con cupo |
| Para la carrera | No | Indicadores: qué materias y unidades generan más dudas |

ITIID Connect **no sustituye** a SIAUP: lo complementa. Las calificaciones oficiales siguen en SIAUP, y los temas de salud o atención psicológica se mandan a Atención Integral (son datos sensibles y aquí no se guardan).

## Arquitectura

```
Navegador ──HTTPS──> itiid-connect-web (Railway) ──/api──> API Node.js (Railway, red privada)
                         página + proxy                     │            │
                                                            │            └─> MongoDB Atlas M0: bitácora de peticiones
                                                            └─> PostgreSQL en Supabase: todo lo demás
```

La página y la API comparten dominio (el servidor de la página reenvía `/api`), así la cookie de sesión puede ser `HttpOnly` y `SameSite=Strict`.

## Qué incluye

| Parte | Archivo |
|---|---|
| Esquema v1: 10 tablas, llaves, `CHECK`, `UNIQUE` (Heber) | [`sql/01_esquema.sql`](sql/01_esquema.sql) |
| Datos v1, índices, `registrar_cita` v1, roles y RLS (Heber) | [`sql/02`](sql/02_datos.sql) a [`sql/05`](sql/05_roles.sql) |
| Migración a los horarios reales: 9 docentes, 14 materias, 97 bloques | [`sql/06_migracion_de_horarios.sql`](sql/06_migracion_de_horarios.sql) |
| Objetos para la API (`rol_api`, `api_itiid`, vistas) | [`sql/07_api.sql`](sql/07_api.sql) |
| `EXCLUDE` anti-traslape e historial por trigger | [`sql/08_integridad_auditoria.sql`](sql/08_integridad_auditoria.sql) |
| Bitácora en PostgreSQL (solo si no hay Atlas) | [`sql/09_bitacora_postgres_opcional.sql`](sql/09_bitacora_postgres_opcional.sql) |
| Tutor del grupo, tipo de cita, **Calendario Escolar 2026-2027 con `daterange`** | [`sql/10_identificacion_calendario.sql`](sql/10_identificacion_calendario.sql) |
| **Cuentas, sesiones, códigos, invitaciones, bitácora de seguridad de solo agregar, RLS por sesión** | [`sql/11_cuentas_y_seguridad.sql`](sql/11_cuentas_y_seguridad.sql) |
| **Horas de atención (`rango_horas`), motivos, asesorías compartidas, máquina de estados, `horas_en_comun`, `registrar_cita` final** | [`sql/12_agenda.sql`](sql/12_agenda.sql) |
| **Indicadores para coordinación (vista materializada)** | [`sql/13_coordinacion.sql`](sql/13_coordinacion.sql) |
| Colección `bitacora` con `$jsonSchema` e índice TTL | [`nosql/bitacora.mongodb.js`](nosql/bitacora.mongodb.js) |
| API REST con Express | [`api/src/`](api/src) |
| Pruebas SQL (consultas, restricciones, transacciones, permisos) | [`pruebas/`](pruebas) |
| Prueba de humo (49 casos) y de estrés | [`api/pruebas/`](api/pruebas) |
| Prueba de concurrencia y CRUD de consola en Python | [`app/`](app) |
| Diagrama entidad-relación | [`docs/diagrama_er.png`](docs/diagrama_er.png) |
| Guía de instalación y despliegue paso a paso | [`PASOS.md`](PASOS.md) |

## Modelo de datos

![Diagrama entidad-relación](docs/diagrama_er.png)

Doce tablas del modelo más las de seguridad. Lo más interesante:

- **`calendario_escolar`** guarda cada evento del calendario oficial como un `daterange` con una restricción `EXCLUDE USING gist (tipo WITH =, dias WITH &&)`: no se puede cargar dos veces el mismo evento encimado. `dia_bloqueado(fecha)` usa el operador `@>` ("el rango contiene la fecha").
- **`horas_atencion`** usa un tipo propio, `rango_horas` (`CREATE TYPE ... AS RANGE (subtype = time)`), y otra `EXCLUDE` para que un docente no tenga dos bloques encimados el mismo día.
- **`horas_en_comun(estudiante, docente, desde, hasta)`** genera bloques de 30 minutos con `generate_series`, quita los que chocan con clases del docente, **clases del estudiante**, citas y días sin labores, y junta los consecutivos con la técnica de islas (`hora − ROW_NUMBER()`).
- **Máquina de estados** (trigger): `pendiente → confirmada | cancelada`, `confirmada → atendida | cancelada`. Una revisión de calificación no se puede cerrar sin resultado.
- **`mv_demanda_materias`**: vista materializada con índice único para `REFRESH ... CONCURRENTLY`.

## Cómo funciona `registrar_cita` (dentro de una transacción)

```
 1. ¿Estudiante activo e inscrito en el cuatrimestre?           -> 404 / 422
 2. ¿Es tu propia matrícula? (usuario de la base o sesión web)  -> 403
 3. ¿Tipo y motivo válidos? ¿Motivo sensible? (va a SIAUP)      -> 422
 4. FOR UPDATE sobre el docente (dos personas no ganan la misma hora)
 5. ¿Es TU docente de ESA materia? ¿Tutoría con TU tutora?      -> 422 "No permitido"
 6. ¿Revisión a más tardar el fin de cuatrimestre?              -> 422 "Fuera de plazo"
 7. ¿Dentro del cuatrimestre y no en suspensión o vacaciones?   -> 422
 8. ¿El docente o tú tienen clase? ¿Alguno tiene otra cita?     -> 409 "Conflicto"
 9. ¿Dentro de las horas de atención del docente?               -> 422
10. ¿Tienes menos de 3 citas pendientes?                        -> 422
11. INSERT. Si algo falló antes: ROLLBACK, no se guarda nada.
```

Los errores llevan códigos propios (`SQLSTATE` `IC404`, `IC403`, `IC409`, `IC422`) y la API los traduce a HTTP.

## Seguridad

Los cinco controles que revisa la auditoría de Seguridad Informática, y dónde están:

| Control | Cómo se implementa | Dónde |
|---|---|---|
| 1. Validación de entradas | Cada campo se revisa en la API (tipo, formato, largo, lista de campos permitidos) y otra vez en la base (`CHECK`, funciones). Consultas siempre parametrizadas (`$1`), nunca concatenadas | [`api/src/validar.js`](api/src/validar.js), `sql/` |
| 2. Autenticación y sesiones seguras | Registro con código al correo institucional del padrón; sesión con token aleatorio en cookie `HttpOnly`, `Secure`, `SameSite=Strict` y prefijo `__Host-`; en la base solo su SHA-256; caduca por inactividad; cambiar la contraseña cierra todas las sesiones (trigger); verificación en dos pasos (TOTP) para docentes y coordinación; protección CSRF con encabezado propio y revisión de `Origin` | [`api/src/sesion.js`](api/src/sesion.js), [`api/src/rutas/auth.js`](api/src/rutas/auth.js), [`api/src/totp.js`](api/src/totp.js) |
| 3. Hash fuerte de contraseñas | **Argon2id** (19 MiB, 2 iteraciones); un `CHECK` en la tabla impide guardar algo que no sea un hash Argon2id; códigos por correo guardados como HMAC-SHA256 | [`api/src/contrasenas.js`](api/src/contrasenas.js), `sql/11` |
| 4. Límite de intentos | Por IP (lecturas, escrituras, entradas y códigos) y por cuenta: 5 contraseñas mal = pausa de 15 minutos guardada en la base. Mismo mensaje y mismo tiempo exista o no el usuario (sin enumeración) | [`api/src/seguridad.js`](api/src/seguridad.js), `rutas/auth.js` |
| 5. Cabeceras HTTP de seguridad | Helmet en la API; en la página CSP estricta (`connect-src 'self'`, sin scripts de terceros), HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` | [`api/src/seguridad.js`](api/src/seguridad.js), `server.js` del frontend |

Además: **RLS por sesión** (la API le dice a PostgreSQL qué cuenta pregunta y la base filtra las citas, así un IDOR no funciona), **bitácora de seguridad de solo agregar** (un trigger impide editar o borrar: no repudio), **mínimo privilegio** (`api_itiid` no es dueño de nada y solo tiene los permisos de columna que usa; coordinación nunca ve correos completos), secretos solo en variables de entorno, ningún `.env` en el repositorio.

## API

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/salud`, `/api/calendario`, `/api/motivos` | Todos | Estado, calendario escolar, catálogo de motivos |
| `POST /api/auth/registro/codigo` y `/confirmar` | Todos | Crear cuenta de estudiante con código al correo |
| `POST /api/auth/entrar`, `/salir`, `GET /api/auth/yo` | Todos | Sesión |
| `POST /api/auth/recuperar/codigo` y `/confirmar` | Todos | Recuperar contraseña |
| `POST /api/auth/invitacion/ver` y `/aceptar` | Invitados | Cuenta de docente o coordinación |
| `POST /api/auth/mfa/preparar` y `/activar` | Docente, coordinación | Verificación en dos pasos |
| `GET /api/mi/perfil`, `/mi/tablero`, `/mi/horas`, `/mi/citas`, `/mi/compartidas` | Estudiante | Docentes, horas en común, citas |
| `POST /api/citas`, `/citas/:id/unirse`, `/citas/:id/cancelar` | Estudiante | **Crear**, unirse, cancelar |
| `GET /api/docente/citas`, `PATCH /api/docente/citas/:id` | Docente | **Leer** y **actualizar** (confirmar, cancelar, atender, responder revisión) |
| `GET` y `PUT /api/docente/horas` | Docente | Horas de atención (**borrar** y volver a crear los bloques) |
| `GET /api/coordinacion/indicadores`, `/citas`, `/docentes`, `/eventos`, `/historial`, `/bitacora`, `/bloqueadas` | Coordinación | Indicadores y seguridad |
| `POST /api/coordinacion/invitaciones`, `/cuentas/:id/desbloquear` | Coordinación | Invitar docentes, desbloquear cuentas |

Códigos que usa: 200, 201, 204, 400, 401, 403, 404, 409, 415, 422, 429, 503.

## Cumplimiento de la rúbrica (Unidad III)

| Criterio | Dónde se ve | Evidencia |
|---|---|---|
| 1. Servicio en la nube | Supabase (PostgreSQL, Free), MongoDB Atlas (M0), Railway (API y página) | [`PASOS.md`](PASOS.md) pasos 2, 3 y 7; `GET /api/salud` |
| 2. Estructura de datos | Llaves, `CHECK`, `UNIQUE`, `EXCLUDE` con `daterange` y `rango_horas`, columnas generadas, trigger de estados, validador `$jsonSchema` | `sql/01`, `06`, `08`, `10`, `11`, `12`, `nosql/`, `docs/diagrama_er.png` |
| 3. Conexión e integración | Pool de `pg` por el Session pooler con TLS; driver de MongoDB; transacciones con `set_config` para la RLS | [`api/src/db.js`](api/src/db.js), [`api/src/destinos.js`](api/src/destinos.js) |
| 4. Manipulación y persistencia (CRUD) | Crear (`registrar_cita`), leer (`vw_citas` con RLS), actualizar (máquina de estados), borrar (horas de atención, cancelación lógica) | `api/src/rutas/`, `app/citas.py` |
| 5. Consultas y consumo | `JOIN`, `GROUP BY`, `HAVING`, `UNION ALL`, `LATERAL`, ventanas (`ROW_NUMBER`), `generate_series`, rangos, vista materializada | `pruebas/01_consultas.sql`, `sql/12`, `sql/13` |
| 6. Seguridad y acceso | Roles, RLS por usuario y por sesión, Argon2id, sesiones, MFA, CSRF, límites, cabeceras | Tabla de seguridad de arriba, `pruebas/04_permisos.sql` |
| 7. Validación y errores | Doble validación; códigos HTTP correctos; mensajes claros sin detalles internos | `api/src/validar.js`, `api/src/errores.js`, `pruebas/02` y `03`, `api/pruebas/humo.mjs` |

Resultados que se pueden repetir: `pruebas/02` da 9 errores esperados, `pruebas/03` da 2 y `pruebas/04` da 5; `npm run humo` pasa 49 de 49; la prueba de concurrencia registra una cita y rechaza la otra.

## Cómo correrlo

Todo el paso a paso (Windows, Docker, Supabase, Atlas, Railway, dominio) está en [`PASOS.md`](PASOS.md). En corto, en tu compu:

```powershell
docker compose up -d                 # PostgreSQL 18 en el puerto 5433 con sql/01 a sql/13
docker exec itiid_postgres psql -U postgres -d itiid -c "ALTER ROLE api_itiid PASSWORD 'local243790'"
cd api
copy .env.example .env               # y pon DATABASE_URL=postgresql://api_itiid:local243790@127.0.0.1:5433/itiid
npm install
npm run cuentas-demo                 # cuentas de prueba (solo en local)
npm run dev                          # API en http://localhost:3000
npm run humo                         # en otra terminal: 49 pruebas
```

## Lo que aprendimos

- Que la base de datos puede hacer cumplir el objetivo del sistema: "solo tus docentes", "antes del fin de cuatrimestre" y "nadie ve citas ajenas" viven en PostgreSQL, no solo en la página.
- Que los rangos (`daterange`, un tipo de rango propio) y `EXCLUDE` resuelven de forma elegante los problemas de horarios.
- Cuándo hace falta una transacción y por qué `FOR UPDATE` evita que dos personas "ganen" el mismo horario.
- Que lo visto en Seguridad Informática (Argon2id, sesiones, CSRF, IDOR, fuerza bruta, no repudio) se aplica igual en una base en la nube.
- Que cambiar una base en uso se hace con migraciones (`ALTER TABLE`), no borrando todo.

## Equipo

- Carlos Andrés Mazariegos Laguna (243790)
- Heber Alexander Escobar Nuricumbo (243691)
- Axel Rodrigo Cuc López (243702)

Licencia [MIT](LICENSE). Ingeniería en Tecnologías de la Información e Innovación Digital, UP Chiapas, 2026.
