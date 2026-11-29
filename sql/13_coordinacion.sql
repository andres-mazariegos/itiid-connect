-- =====================================================================
-- ITIID Connect · 13_coordinacion.sql
-- Parte 4 de la versión final: datos para la dirección de carrera.
--
-- Es lo que hace que el proyecto escale más allá de "agendar citas":
-- con las citas de todo el cuatrimestre, la coordinación ve qué materias
-- y qué unidades generan más dudas, cuántas revisiones de calificación
-- hay y cuánto tardan los docentes en responder. Nunca muestra nombres
-- de estudiantes.
--
--   mv_demanda_materias .. VISTA MATERIALIZADA: el resultado se guarda y
--                          se recalcula con refrescar_indicadores(). Así
--                          el panel no recalcula todo en cada visita.
--   vw_tiempo_respuesta .. horas entre que se pide una cita y se confirma,
--                          calculadas con el historial (trigger de 08).
--   vw_demanda_semanal ... citas por semana del cuatrimestre: se ve cómo
--                          sube la demanda antes del fin de cuatrimestre.
-- =====================================================================
BEGIN;
SET LOCAL search_path TO itiid, extensions, public;

DROP MATERIALIZED VIEW IF EXISTS mv_demanda_materias;
CREATE MATERIALIZED VIEW mv_demanda_materias AS
SELECT pe.id_periodo,
       pe.nombre                                   AS periodo,
       COALESCE(ma.id_materia, 0)                  AS id_materia,
       CASE WHEN c.tipo = 'tutoria' THEN 'Tutoría' ELSE COALESCE(ma.nombre, 'Sin materia') END AS materia,
       c.tipo,
       COALESCE(c.unidad, 0)::SMALLINT             AS unidad,
       COUNT(*)::INT                               AS total,
       COUNT(*) FILTER (WHERE c.estado = 'pendiente')::INT  AS pendientes,
       COUNT(*) FILTER (WHERE c.estado = 'atendida')::INT   AS atendidas,
       COUNT(*) FILTER (WHERE c.estado = 'cancelada')::INT  AS canceladas,
       COUNT(*) FILTER (WHERE c.resolucion = 'se_corrige')::INT AS calificaciones_corregidas,
       SUM(1 + (SELECT COUNT(*) FROM cita_participantes cp WHERE cp.id_cita = c.id_cita))::INT AS estudiantes_atendidos
FROM citas c
JOIN periodos pe ON c.fecha BETWEEN pe.fecha_inicio AND pe.fecha_fin
LEFT JOIN materias ma ON ma.id_materia = c.id_materia
GROUP BY pe.id_periodo, pe.nombre, COALESCE(ma.id_materia, 0), 4, c.tipo, COALESCE(c.unidad, 0);

-- El índice único permite REFRESH ... CONCURRENTLY (sin bloquear lecturas)
CREATE UNIQUE INDEX uq_mv_demanda ON mv_demanda_materias (id_periodo, id_materia, tipo, unidad);

CREATE OR REPLACE FUNCTION refrescar_indicadores()
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = itiid, pg_temp
AS $$
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_demanda_materias;
$$;

-- Tiempo de respuesta por materia (horas desde que se pidió hasta que el
-- docente la confirmó). Sale del historial, no de la cita: así no se
-- puede "maquillar".
CREATE OR REPLACE VIEW vw_tiempo_respuesta AS
SELECT CASE WHEN c.tipo = 'tutoria' THEN 'Tutoría' ELSE COALESCE(ma.nombre, 'Sin materia') END AS materia,
       COUNT(*)::INT AS citas_confirmadas,
       ROUND(AVG(EXTRACT(EPOCH FROM (hc.fecha - hi.fecha)) / 3600)::NUMERIC, 1) AS horas_promedio
FROM historial_citas hi
JOIN historial_citas hc ON hc.id_cita = hi.id_cita
     AND hc.operacion = 'UPDATE' AND hc.estado_antes = 'pendiente' AND hc.estado_despues = 'confirmada'
JOIN citas c ON c.id_cita = hi.id_cita
LEFT JOIN materias ma ON ma.id_materia = c.id_materia
WHERE hi.operacion = 'INSERT'
GROUP BY 1;

-- Citas por semana del cuatrimestre activo
CREATE OR REPLACE VIEW vw_demanda_semanal AS
SELECT date_trunc('week', c.fecha)::DATE AS semana,
       COUNT(*) FILTER (WHERE c.tipo = 'asesoria')::INT              AS asesorias,
       COUNT(*) FILTER (WHERE c.tipo = 'tutoria')::INT               AS tutorias,
       COUNT(*) FILTER (WHERE c.tipo = 'revision_calificacion')::INT AS revisiones
FROM citas c
JOIN periodos p ON p.estado = 'activo' AND c.fecha BETWEEN p.fecha_inicio AND p.fecha_fin
WHERE c.estado <> 'cancelada'
GROUP BY 1
ORDER BY 1;

REVOKE EXECUTE ON FUNCTION refrescar_indicadores() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION refrescar_indicadores() TO rol_api, rol_admin;
GRANT SELECT ON mv_demanda_materias, vw_tiempo_respuesta, vw_demanda_semanal TO rol_api, rol_admin, rol_consulta;

COMMIT;

-- SELECT itiid.refrescar_indicadores();
-- SELECT materia, tipo, unidad, total FROM itiid.mv_demanda_materias ORDER BY total DESC LIMIT 10;
