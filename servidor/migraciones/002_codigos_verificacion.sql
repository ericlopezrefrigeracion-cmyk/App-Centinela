-- Códigos de verificación detectados en los emails recibidos (lib/codigosVerificacion.ts): el servicio que lo mandó
-- y el código, para mostrarlos arriba de la Casilla. Aditiva: los emails de antes quedan sin código.
ALTER TABLE mensajes_casilla ADD COLUMN codigo text;
ALTER TABLE mensajes_casilla ADD COLUMN codigo_servicio text;
CREATE INDEX mensajes_casilla_codigo_idx ON mensajes_casilla (creado_en DESC) WHERE codigo IS NOT NULL;
