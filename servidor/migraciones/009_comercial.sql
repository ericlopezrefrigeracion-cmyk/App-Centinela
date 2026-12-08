-- Lo comercial de Centinela (decisiones de Eric del 08/12/2026, docs/superadmin-decisiones.md): clientes, pedidos de
-- equipos con su suscripción anual de Mercado Pago, cobros, facturas de ARCA, licencias (el emparejamiento del pago con
-- el equipo físico), pedidos de baja o arrepentimiento y los cambios que quedan por aplicar en Telemet.
--
-- La cuenta y los equipos siguen siendo de Telemet: acá queda lo de Eric. La llave común es el mail de la cuenta de
-- Telemet (y su id, si el perfil lo trae). Hora (E7): instantes en timestamptz; las fechas de calendario (próximo
-- cobro, año sin cargo, fecha de una factura) como texto "AAAA-MM-DD" en hora de Buenos Aires.

CREATE TABLE clientes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mail text NOT NULL UNIQUE,
  telemet_usuario_id text,
  nombre text,
  apellido text,
  telefono text,
  -- "existente": cliente que Telemet ya tenía (año sin cargo); "nuevo": llegó desde el inicio del año sin cargo.
  origen text NOT NULL CHECK (origen IN ('existente', 'nuevo')),
  origen_motivo text NOT NULL,
  gratis_hasta text CHECK (gratis_hasta ~ '^\d{4}-\d{2}-\d{2}$'),
  aviso_gratis_en timestamptz,
  -- Lo último que se vio de su cuenta en Telemet (GET /app/equipos con su token): para emparejar a mano.
  equipos_telemet jsonb NOT NULL DEFAULT '[]',
  equipos_vistos_en timestamptz,
  ultima_visita timestamptz,
  -- Términos y privacidad (D9): la versión aceptada.
  terminos_version text,
  terminos_aceptados_en timestamptz,
  terminos_ip text,
  -- Los últimos datos de factura y envío que cargó (se proponen en el pedido siguiente).
  fiscal jsonb,
  envio jsonb,
  -- Suspensión del superadmin (E10): pausa los cobros y corta el acceso.
  suspendido_en timestamptz,
  suspendido_motivo text,
  -- Acceso a los datos y avisos (decisión del 04/12): se corta si no paga. Hasta tener el endpoint de Telemet, queda
  -- registrado acá y en cambios_telemet.
  acceso text NOT NULL DEFAULT 'activo' CHECK (acceso IN ('activo', 'cortado')),
  acceso_motivo text,
  acceso_cambiado_en timestamptz,
  notas text,
  prueba boolean NOT NULL DEFAULT false,
  eliminado_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clientes_creado_idx ON clientes (creado_en DESC);

-- Un pedido = una suscripción anual de Mercado Pago por la cantidad de equipos de ese pedido (Mercado Pago no
-- prorratea las anuales: cada pedido tiene su propio aniversario).
CREATE TABLE pedidos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id uuid NOT NULL REFERENCES clientes(id),
  cantidad integer NOT NULL CHECK (cantidad > 0),
  precio_mensual numeric(12, 2) NOT NULL,
  meses integer NOT NULL CHECK (meses > 0),
  descuento_pct numeric(5, 2) NOT NULL DEFAULT 0,
  total numeric(12, 2) NOT NULL,
  estado text NOT NULL DEFAULT 'pendiente_pago'
    CHECK (estado IN ('pendiente_pago', 'activa', 'pago_rechazado', 'cortada', 'suspendida', 'cancelada', 'abandonado')),
  estado_antes_suspension text,
  preapproval_id text UNIQUE,
  email_pago text,
  terminos_version text,
  proximo_cobro timestamptz,
  pagado_en timestamptz,
  gracia_hasta timestamptz,
  aviso_corte_en timestamptz,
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
  -- Envío: los datos que carga el cliente después de pagar y el despacho que carga Eric.
  envio jsonb,
  envio_cargado_en timestamptz,
  empresa_envio text,
  seguimiento text,
  despachado_en timestamptz,
  aviso_despacho_en timestamptz,
  entregado_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pedidos_cliente_idx ON pedidos (cliente_id, creado_en DESC);

CREATE TABLE cobros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id uuid NOT NULL REFERENCES pedidos(id),
  cliente_id uuid NOT NULL REFERENCES clientes(id),
  mp_pago_id text NOT NULL UNIQUE,
  monto numeric(12, 2) NOT NULL,
  cantidad integer NOT NULL,
  periodo_desde text NOT NULL CHECK (periodo_desde ~ '^\d{4}-\d{2}-\d{2}$'),
  periodo_hasta text NOT NULL CHECK (periodo_hasta ~ '^\d{4}-\d{2}-\d{2}$'),
  devuelto_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cobros_cliente_idx ON cobros (cliente_id, creado_en DESC);

-- Facturas y notas de crédito (módulo de Ticketya): una por pago y tipo. Mientras el cliente no cargó sus datos de
-- factura (DNI o CUIT), espera un rato ("esperando_datos"); después sale a consumidor final.
CREATE TABLE facturas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id uuid REFERENCES clientes(id),
  cobro_id uuid REFERENCES cobros(id),
  mp_pago_id text NOT NULL,
  tipo integer NOT NULL,
  receptor_nombre text NOT NULL,
  receptor_doc_tipo text CHECK (receptor_doc_tipo IN ('CUIT', 'DNI')),
  receptor_doc text,
  receptor_condicion text NOT NULL,
  receptor_domicilio text,
  fecha text CHECK (fecha ~ '^\d{4}-\d{2}-\d{2}$'),
  periodo_desde text,
  periodo_hasta text,
  neto numeric(12, 2) NOT NULL,
  iva numeric(12, 2) NOT NULL,
  total numeric(12, 2) NOT NULL,
  punto_venta integer,
  numero integer,
  cae text,
  cae_vto text,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('esperando_datos', 'pendiente', 'enviando', 'autorizada', 'rechazada')),
  esperar_datos_hasta timestamptz,
  motivo text,
  factura_asociada_id uuid REFERENCES facturas(id),
  aviso_enviado_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mp_pago_id, tipo)
);
CREATE INDEX facturas_cliente_idx ON facturas (cliente_id, creado_en DESC);

-- Licencias: una por equipo pagado. El código es al azar (128 bits, no adivinable: la nota del 04/12 sobre el
-- código correlativo impreso). La serie del equipo físico la carga Eric al despachar; pasa a "activa" cuando ese
-- equipo aparece en la cuenta del cliente (por ahora, a mano; con los endpoints de Telemet, sola).
CREATE TABLE licencias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id uuid NOT NULL REFERENCES pedidos(id),
  cliente_id uuid NOT NULL REFERENCES clientes(id),
  codigo text NOT NULL UNIQUE,
  serie text,
  estado text NOT NULL DEFAULT 'por_despachar' CHECK (estado IN ('por_despachar', 'despachada', 'activa', 'baja')),
  activada_en timestamptz,
  activada_por text CHECK (activada_por IN ('manual', 'telemet')),
  telemet_equipo_id text,
  baja_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX licencias_serie_viva_idx ON licencias (serie) WHERE serie IS NOT NULL AND estado <> 'baja';
CREATE INDEX licencias_pedido_idx ON licencias (pedido_id);

-- Pedidos de arrepentimiento (Ley 24.240) o de baja (D10): con la sesión de la app se procesan en el momento; sin
-- sesión (el botón de arrepentimiento público) se confirman con un enlace al email de la cuenta.
CREATE TABLE solicitudes_baja (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id uuid REFERENCES clientes(id),
  mail text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('arrepentimiento', 'baja')),
  pedido_id uuid REFERENCES pedidos(id),
  motivo text,
  comentario text,
  estado text NOT NULL CHECK (estado IN ('por_confirmar', 'pendiente', 'procesando', 'procesada', 'error', 'sin_cuenta', 'descartada')),
  confirmacion_hash text UNIQUE,
  confirmacion_expira timestamptz,
  resultado jsonb,
  intentos integer NOT NULL DEFAULT 0,
  ultimo_error text,
  email_enviado_en timestamptz,
  ip text,
  procesada_en timestamptz,
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX solicitudes_baja_creado_idx ON solicitudes_baja (creado_en DESC);

-- Lo que hay que aplicar en Telemet (cortar o devolver el acceso) cuando Carlos entregue
-- PUT /integracion/clientes/{usuario_id}/estado. Hasta entonces quedan acá, sin aplicar, a la vista en la ficha.
CREATE TABLE cambios_telemet (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id uuid NOT NULL REFERENCES clientes(id),
  estado text NOT NULL CHECK (estado IN ('activo', 'suspendido')),
  motivo text NOT NULL,
  aplicado_en timestamptz,
  error text,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cambios_telemet_cliente_idx ON cambios_telemet (cliente_id, creado_en DESC);
