-- Base propia de Centinela (en su VPS). Guarda solo lo nuestro: el superadmin, los registros que llegan por la
-- landing (para medirlos y seguirlos), la casilla de correo, las integraciones cifradas y la cola de AltoqueAds.
-- Las cuentas de los clientes y los equipos viven en la API de Telemet (de Carlos): acá no se copian.
--
-- Hora (ESTANDARES.md E7): la base y cada sesión en UTC; todos los instantes son "timestamptz" (un solo tipo de
-- columna en todo el proyecto). No hay cortes por día en SQL.

CREATE TABLE usuarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  nombre text NOT NULL,
  rol text NOT NULL DEFAULT 'superadmin' CHECK (rol IN ('superadmin')),
  password_hash text,
  activo boolean NOT NULL DEFAULT true,
  totp_secreto_cifrado text,
  totp_activo_en timestamptz,
  totp_ultimo_paso bigint,
  tema text NOT NULL DEFAULT 'auto' CHECK (tema IN ('claro', 'auto', 'oscuro')),
  ultimo_acceso timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);

-- Refresh tokens rotativos (ESTANDARES.md C5): solo el hash; familia para detectar el reuso.
CREATE TABLE sesiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  familia uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expira_en timestamptz NOT NULL,
  rotada_en timestamptz,
  revocada_en timestamptz,
  ip text,
  user_agent text,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sesiones_familia_idx ON sesiones (familia);

-- Enlaces de "Olvidé mi contraseña" (también la primera contraseña del superadmin).
CREATE TABLE tokens_email (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expira_en timestamptz NOT NULL,
  usado_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);

-- Registro de actividad (ESTANDARES.md D2): inmutable. Solo se pueden borrar las filas más viejas que la retención
-- (2 años), y solo con la marca de limpieza de la sesión que limpia.
CREATE TABLE bitacora (
  id bigserial PRIMARY KEY,
  en timestamptz NOT NULL DEFAULT now(),
  usuario_id uuid,
  accion text NOT NULL,
  entidad text,
  entidad_id text,
  detalle jsonb,
  ip text
);
CREATE INDEX bitacora_en_idx ON bitacora (en DESC);

CREATE FUNCTION bitacora_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'La bitácora no se puede modificar';
  END IF;
  IF current_setting('centinela.limpiando_bitacora', true) IS DISTINCT FROM 'si' OR OLD.en > now() - interval '2 years' THEN
    RAISE EXCEPTION 'La bitácora no se puede borrar (solo lo más viejo que la retención)';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER bitacora_inmutable BEFORE UPDATE OR DELETE ON bitacora FOR EACH ROW EXECUTE FUNCTION bitacora_inmutable();

-- Secretos de las integraciones (ESTANDARES.md C6, D4): cifrados con MASTER_KEY, nunca se devuelven.
CREATE TABLE secretos (
  clave text PRIMARY KEY,
  valor_cifrado text NOT NULL,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

-- Parámetros editables desde el panel (direcciones de la casilla, marca, medición): nada fijo en el código.
CREATE TABLE parametros (
  clave text PRIMARY KEY,
  valor jsonb NOT NULL,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

-- Registros que empiezan en la landing o en /registro de la app. La cuenta la crea la API de Telemet; acá queda
-- la atribución de primer contacto (ESTANDARES.md F2), si confirmó el email y el seguimiento del superadmin.
CREATE TABLE registros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mail text NOT NULL UNIQUE,
  nombre text NOT NULL,
  apellido text NOT NULL,
  telefono text,
  atribucion jsonb,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'confirmado')),
  confirmado_en timestamptz,
  -- Seguimiento del superadmin (la consulta/tarea): atendido, notas.
  atendido_en timestamptz,
  notas text,
  -- Cuenta de prueba (F5 y feedback de Eric): no se manda a AltoqueAds ni cuenta en ningún lado.
  prueba boolean NOT NULL DEFAULT false,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX registros_creado_idx ON registros (creado_en DESC);

-- Casilla de correo (ESTANDARES.md D5): lo que llega por el webhook de Resend y lo que se manda desde el panel.
CREATE TABLE mensajes_casilla (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direccion text NOT NULL CHECK (direccion IN ('entrante', 'saliente')),
  casilla text NOT NULL,
  resend_id text UNIQUE,
  de text NOT NULL,
  para text NOT NULL,
  cc text,
  asunto text NOT NULL DEFAULT '',
  texto text,
  message_id text,
  en_respuesta_a text,
  referencias text,
  adjuntos jsonb NOT NULL DEFAULT '[]',
  leido_en timestamptz,
  archivado_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mensajes_casilla_creado_idx ON mensajes_casilla (casilla, creado_en DESC);

-- Cola local del cliente AltoqueAds (plantillas/cliente-altoqueads/cola.sql de Web-AltoqueAds, igual).
CREATE TABLE altoqueads_cola (
  id text PRIMARY KEY,
  destino text NOT NULL,
  datos jsonb NOT NULL,
  intentos integer NOT NULL DEFAULT 0,
  proximo_ms bigint NOT NULL,
  estado text NOT NULL DEFAULT 'pendiente',
  error text,
  creado_ms bigint NOT NULL
);
CREATE INDEX altoqueads_cola_destino_estado_proximo_ms_idx ON altoqueads_cola (destino, estado, proximo_ms);
