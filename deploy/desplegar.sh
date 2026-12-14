#!/usr/bin/env bash
# Parte del deploy que levanta la base y la API propias de Centinela (desde el 04/12/2026: registros de la landing,
# superadmin, casilla y medición). La corre el workflow por SSH después de "git reset" y deploy/servidor.sh, ANTES de
# probar y recargar nginx. Todo paso de producción va acá (nada a mano en el servidor).
#
# Variables que recibe: VERSION (sha de la imagen), GHCR_USER, GHCR_TOKEN.
set -Eeuo pipefail
cd /opt/centinela

echo "== Secretos (.env)"
# La primera vez se generan acá, en el servidor (nunca pasan por el repo ni por los logs). Después no se tocan.
touch .env
chmod 600 .env
agregar_si_falta() {
  local clave="$1" valor="$2"
  grep -q "^$clave=" .env || printf '%s=%s\n' "$clave" "$valor" >> .env
}
agregar_si_falta POSTGRES_PASSWORD "$(openssl rand -hex 24)"
agregar_si_falta JWT_SECRET "$(openssl rand -hex 32)"
agregar_si_falta MASTER_KEY "$(openssl rand -base64 32)"
# Contraseña de la cuenta de demostración (/demo, datos simulados). Viaja a Web-redes por una tubería, sin mostrarse.
agregar_si_falta DEMO_CLAVE "$(openssl rand -hex 12)"
PG=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
agregar_si_falta DATABASE_URL "postgresql://centinela:$PG@postgres:5432/centinela"
unset PG
# La versión queda anotada: un "docker compose up -d" manual usa la misma.
if grep -q '^VERSION=' .env; then sed -i "s|^VERSION=.*|VERSION=$VERSION|" .env; else echo "VERSION=$VERSION" >> .env; fi

# Clave del backup (cifra cada copia). Fuera de lo que toca el deploy.
mkdir -p /opt/scripts
if [ ! -f /opt/scripts/centinela-backup.env ]; then
  umask 077
  printf 'BACKUP_PASSPHRASE=%s\n' "$(openssl rand -hex 32)" > /opt/scripts/centinela-backup.env
  umask 022
fi
chmod 600 /opt/scripts/centinela-backup.env

echo "== Descargando la imagen $VERSION"
echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
docker compose pull -q api

echo "== Base de datos"
docker compose up -d postgres
for i in $(seq 1 30); do
  if docker compose exec -T postgres pg_isready -U centinela -d centinela >/dev/null 2>&1; then break; fi
  [ "$i" = 30 ] && { echo "Postgres no arrancó" >&2; docker compose logs --tail 50 postgres >&2; exit 1; }
  sleep 2
done
# Migrar ANTES de reemplazar la API (ESTANDARES.md B5): si una migración falla, el deploy se corta acá.
docker compose run --rm --no-deps -T api node dist/migrar.js
# Datos de entrada (superadmin y parámetros): idempotente; si falla, el deploy falla.
docker compose run --rm --no-deps -T api node dist/seed.js

echo "== API"
mkdir -p /var/log/centinela/nginx
# La web publicada (B6): la primera vez arma publicado/actual con la dist/ de antes, así nginx y la API la tienen
# montada desde ya; la versión nueva la publica el workflow de una vez (deploy/publicar-web.sh).
bash /opt/centinela/deploy/publicar-web.sh iniciar
# La carpeta del monitor (la API la monta solo lectura para la pestaña Servidor): tiene que existir antes de levantarla.
mkdir -p /var/lib/centinela-monitor
docker compose up -d api
for i in $(seq 1 40); do
  if curl -fsS http://127.0.0.1:4100/api/salud 2>/dev/null | grep -q '"db":true'; then echo "API sana"; break; fi
  if [ "$i" = 40 ]; then echo "La API no respondió" >&2; docker compose logs --tail 80 api >&2; exit 1; fi
  sleep 2
done

echo "== Casilla: webhook único en Resend con su secreto (lo conecta la API sola al arrancar)"
# Solo lee e imprime cantidades y true/false. La conexión corre en segundo plano al arrancar: se espera hasta 60 s.
# No corta el deploy: si queda mal, el semáforo de Integraciones lo muestra, se avisa a Eric y se reintenta cada hora.
for i in $(seq 1 12); do
  if docker compose exec -T api node dist/verificarCasilla.js; then break; fi
  [ "$i" = 12 ] && echo "AVISO: la casilla no quedó con un solo webhook y su secreto (ver Integraciones)" >&2
  sleep 5
done

echo "== Clave de Resend para los avisos del monitor y del backup"
CLAVE_NUEVA=$(mktemp)
chmod 600 "$CLAVE_NUEVA"
if CLAVE=$(docker compose exec -T api node dist/claveResend.js) && [ -n "$CLAVE" ]; then
  printf 'RESEND_API_KEY=%s\n' "$CLAVE" > "$CLAVE_NUEVA" && mv "$CLAVE_NUEVA" /opt/scripts/centinela-resend.env
else
  rm -f "$CLAVE_NUEVA"
fi
unset CLAVE

echo "== Log de nginx en el host: rotación semanal, 26 semanas (ESTANDARES.md F13 e)"
cat > /etc/logrotate.d/centinela-nginx <<'ROT'
/var/log/centinela/nginx/*.log {
  weekly
  rotate 26
  compress
  delaycompress
  missingok
  notifempty
  copytruncate
}
ROT

echo "== Backups y monitoreo"
bash /opt/centinela/backup/backup.sh instalar
# Servidor (o base) recién estrenado: sin ninguna copia, el monitor avisa "falta el backup diario" hasta la primera
# corrida de las 03:30. Se hace la primera acá; si falla, el deploy no se corta (el aviso del monitor queda).
if ! ls /var/backups/centinela/centinela-[0-9]*.sql.gz.enc >/dev/null 2>&1; then
  echo "Primer backup (no había ninguno)"
  bash /opt/scripts/centinela-backup.sh backup >> /var/log/centinela-backup.log 2>&1 || echo "AVISO: falló el primer backup (ver /var/log/centinela-backup.log)"
fi
bash /opt/centinela/deploy/monitor.sh instalar

# Imágenes viejas de la API: quedan la actual y las dos anteriores (el disco es chico).
docker images "ghcr.io/ericlopezrefrigeracion-cmyk/centinela-api" --format '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}' | sort -r | tail -n +4 | cut -d'|' -f2 \
  | grep -v ":$VERSION\$" | xargs -r docker rmi >/dev/null 2>&1 || true
# Versiones viejas de nginx y Postgres: cuando se sube la etiqueta en docker-compose.yml, la anterior queda con su
# etiqueta y la limpieza semanal (A7, solo las sin etiqueta) no la borra (el 12/12/2026 seguía nginx:1.27, de hace
# 20 meses). Se borran las etiquetas que el compose ya no nombra; "docker rmi" sin -f nunca borra una imagen con
# un contenedor, así que la de nginx en uso sobrevive hasta que el workflow lo recrea con la nueva. La de aws-cli
# (611 MB, sin contenedor fijo) no se toca: la usa el backup de cada noche.
NOMBRADAS=$(docker compose config --images 2>/dev/null || true)
if [ -n "$NOMBRADAS" ]; then
  docker images nginx --format '{{.Repository}}:{{.Tag}}' | grep -vxF -- "$NOMBRADAS" | xargs -r docker rmi >/dev/null 2>&1 || true
  docker images postgres --format '{{.Repository}}:{{.Tag}}' | grep -vxF -- "$NOMBRADAS" | xargs -r docker rmi >/dev/null 2>&1 || true
fi
# Capas sin etiqueta (las que deja un pull que reemplaza una etiqueta).
docker image prune -f >/dev/null 2>&1 || true
echo "API y base listas ($VERSION)"
