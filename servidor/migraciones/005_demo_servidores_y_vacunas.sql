-- Pedido de Eric del 04/12/2026 (Centinela es para todo lo que depende de una temperatura): la cuenta de demostración
-- suma una "Sala de servidores" (salida de rango) y una "Heladera de vacunas" (dejó de reportar) a los equipos que ya
-- tiene. El parámetro `demo` ya existe en producción y el seed no lo pisa, por eso van acá; en una base nueva no hay
-- fila todavía (no cambia nada) y el seed los carga desde PARAMETROS_INICIALES. Cada uno se agrega solo si su código no
-- está, así lo que Eric haya editado se respeta.
UPDATE parametros
SET valor = jsonb_set(valor, '{equipos}', (valor->'equipos') || '[{"id":"DEMO-04","nombre":"Sala de servidores","descripcion":"Rack principal","ubicacion":"Oficina","modelo":"Centinela WiFi","minima":18,"maxima":27,"setPoint":22,"retardo":10,"escenario":"fuera_de_rango","minutosEscenario":75}]'::jsonb),
    actualizado_en = now()
WHERE clave = 'demo' AND jsonb_typeof(valor->'equipos') = 'array'
  AND NOT (valor->'equipos') @> '[{"id":"DEMO-04"}]'::jsonb;

UPDATE parametros
SET valor = jsonb_set(valor, '{equipos}', (valor->'equipos') || '[{"id":"DEMO-05","nombre":"Heladera de vacunas","descripcion":"Medicamentos y vacunas","ubicacion":"Farmacia","modelo":"Centinela WiFi","minima":2,"maxima":8,"setPoint":5,"retardo":5,"escenario":"sin_conexion","minutosEscenario":40}]'::jsonb),
    actualizado_en = now()
WHERE clave = 'demo' AND jsonb_typeof(valor->'equipos') = 'array'
  AND NOT (valor->'equipos') @> '[{"id":"DEMO-05"}]'::jsonb;
