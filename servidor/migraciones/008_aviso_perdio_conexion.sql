-- Decisión de Eric del 05/12/2026: la landing /martin vuelve a decir, con sus palabras, que avisa cuando el equipo deja
-- de reportar: "Avisa que el equipo perdió conexión. Puede suceder por falta de energía o por falta de internet." Va en
-- el pilar "Aviso en el momento" y en la respuesta a la objeción "Si se corta la luz, tampoco anda.".
-- Cada texto cambia solo si sigue siendo el que dejó la migración 006 (lo que Eric haya editado en Configuración →
-- Mensaje y preguntas se respeta, uno por uno); el resto del mensaje no se toca. Queda en la actividad como una edición
-- de la configuración (sin usuario: la hizo el deploy).
WITH cambio AS (
  UPDATE parametros
  SET valor = jsonb_set(jsonb_set(valor,
        '{pilares,0,prueba}',
        CASE WHEN valor#>>'{pilares,0,prueba}' = 'Mide minuto a minuto y avisa por WhatsApp y mail cuando sale del rango o cuando el dispositivo pierde conexión (corte de luz o de WiFi). Rango y demora configurables.'
             THEN to_jsonb('Mide minuto a minuto y, si sale del rango, te llega el aviso por WhatsApp y mail. Avisa que el equipo perdió conexión. Puede suceder por falta de energía o por falta de internet. Rango y demora configurables.'::text)
             ELSE valor#>'{pilares,0,prueba}' END),
        '{preguntas,0,respuesta}',
        CASE WHEN valor#>>'{preguntas,0,respuesta}' = 'Cierto, no funciona sin luz. Por eso, cuando deja de reportar, el aviso sale igual.'
             THEN to_jsonb('Cierto, no funciona sin luz. Pero avisa que el equipo perdió conexión, así te enterás igual.'::text)
             ELSE valor#>'{preguntas,0,respuesta}' END),
      actualizado_en = now()
  WHERE clave = 'mensaje'
    AND (valor#>>'{pilares,0,prueba}' = 'Mide minuto a minuto y avisa por WhatsApp y mail cuando sale del rango o cuando el dispositivo pierde conexión (corte de luz o de WiFi). Rango y demora configurables.'
      OR valor#>>'{preguntas,0,respuesta}' = 'Cierto, no funciona sin luz. Por eso, cuando deja de reportar, el aviso sale igual.')
  RETURNING valor
)
INSERT INTO bitacora (usuario_id, accion, entidad, entidad_id, detalle)
SELECT NULL, 'configuracion_editada', 'parametros', NULL,
       jsonb_build_object('mensaje', valor, 'origen', 'migración 008: aviso de que el equipo perdió conexión (decisión de Eric)')
FROM cambio;
