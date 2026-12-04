-- Emails de la casilla que Eric borró (por el id de Resend): la sincronización contra Resend (lib/casilla.ts) no los
-- vuelve a traer, y el webhook tampoco si Resend reintenta. Sin esto, borrar no servía: la sincronización los
-- devolvía (pasó el 04/12/2026 con 5 emails borrados entre las 20:08 y las 20:32 UTC).
CREATE TABLE casilla_borrados (
  resend_id text PRIMARY KEY,
  borrado_en timestamptz NOT NULL DEFAULT now()
);

-- Los que la primera sincronización devolvió después de borrados: se reconocen por la bitácora (email_eliminado con la
-- misma contraparte y asunto, posterior a la llegada del email). Quedan como borrados y se vuelven a borrar.
INSERT INTO casilla_borrados (resend_id)
SELECT m.resend_id FROM mensajes_casilla m
WHERE m.direccion = 'entrante' AND m.resend_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM bitacora b
  WHERE b.accion = 'email_eliminado' AND b.en > m.creado_en
    AND b.detalle->>'asunto' = m.asunto AND lower(m.de) LIKE '%' || lower(b.detalle->>'con') || '%'
)
ON CONFLICT DO NOTHING;
DELETE FROM mensajes_casilla WHERE resend_id IN (SELECT resend_id FROM casilla_borrados);
