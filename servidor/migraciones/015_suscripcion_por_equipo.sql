-- Decisión de Eric del 15/12/2026: una suscripción anual de Mercado Pago por equipo (antes, una por pedido), para
-- controlar el cobro de cada equipo por separado: se cobra, se pausa, se cancela y se da de baja solo. La vigencia ya
-- era por equipo (comercial/vigencia.ts); cambia el cobro.
--
--   - pedidos: lo que el cliente compró de una vez (cantidad, precio, descuento por cantidad, envío y despacho). Ya no
--     tiene estado ni suscripción de Mercado Pago.
--   - suscripciones (nueva): una por equipo del pedido ("Equipo X de N"), con su preapproval, su monto (el precio anual
--     con el descuento que correspondía a la cantidad del pedido, fijado al comprar) y todo su ciclo de vida.
--   - cobros y licencias: de una suscripción (una licencia por suscripción). La factura sigue siendo una por cobro.
--   - "Quitar al renovar" desaparece: quitar un equipo es dar de baja su suscripción.
--
-- Al 15/12/2026 no hay ningún pedido, cobro ni licencia en producción (verificado): el cambio de esquema no tiene datos
-- que migrar. Si los hubiera, la migración se frena en vez de perder nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedidos) OR EXISTS (SELECT 1 FROM cobros) OR EXISTS (SELECT 1 FROM licencias)
     OR EXISTS (SELECT 1 FROM solicitudes_baja WHERE pedido_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay pedidos, cobros o licencias: esta migración supone que no hay ninguno (ver docs/PROGRESO.md, 15/12/2026)';
  END IF;
END $$;

CREATE TABLE suscripciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id uuid NOT NULL REFERENCES pedidos(id),
  cliente_id uuid NOT NULL REFERENCES clientes(id),
  -- El lugar en el pedido: "Equipo 2 de 3".
  numero integer NOT NULL CHECK (numero > 0),
  -- Un equipo que el cliente ya tenía, suscripto sin envío: su id de Telemet (la licencia nace activa con esa serie).
  equipo_existente text,
  -- Lo que se cobra al autorizar y en cada renovación: el precio del período con el descuento del pedido.
  monto numeric(12, 2) NOT NULL CHECK (monto > 0),
  estado text NOT NULL DEFAULT 'pendiente_pago'
    CHECK (estado IN ('pendiente_pago', 'activa', 'pago_rechazado', 'cortada', 'suspendida', 'cancelada', 'abandonada')),
  estado_antes_suspension text,
  -- Suspensión de este equipo por el superadmin (la de toda la cuenta está en clientes.suspendido_en).
  suspendida_en timestamptz,
  suspendida_motivo text,
  preapproval_id text UNIQUE,
  -- El enlace al checkout de su preapproval pendiente: para retomar el pago si el cliente cortó a la mitad.
  init_point text,
  proximo_cobro timestamptz,
  pagado_en timestamptz,
  gracia_hasta timestamptz,
  aviso_corte_en timestamptz,
  recordatorio_corte_en timestamptz,
  -- El próximo cobro del que ya se avisó la renovación (se avisa una vez por año).
  aviso_renovacion_de timestamptz,
  cancelado_en timestamptz,
  cancelado_motivo text,
  -- Cambio de estado pendiente en Mercado Pago (E10: suspender pausa, reactivar reanuda).
  mp_pendiente text CHECK (mp_pendiente IN ('pausar', 'reanudar')),
  mp_pendiente_clave text,
  mp_pendiente_error text,
  mp_pendiente_intentos integer NOT NULL DEFAULT 0,
  mp_pendiente_desde timestamptz,
  mp_pausada_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pedido_id, numero)
);
CREATE INDEX suscripciones_cliente_idx ON suscripciones (cliente_id, creado_en DESC);
CREATE INDEX suscripciones_estado_idx ON suscripciones (estado);

-- El pedido queda como la compra: sin estado ni suscripción propia.
ALTER TABLE pedidos
  DROP COLUMN estado, DROP COLUMN estado_antes_suspension, DROP COLUMN preapproval_id, DROP COLUMN proximo_cobro,
  DROP COLUMN pagado_en, DROP COLUMN gracia_hasta, DROP COLUMN aviso_corte_en, DROP COLUMN aviso_renovacion_de,
  DROP COLUMN cancelado_en, DROP COLUMN cancelado_motivo, DROP COLUMN mp_pendiente, DROP COLUMN mp_pendiente_clave,
  DROP COLUMN mp_pendiente_error, DROP COLUMN mp_pendiente_intentos, DROP COLUMN mp_pendiente_desde,
  DROP COLUMN mp_pausada_en, DROP COLUMN recordatorio_corte_en, DROP COLUMN equipos_existentes;
-- total: la suma de las suscripciones del pedido (cantidad × el monto de cada una).

ALTER TABLE cobros DROP COLUMN pedido_id, DROP COLUMN cantidad;
ALTER TABLE cobros ADD COLUMN suscripcion_id uuid NOT NULL REFERENCES suscripciones(id);
CREATE INDEX cobros_suscripcion_idx ON cobros (suscripcion_id, periodo_hasta DESC);

ALTER TABLE licencias DROP COLUMN pedido_id, DROP COLUMN quitar_al_renovar;
ALTER TABLE licencias ADD COLUMN suscripcion_id uuid NOT NULL UNIQUE REFERENCES suscripciones(id);

ALTER TABLE solicitudes_baja DROP COLUMN pedido_id;
ALTER TABLE solicitudes_baja ADD COLUMN suscripcion_id uuid REFERENCES suscripciones(id);

-- Términos nuevos (D9, estándar de Eric: cambia algo de lo que aceptó el cliente, todos vuelven a aceptar): una
-- suscripción por equipo. Solo sube la versión si la guardada es más vieja.
UPDATE parametros SET valor = jsonb_set(valor, '{version}', '"2026-12-15"'), actualizado_en = now()
WHERE clave = 'legales' AND COALESCE(valor->>'version', '') < '2026-12-15';
