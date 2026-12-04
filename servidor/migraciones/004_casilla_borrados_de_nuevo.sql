-- Igual que el final de la 003, otra vez: entre el primer deploy de la sincronización y el de la 003, Eric volvió a
-- borrar los 7 emails con la versión que todavía no anotaba los borrados (20:50-20:51 UTC del 04/12/2026); cuando corrió
-- la 003 la casilla estaba vacía y no había nada que reconocer, y la API, al arrancar, los volvió a traer. Ahora que
-- están, se reconocen por la bitácora, quedan como borrados y se borran. Desde la 003, borrar ya los anota.
INSERT INTO casilla_borrados (resend_id)
SELECT m.resend_id FROM mensajes_casilla m
WHERE m.direccion = 'entrante' AND m.resend_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM bitacora b
  WHERE b.accion = 'email_eliminado' AND b.en > m.creado_en
    AND b.detalle->>'asunto' = m.asunto AND lower(m.de) LIKE '%' || lower(b.detalle->>'con') || '%'
)
ON CONFLICT DO NOTHING;
DELETE FROM mensajes_casilla WHERE resend_id IN (SELECT resend_id FROM casilla_borrados);
