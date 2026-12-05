-- Desde el 05/12/2026 (Web-redes/docs/una-landing-por-proyecto.md) Centinela no le manda nada a AltoqueAds: cada
-- registro se le avisa a Web-redes, por la misma cola (el destino "altoqueads" es ahora ese envío).
--
-- 1) Lo que quedó en la cola para AltoqueAds (enviado, pendiente o fallido) se borra: nada de eso tiene que salir con
--    el token de Web-redes (registros viejos, clics a las redes, latidos).
DELETE FROM altoqueads_cola WHERE destino = 'altoqueads';

-- 2) Los registros confirmados de antes se encolan para Web-redes (con su atribución de primer contacto), así sus
--    números arrancan completos. Mismo id y mismo cuerpo que medirRegistro (lib/medicion.ts); los de prueba, marcados.
--    Esperan en la cola hasta que el .env tenga REDES_REGISTROS_URL y REDES_REGISTROS_TOKEN.
INSERT INTO altoqueads_cola (id, destino, datos, proximo_ms, creado_ms)
SELECT
  'altoqueads:registro:' || r.id,
  'altoqueads',
  jsonb_strip_nulls(jsonb_build_object(
    'id', 'registro:' || r.id,
    'tipo', 'registro',
    'subtipo', CASE WHEN r.prueba OR COALESCE(r.atribucion->'utm'->>'campaign', '') ILIKE 'prueba%' THEN 'prueba' END,
    'usuario', r.id::text,
    'orderId', r.id::text,
    'atribucion', r.atribucion,
    'ocurridoMs', (extract(epoch FROM r.confirmado_en) * 1000)::bigint
  )),
  (extract(epoch FROM now()) * 1000)::bigint,
  (extract(epoch FROM r.confirmado_en) * 1000)::bigint
FROM registros r
WHERE r.estado = 'confirmado' AND r.confirmado_en IS NOT NULL
ON CONFLICT (id) DO NOTHING;

-- 3) El token de AltoqueAds cargado en Integraciones y la dirección de AltoqueAds de Configuración ya no se usan.
DELETE FROM secretos WHERE clave = 'altoqueads_token';
UPDATE parametros SET valor = valor - 'altoqueadsUrl' WHERE clave = 'medicion';
