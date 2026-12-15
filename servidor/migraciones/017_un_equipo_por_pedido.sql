-- Decisión de Eric del 15/12/2026 (la segunda del día): un solo equipo por pedido, sin elegir la cantidad, y sin
-- descuento por cantidad por ahora. Cada compra es un equipo con su suscripción anual y su checkout; para sumar otro,
-- otra compra. El pedido queda con su única suscripción (y su envío y despacho): sin cantidad, total ni descuento, y la
-- suscripción sin número dentro del pedido. El precio de cada equipo es el de la suscripción (suscripciones.monto).
--
-- Al 15/12/2026 no hay ningún pedido ni suscripción en producción (verificado). Si hubiera un pedido de más de un
-- equipo, la migración se frena en vez de perder nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedidos WHERE cantidad <> 1) OR EXISTS (SELECT 1 FROM suscripciones GROUP BY pedido_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Hay pedidos de más de un equipo: esta migración supone que no hay ninguno (ver docs/PROGRESO.md, 15/12/2026)';
  END IF;
END $$;

ALTER TABLE pedidos DROP COLUMN cantidad, DROP COLUMN total, DROP COLUMN descuento_pct;

ALTER TABLE suscripciones DROP CONSTRAINT IF EXISTS suscripciones_pedido_id_numero_key;
ALTER TABLE suscripciones DROP COLUMN numero;
-- Una sola suscripción por pedido.
ALTER TABLE suscripciones ADD CONSTRAINT suscripciones_pedido_unica UNIQUE (pedido_id);

-- Sin descuento por cantidad ni tope por pedido en Precio y cobro.
UPDATE parametros SET valor = valor - 'descuentos' - 'maxPorPedido', actualizado_en = now()
WHERE clave = 'comercial' AND (valor ? 'descuentos' OR valor ? 'maxPorPedido');
