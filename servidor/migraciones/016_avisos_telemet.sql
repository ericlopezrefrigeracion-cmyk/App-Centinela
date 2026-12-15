-- Alertas de los equipos por WhatsApp y email (15/12/2026, docs/pedido-telemet.md 3.3): Telemet manda cada alerta como
-- un aviso firmado a POST /api/webhooks/telemet; acá queda cada aviso recibido (y el dedupe por su id), el número de
-- WhatsApp de cada equipo, las plantillas de WhatsApp (Twilio Content API), cada WhatsApp que salió y las respuestas
-- que llegan al número. Hora (E7): instantes en timestamptz.

-- Cada aviso de Telemet, tal cual llegó. El id es el del aviso (X-Telemet-Evento): un reintento o un duplicado no
-- entra dos veces (INSERT … ON CONFLICT DO NOTHING).
CREATE TABLE eventos_telemet (
  id uuid PRIMARY KEY,
  -- El tipo del aviso ("alerta" u otro del contrato) y, en las alertas, el tipo de la alerta (temperatura_alta…).
  tipo text NOT NULL,
  tipo_alerta text,
  equipo_id text,
  nombre_equipo text,
  ocurrido_en timestamptz NOT NULL,
  inicio timestamptz,
  fin timestamptz,
  cuerpo jsonb NOT NULL,
  recibido_en timestamptz NOT NULL DEFAULT now(),
  -- recibido: guardado, falta procesar; procesando: tomado por un proceso (nadie más lo manda); procesado: se intentó
  -- avisar (el resultado por canal en "resultado"); ignorado: tipo desconocido o episodio ya cerrado; error: falló el
  -- procesamiento (queda el motivo).
  estado text NOT NULL DEFAULT 'recibido' CHECK (estado IN ('recibido', 'procesando', 'procesado', 'ignorado', 'error')),
  resultado jsonb,
  procesado_en timestamptz
);
CREATE INDEX eventos_telemet_recibido_idx ON eventos_telemet (recibido_en DESC);
CREATE INDEX eventos_telemet_equipo_idx ON eventos_telemet (equipo_id, recibido_en DESC);

-- El número de WhatsApp de cada equipo (lo carga el propietario desde el detalle del equipo en la app). Uno por equipo,
-- en E.164. La confirmación (opt-in) es la plantilla de confirmación que sale al cargarlo.
CREATE TABLE whatsapp_equipos (
  equipo_id text PRIMARY KEY,
  telefono text NOT NULL CHECK (telefono ~ '^\+[1-9][0-9]{7,14}$'),
  cliente_id uuid REFERENCES clientes (id) ON DELETE CASCADE,
  nombre_equipo text,
  cargado_por text NOT NULL,
  -- pendiente: todavía no salió (la plantilla espera la aprobación de Meta); enviada; error. Si responde BAJA, el número
  -- se borra.
  confirmacion text NOT NULL DEFAULT 'pendiente' CHECK (confirmacion IN ('pendiente', 'enviada', 'error')),
  confirmacion_en timestamptz,
  confirmacion_error text,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_equipos_cliente_idx ON whatsapp_equipos (cliente_id);
CREATE INDEX whatsapp_equipos_telefono_idx ON whatsapp_equipos (telefono);

-- Las plantillas de WhatsApp (una por tipo de alerta más la de confirmación), creadas y mandadas a aprobación solas por
-- la Content API de Twilio. account_sid: la cuenta de Twilio donde se creó (si cambia la cuenta, se crea de nuevo).
CREATE TABLE plantillas_whatsapp (
  clave text PRIMARY KEY,
  nombre text NOT NULL,
  account_sid text NOT NULL,
  content_sid text NOT NULL,
  -- El estado de aprobación de Meta tal cual lo devuelve Twilio (received, pending, approved, rejected, paused…).
  estado text NOT NULL DEFAULT 'sin_enviar',
  categoria text,
  motivo text,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

-- Cada WhatsApp que se intentó mandar (alertas y confirmaciones). El estado lo actualiza el aviso de estado de Twilio.
CREATE TABLE whatsapp_envios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipo_id text,
  evento_id uuid REFERENCES eventos_telemet (id) ON DELETE SET NULL,
  telefono text NOT NULL,
  plantilla text NOT NULL,
  twilio_sid text UNIQUE,
  estado text NOT NULL,
  error text,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_envios_creado_idx ON whatsapp_envios (creado_en DESC);
CREATE INDEX whatsapp_envios_equipo_idx ON whatsapp_envios (equipo_id, creado_en DESC);

-- Lo que los clientes responden al número de Centinela (sin bot: queda para leerlo en el superadmin).
CREATE TABLE whatsapp_recibidos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  twilio_sid text UNIQUE,
  de text NOT NULL,
  perfil text,
  texto text,
  adjuntos integer NOT NULL DEFAULT 0,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_recibidos_creado_idx ON whatsapp_recibidos (creado_en DESC);
