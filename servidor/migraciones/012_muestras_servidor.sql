-- Pestaña Servidor del superadmin (ESTANDARES D3, 08/12/2026): una muestra por minuto durante 180 días y lo que tardó
-- cada endpoint, 7 días. El VPS tiene 512 MB y 9 GB de disco: columnas `real` (4 bytes), valores redondeados a un
-- decimal al guardar y un solo índice. A 180 días son ~259.000 filas, unos 25 MB con el índice.
CREATE TABLE muestras_servidor (
  instante timestamptz NOT NULL,
  cpu_uso_pct real,
  carga1 real NOT NULL,
  mem_usada_pct real NOT NULL,
  swap_usada_mb real,
  disco_usado_pct real,
  api_rss_mb real NOT NULL,
  db_latencia_ms real,
  db_conexiones smallint,
  db_tamano_mb real,
  peticiones integer NOT NULL,
  errores integer NOT NULL,
  latencia_p95_ms real,
  cola_pendientes integer
);
CREATE INDEX muestras_servidor_instante_idx ON muestras_servidor (instante);

CREATE TABLE muestras_rutas (
  instante timestamptz NOT NULL,
  ruta text NOT NULL,
  pedidos integer NOT NULL,
  suma_ms real NOT NULL,
  max_ms real NOT NULL,
  PRIMARY KEY (instante, ruta)
);
