# Sobre los nombres de los docentes

Los horarios de `sql/02_datos.sql` son los reales del cuatrimestre Agosto-Diciembre 2026: los tomamos de los horarios publicados en el edificio. Elegimos a los nueve docentes que dan clase a 7.° de ITIID y cargamos todas sus materias, también las que dan en otros grupos, para que la validación de conflictos funcione con su agenda completa.

Este repositorio es público, así que aquí cada docente aparece solo con la clave de su horario (por ejemplo, `PTC_MVRL` → `MVRL`). No publicamos en internet el nombre completo de una persona junto con dónde va a estar cada hora de la semana.

Para la demostración en clase, los nombres reales se cargan solo en Supabase con un archivo aparte (`*_privado.sql`), que el `.gitignore` deja fuera del repositorio.

Lo que no venía en los horarios y quedó pendiente de confirmar:

- El **aula** de cada clase (la columna `aula` queda vacía).
- Los **créditos** de las materias. Solo confirmamos los de *Optativa I: Bases de Datos en la Nube* (5.63); los demás quedan en `NULL`.
- Las **fechas exactas** de inicio y fin del cuatrimestre.

## Con la página publicada en Railway

La página de la Unidad III es pública: cualquiera con el enlace ve la lista de docentes y su horario semanal. Por eso, en la base que usa Railway, lo normal es dejar a los docentes con su clave. Si para la presentación se cargan los nombres reales, después se regresan a la clave con:

```sql
UPDATE itiid.docentes SET nombre = 'Docente', apellidos = clave_docente;
```
