#!/usr/bin/env bash
# Backups completos con restauración (el mismo esquema que Al toque; este script es igual en todos los proyectos
# y lo de cada proyecto está en backup.conf, al lado).
#
#   instalar   lo copia con su configuración a /opt/scripts (fuera de lo que reemplaza el deploy) y
#              programa el cron: backup diario 03:30 y prueba de restauración el 1° de cada mes, en hora
#              de Buenos Aires. Lo corre cada deploy.
#   backup     pg_dump comprimido y cifrado (AES-256, BACKUP_PASSPHRASE) y, si cambiaron, los archivos
#              subidos (fotos, comprobantes, certificados) en un .tar.gz cifrado. Todo se sube a
#              DigitalOcean Spaces (s3://$SPACES_BUCKET/$PROYECTO/). En el servidor quedan COPIAS_LOCALES
#              (7) copias de la base y 2 de los archivos; en Spaces, todas las de la base y las últimas 14 de
#              archivos. Con DESTINO=local en backup.conf (decisión del proyecto: sin Spaces) todo queda solo
#              en el servidor y no se avisa por la falta de credenciales.
#   probar [ARCHIVO]
#              sin ARCHIVO y con PRUEBA_DESDE=spaces en backup.conf (piloto de Centinela, 08/12/2026): baja de Spaces
#              el último backup de la base de $PROYECTO/, verifica su hash (el .sha256 que se sube con cada copia),
#              lo restaura en un Postgres temporal aparte (nunca en el de producción), cuenta tablas y filas y
#              borra el contenedor y lo bajado. Si Spaces no responde, falla con el motivo (nunca vuelve en
#              silencio a la copia local). Si el proyecto guarda archivos (ARCHIVOS), también baja la última
#              copia de archivos, verifica su hash y que se pueda descifrar y leer entera con cada fuente adentro
#              (Web-redes, 09/12/2026). Con PRUEBA_DESDE=local (lo de siempre, y con ARCHIVO):
#              restaura la base en un Postgres temporal (con los roles de producción), frena ante
#              cualquier error y compara las filas de cada tabla con las que trae el propio archivo.
#              También verifica que el último backup de archivos se pueda descifrar y leer entero.
#   restaurar ARCHIVO|ultimo --ensayo
#              lo mismo pero en el Postgres de producción, en una base aparte que se borra al final.
#   restaurar ARCHIVO|ultimo --confirmar
#              restauración real de la base: prueba el archivo, hace un backup del estado actual, frena la
#              app, restaura en una base nueva, verifica las filas, la cambia por la actual (que queda como
#              <base>_antes_<fecha> para volver atrás) y levanta todo.
#   volver BASE --confirmar
#              deshace una restauración: vuelve a poner como actual la base guardada.
#   bases      lista las bases guardadas por restauraciones anteriores.
#   restaurar-archivos ARCHIVO|ultimo --confirmar
#              vuelve los archivos subidos a como estaban en ese backup (antes guarda los de ahora).
#
# ARCHIVO es el nombre (proyecto-AAAAMMDD-HHMMSS.sql.gz.enc o proyecto-archivos-AAAAMMDD-HHMMSS.tar.gz.enc):
# si no está en el servidor, se baja de Spaces a $DIR/bajados.
# Cada backup completo deja en el registro una línea "<fecha> backup: <archivo> (<tamaño>)" (la leen las
# pestañas Servidor de cada panel); un problema deja "<fecha> ERROR: ..." y avisa por email.
set -Eeuo pipefail
umask 077

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
NOMBRE=$(basename "${BASH_SOURCE[0]}" .sh)
CONF="$AQUI/$NOMBRE.conf"
[ -f "$CONF" ] || CONF="$AQUI/backup.conf"
# shellcheck source=/dev/null
. "$CONF"

# Secretos (nunca se imprimen): BACKUP_PASSPHRASE y las credenciales de Spaces, en
# /opt/scripts/$PROYECTO-backup.env; la clave de Resend para los avisos, de los .env del proyecto (solo esa
# línea: cargarlos enteros rompe con valores como "Nombre <email>").
set -a
# shellcheck source=/dev/null
if [ -f "/opt/scripts/$PROYECTO-backup.env" ]; then . "/opt/scripts/$PROYECTO-backup.env"; fi
set +a
# shellcheck disable=SC2086
RESEND_API_KEY=$(cat $ENV_ARCHIVOS 2>/dev/null | sed -n 's/^RESEND_API_KEY=//p' | tail -1 | tr -d "\"'\r" || true)

# spaces (por defecto): sube cada backup y avisa si faltan las credenciales. local: solo en el servidor.
DESTINO=${DESTINO:-spaces}
COPIAS_LOCALES=${COPIAS_LOCALES:-7}
# De dónde sale la copia de la prueba mensual (local: la del disco; spaces: la bajada de Spaces) y cuándo corre
# (cron, hora de Buenos Aires; por defecto el día 1 a las 05:00).
PRUEBA_DESDE=${PRUEBA_DESDE:-local}
PRUEBA_CRON=${PRUEBA_CRON:-0 5 1 * *}
case "$PRUEBA_DESDE" in spaces|local) ;; *) echo "PRUEBA_DESDE inválido en backup.conf: $PRUEBA_DESDE (spaces o local)" >&2; exit 1 ;; esac
case "$DESTINO" in spaces|local) ;; *) echo "DESTINO inválido en backup.conf: $DESTINO (spaces o local)" >&2; exit 1 ;; esac

cd "$CARPETA"
DIR=/var/backups/$PROYECTO
mkdir -p "$DIR"
PRUEBA=$PROYECTO-prueba-restauracion
ahora() { TZ=America/Argentina/Buenos_Aires date -Is; }
# Con segundos: la copia que se hace justo antes de restaurar no puede pisar al backup que se restaura.
sello() { TZ=America/Argentina/Buenos_Aires date +%Y%m%d-%H%M%S; }

# ── Avisos ──────────────────────────────────────────────────────────────────────────────────────────

# Al registro y por email (Resend, con la clave del propio proyecto). Si el email falla, queda el registro.
avisar_error() {
  echo "$(ahora) ERROR: $1" >&2
  [ -n "${RESEND_API_KEY:-}" ] || return 0
  local texto=${1//\\/\\\\}; texto=${texto//\"/\\\"}
  curl -sS -m 20 -o /dev/null https://api.resend.com/emails \
    -H "Authorization: Bearer $RESEND_API_KEY" -H 'Content-Type: application/json' \
    -d "{\"from\":\"$AVISO_DESDE\",\"to\":[\"$AVISO_PARA\"],\"subject\":\"Backup de $PROYECTO: hay un problema\",\"text\":\"$texto\\n\\nServidor: $(hostname). Registro: /var/log/$PROYECTO-backup.log\"}" \
    || echo "$(ahora) no se pudo mandar el aviso por email" >&2
}

# ── Spaces ──────────────────────────────────────────────────────────────────────────────────────────

hay_spaces() { [ -n "${SPACES_KEY:-}" ] && [ -n "${SPACES_SECRET:-}" ] && [ -n "${SPACES_BUCKET:-}" ]; }

spaces() {
  # "s3 ls" no acepta --only-show-errors (cortaba el backup con "Unknown options"): solo va en cp/rm.
  local silencio=--only-show-errors
  [ "${1:-} ${2:-}" = "s3 ls" ] && silencio=
  docker run --rm -v "$DIR:/datos" \
    -e AWS_ACCESS_KEY_ID="$SPACES_KEY" -e AWS_SECRET_ACCESS_KEY="$SPACES_SECRET" \
    amazon/aws-cli:2.27.0 "$@" --endpoint-url "https://${SPACES_REGION:-nyc3}.digitaloceanspaces.com" $silencio
}

# Sube la copia y, al lado, su hash SHA-256 (<archivo>.sha256): la prueba desde Spaces verifica que lo que baja es
# exactamente lo que se subió.
subir() {
  spaces s3 cp "/datos/${1#"$DIR"/}" "s3://$SPACES_BUCKET/$PROYECTO/$(basename "$1")"
  sha256sum "$1" | cut -d' ' -f1 > "$1.sha256"
  spaces s3 cp "/datos/${1#"$DIR"/}.sha256" "s3://$SPACES_BUCKET/$PROYECTO/$(basename "$1").sha256"
  rm -f "$1.sha256"
}

# ── Backup ──────────────────────────────────────────────────────────────────────────────────────────

cifrar() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$1"; }
descifrar() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$1"; }

# Los archivos subidos, montados de solo lectura (o no) en un contenedor: cada fuente en /fuentes/<nombre>.
# ARCHIVOS en backup.conf: "nombre=vol:volumen nombre=dir:/ruta" (vacío: el proyecto no guarda archivos).
montajes() {
  local modo="$1" f nombre origen
  for f in $ARCHIVOS; do
    nombre=${f%%=*}; origen=${f#*=}
    case "$origen" in
      vol:*) echo "-v ${origen#vol:}:/fuentes/$nombre:$modo" ;;
      dir:*) echo "-v ${origen#dir:}:/fuentes/$nombre:$modo" ;;
    esac
  done
}
con_archivos() { local modo="$1"; shift; # shellcheck disable=SC2046
  docker run --rm -i $(montajes "$modo") alpine:3.20 "$@"; }

# Huella de los archivos (nombre, tamaño y fecha de cada uno): si no cambió, no se repite el backup.
huella_archivos() { con_archivos ro sh -c 'cd /fuentes && find . -type f -exec stat -c "%n %s %Y" {} + | sort | sha256sum | cut -d" " -f1'; }

backup_archivos() {
  [ -n "$ARCHIVOS" ] || return 0
  local forzar="${1:-}" huella anterior
  huella=$(huella_archivos)
  anterior=$(cat "$DIR/archivos.huella" 2>/dev/null || true)
  if [ -z "$forzar" ] && [ "$huella" = "$anterior" ] && ls "$DIR"/"$PROYECTO"-archivos-*.enc >/dev/null 2>&1; then
    echo "$(ahora) archivos sin cambios desde el último backup"
    return 0
  fi
  local archivo="$DIR/$PROYECTO-archivos-$(sello).tar.gz.enc"
  con_archivos ro tar -C /fuentes -czf - . | cifrar "$archivo"
  ls -1t "$DIR"/"$PROYECTO"-archivos-*.enc | tail -n +3 | xargs -r rm -f
  if hay_spaces; then
    subir "$archivo"
    # En Spaces, las últimas 14 copias de archivos (las de la base se guardan todas). Se cuentan solo las copias
    # (.enc), no sus hashes: cada copia vieja se borra junto con su .sha256.
    spaces s3 ls "s3://$SPACES_BUCKET/$PROYECTO/" | awk '{print $4}' | { grep -E "^$PROYECTO-archivos-.*\.enc$" || true; } | sort | head -n -14 \
      | while read -r viejo; do
          spaces s3 rm "s3://$SPACES_BUCKET/$PROYECTO/$viejo"
          spaces s3 rm "s3://$SPACES_BUCKET/$PROYECTO/$viejo.sha256" >/dev/null 2>&1 || true
        done
  fi
  echo "$huella" > "$DIR/archivos.huella"
  echo "$(ahora) archivos: $archivo ($(du -h "$archivo" | cut -f1))"
}

backup() {
  trap 'avisar_error "El backup falló en la línea $LINENO."' ERR
  local archivo="$DIR/$PROYECTO-$(sello).sql.gz.enc"
  docker compose exec -T "$DB_SERVICIO" pg_dump -U "$DB_USUARIO" -d "$DB_NOMBRE" --no-owner | gzip -9 | cifrar "$archivo"
  ls -1t "$DIR"/"$PROYECTO"-[0-9]*.sql.gz.enc | tail -n +"$((COPIAS_LOCALES + 1))" | xargs -r rm -f
  backup_archivos "${1:-}"
  if [ "$DESTINO" = local ]; then
    echo "$(ahora) backup: $archivo ($(du -h "$archivo" | cut -f1), solo en el servidor)"
  elif hay_spaces; then
    subir "$archivo"
    echo "$(ahora) backup: $archivo ($(du -h "$archivo" | cut -f1))"
  else
    avisar_error "Faltan las credenciales de Spaces: el backup quedó solo en el servidor (si es a propósito, DESTINO=local en backup.conf)."
  fi
  trap - ERR
  ULTIMO_BACKUP="$archivo"
}

# ── Restauración ────────────────────────────────────────────────────────────────────────────────────

# El archivo pedido (nombre o "ultimo"); si no está en el servidor, lo baja de Spaces. $2: db|archivos.
resolver() {
  local pedido="$1" tipo="$2" patron
  if [ "$tipo" = archivos ]; then patron="^$PROYECTO-archivos-[0-9]{8}-[0-9]{4}([0-9]{2})?\.tar\.gz\.enc$"; else patron="^$PROYECTO-[0-9]{8}-[0-9]{4}([0-9]{2})?\.sql\.gz\.enc$"; fi
  if [ "$pedido" = ultimo ]; then
    if [ "$tipo" = archivos ]; then ls -1t "$DIR"/"$PROYECTO"-archivos-*.enc | head -1; else ls -1t "$DIR"/"$PROYECTO"-[0-9]*.sql.gz.enc | head -1; fi
    return
  fi
  # Una ruta que ya existe (el archivo apartado para restaurar) se usa tal cual.
  if [[ "$pedido" == /* ]] && [ -f "$pedido" ]; then echo "$pedido"; return; fi
  pedido=$(basename "$pedido")
  [[ "$pedido" =~ $patron ]] || { echo "Nombre de backup inválido: $pedido" >&2; return 1; }
  [ -f "$DIR/$pedido" ] && { echo "$DIR/$pedido"; return; }
  # Los bajados van aparte: si no, quedarían como "el último" y la limpieza borraría uno real.
  if [ ! -f "$DIR/bajados/$pedido" ] && { [ "$DESTINO" = local ] || ! hay_spaces; }; then
    echo "$pedido no está en el servidor (y no hay Spaces de dónde bajarlo)" >&2; return 1
  fi
  if [ ! -f "$DIR/bajados/$pedido" ]; then
    mkdir -p "$DIR/bajados"
    echo "$(ahora) bajando $pedido de Spaces" >&2
    spaces s3 cp "s3://$SPACES_BUCKET/$PROYECTO/$pedido" "/datos/bajados/$pedido" >&2
  fi
  echo "$DIR/bajados/$pedido"
}

# Aparta el archivo a restaurar: la copia del estado actual que se hace antes y su limpieza no lo pueden tocar.
apartar() {
  mkdir -p "$DIR/restaurando"
  cp "$1" "$DIR/restaurando/$(basename "$1")"
  echo "$DIR/restaurando/$(basename "$1")"
}

psql_prod() { docker compose exec -T "$DB_SERVICIO" psql -v ON_ERROR_STOP=1 -U "$DB_USUARIO" "$@"; }

# Filas de cada tabla según el propio backup (los bloques COPY del dump), ordenadas: "tabla filas".
filas_del_backup() {
  descifrar "$1" | gunzip | awk '/^COPY /{t=$2; n=0; next} t && /^\\\.$/{print t, n; t=""; next} t{n++}' | sort
}

# Las mismas tablas contadas en una base restaurada. $1: lista "tabla filas"; resto: el psql a usar.
filas_restauradas() {
  local lista="$1"; shift
  local sql
  sql=$(awk '{printf "%sSELECT %s, count(*) FROM %s", (NR>1 ? " UNION ALL " : ""), "'"'"'" $1 "'"'"'", $1}' <<< "$lista")
  "$@" -tA -F ' ' -c "$sql" | sort
}

# Restaura el backup en la base pedida y compara las filas de cada tabla. $1 archivo, $2 base, resto: el psql.
restaurar_y_verificar() {
  local archivo="$1" base="$2"; shift 2
  local esperadas reales
  esperadas=$(filas_del_backup "$archivo")
  [ -n "$esperadas" ] || { echo "El backup no trae tablas: $archivo" >&2; return 1; }
  # Una sola transacción y frena ante cualquier error: o entra todo, o nada.
  descifrar "$archivo" | gunzip | "$@" -q --single-transaction -d "$base" >/dev/null
  reales=$(filas_restauradas "$esperadas" "$@" -d "$base")
  if [ "$esperadas" != "$reales" ]; then
    echo "Las filas restauradas no coinciden con las del backup:" >&2
    diff <(echo "$esperadas") <(echo "$reales") >&2 || true
    return 1
  fi
  echo "$(wc -l <<< "$esperadas") tablas, $(awk '{s+=$2} END {print s}' <<< "$esperadas") filas"
}

# Postgres temporal con la misma imagen y los mismos roles que producción (sin ellos, los permisos dan error).
postgres_temporal() {
  local imagen roles
  imagen=$(docker inspect -f '{{.Config.Image}}' "$(docker compose ps -q "$DB_SERVICIO")")
  roles=$(psql_prod -d postgres -tA -c "SELECT format('CREATE ROLE %I NOLOGIN %s;', rolname, CASE WHEN rolbypassrls THEN 'BYPASSRLS' ELSE 'NOBYPASSRLS' END) FROM pg_roles WHERE rolname !~ '^pg_' AND rolname <> current_user")
  docker rm -fv "$PRUEBA" >/dev/null 2>&1 || true
  docker run -d --name "$PRUEBA" -e POSTGRES_USER="$DB_USUARIO" -e POSTGRES_PASSWORD=prueba -e POSTGRES_DB="$DB_NOMBRE" "$imagen" >/dev/null
  for _ in $(seq 1 30); do docker exec "$PRUEBA" pg_isready -U "$DB_USUARIO" -d "$DB_NOMBRE" >/dev/null 2>&1 && break; sleep 2; done
  sleep 2
  [ -z "$roles" ] || docker exec -i "$PRUEBA" psql -v ON_ERROR_STOP=1 -q -U "$DB_USUARIO" -d "$DB_NOMBRE" <<< "$roles"
}

# Que el backup de archivos se pueda descifrar y leer hasta el final, con cada fuente adentro.
probar_archivos() {
  [ -n "$ARCHIVOS" ] || return 0
  local archivo lista f
  archivo=$(resolver "${1:-ultimo}" archivos)
  [ -n "$archivo" ] || { echo "No hay backups de archivos" >&2; return 1; }
  lista=$(descifrar "$archivo" | tar -tzf -)
  for f in $ARCHIVOS; do grep -q "^\./${f%%=*}/" <<< "$lista" || { echo "Al backup de archivos le falta ${f%%=*}" >&2; return 1; }; done
  echo "$(ahora) prueba de archivos OK ($archivo): $(grep -vc '/$' <<< "$lista") archivos"
}

# Parte de la prueba desde Spaces para los proyectos con archivos: baja la última copia de archivos de la lista de
# Spaces ($1), verifica su hash y que se pueda descifrar y leer hasta el final con cada fuente adentro. Usa fallar()
# y la carpeta de bajados ($2) de probar_spaces; la copia bajada se borra apenas se revisa (puede pesar cientos de MB).
probar_archivos_spaces() {
  [ -n "$ARCHIVOS" ] || return 0
  local lista="$1" bajados="$2" nombre esperado real contenido f
  nombre=$(awk '{print $4}' <<< "$lista" | { grep -E "^$PROYECTO-archivos-[0-9]{8}-[0-9]{4}([0-9]{2})?\.tar\.gz\.enc$" || true; } | sort | tail -1)
  [ -n "$nombre" ] || fallar "no hay ningún backup de archivos en Spaces ($PROYECTO/)."
  grep -qF " $nombre.sha256" <<< "$lista" || fallar "$nombre no tiene su hash en Spaces ($nombre.sha256)."
  spaces s3 cp "s3://$SPACES_BUCKET/$PROYECTO/$nombre" "/datos/prueba-spaces/$nombre" >/dev/null 2>&1 || fallar "no se pudo bajar $nombre de Spaces."
  spaces s3 cp "s3://$SPACES_BUCKET/$PROYECTO/$nombre.sha256" "/datos/prueba-spaces/$nombre.sha256" >/dev/null 2>&1 || fallar "no se pudo bajar el hash de $nombre."
  esperado=$(tr -dc '0-9a-f' < "$bajados/$nombre.sha256")
  real=$(sha256sum "$bajados/$nombre" | cut -d' ' -f1)
  [ -n "$esperado" ] && [ "$esperado" = "$real" ] || fallar "el hash de $nombre no coincide con el que se subió (copia dañada)."
  contenido=$(descifrar "$bajados/$nombre" | tar -tzf -) || fallar "$nombre no se puede descifrar o está incompleto."
  for f in $ARCHIVOS; do grep -q "^\./${f%%=*}/" <<< "$contenido" || fallar "al backup de archivos $nombre le falta ${f%%=*}."; done
  rm -f "$bajados/$nombre" "$bajados/$nombre.sha256"
  echo "$(ahora) prueba de archivos OK desde Spaces ($nombre, hash verificado): $(grep -vc '/$' <<< "$contenido") archivos"
}

# La prueba desde Spaces (PRUEBA_DESDE=spaces): baja el último backup de la base, verifica el hash, lo restaura en
# el Postgres temporal y borra todo lo que usó. Cada falla deja su motivo en el registro y avisa por email.
probar_spaces() {
  local bajados="$DIR/prueba-spaces" lista nombre esperado real resultado
  fallar() { avisar_error "La prueba de restauración desde Spaces falló: $1"; exit 1; }
  hay_spaces || fallar "faltan las credenciales de Spaces."
  # Las rutas se fijan ahora: el trap corre al salir del script, cuando las variables locales ya no existen.
  trap "docker rm -fv '$PRUEBA' >/dev/null 2>&1 || true; rm -rf '$bajados'" EXIT
  lista=$(spaces s3 ls "s3://$SPACES_BUCKET/$PROYECTO/" 2>&1) || fallar "Spaces no respondió al listar $PROYECTO/ ($(tail -1 <<< "$lista" | cut -c1-200))."
  nombre=$(awk '{print $4}' <<< "$lista" | { grep -E "^$PROYECTO-[0-9]{8}-[0-9]{4}([0-9]{2})?\.sql\.gz\.enc$" || true; } | sort | tail -1)
  [ -n "$nombre" ] || fallar "no hay ningún backup de la base en Spaces ($PROYECTO/)."
  grep -qF " $nombre.sha256" <<< "$lista" || fallar "$nombre no tiene su hash en Spaces ($nombre.sha256)."
  rm -rf "$bajados" && mkdir -p "$bajados"
  spaces s3 cp "s3://$SPACES_BUCKET/$PROYECTO/$nombre" "/datos/prueba-spaces/$nombre" >/dev/null 2>&1 || fallar "no se pudo bajar $nombre de Spaces."
  spaces s3 cp "s3://$SPACES_BUCKET/$PROYECTO/$nombre.sha256" "/datos/prueba-spaces/$nombre.sha256" >/dev/null 2>&1 || fallar "no se pudo bajar el hash de $nombre."
  esperado=$(tr -dc '0-9a-f' < "$bajados/$nombre.sha256")
  real=$(sha256sum "$bajados/$nombre" | cut -d' ' -f1)
  [ -n "$esperado" ] && [ "$esperado" = "$real" ] || fallar "el hash de $nombre no coincide con el que se subió (copia dañada)."
  descifrar "$bajados/$nombre" | gunzip -t 2>/dev/null || fallar "$nombre no se puede descifrar o está incompleto."
  postgres_temporal
  resultado=$(restaurar_y_verificar "$bajados/$nombre" "$DB_NOMBRE" docker exec -i "$PRUEBA" psql -v ON_ERROR_STOP=1 -U "$DB_USUARIO") \
    || fallar "$nombre bajó bien pero no se pudo restaurar en la base temporal."
  # El Postgres temporal ya no hace falta: se libera antes de bajar los archivos (servidores de poca memoria).
  docker rm -fv "$PRUEBA" >/dev/null 2>&1 || true
  probar_archivos_spaces "$lista" "$bajados"
  echo "$(ahora) prueba de restauración OK desde Spaces ($nombre, hash verificado): $resultado"
}

probar() {
  if [ -z "${1:-}" ] && [ "$PRUEBA_DESDE" = spaces ]; then probar_spaces; return; fi
  local archivo resultado
  archivo=$(resolver "${1:-ultimo}" db)
  trap 'docker rm -fv "$PRUEBA" >/dev/null 2>&1 || true' EXIT
  postgres_temporal
  if resultado=$(restaurar_y_verificar "$archivo" "$DB_NOMBRE" docker exec -i "$PRUEBA" psql -v ON_ERROR_STOP=1 -U "$DB_USUARIO") \
    && { [ -n "${1:-}" ] || probar_archivos; }; then
    echo "$(ahora) prueba de restauración OK ($archivo): $resultado"
  else
    avisar_error "La prueba de restauración falló ($(basename "$archivo"))."
    exit 1
  fi
}

# Corta las conexiones a una base (para renombrarla o borrarla).
desconectar() { psql_prod -d postgres -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$1' AND pid <> pg_backend_pid()" >/dev/null; }

# Espera a que la app vuelva: su healthcheck si tiene, si no, que esté corriendo.
esperar_app() {
  local s id estado
  for s in $SERVICIOS_APP; do
    for _ in $(seq 1 60); do
      id=$(docker compose ps -q "$s")
      estado=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)
      [ "$estado" = healthy ] || [ "$estado" = running ] && break
      sleep 3
    done
    [ "$estado" = healthy ] || [ "$estado" = running ] || { echo "ATENCIÓN: $s no quedó andando después de 3 minutos" >&2; return 1; }
  done
}

restaurar() {
  local pedido="${1:?Uso: restaurar ARCHIVO|ultimo --ensayo|--confirmar}" modo="${2:-}"
  [ "$modo" = --ensayo ] || [ "$modo" = --confirmar ] || { echo "Falta --ensayo (prueba sin tocar nada) o --confirmar (restauración real)" >&2; exit 1; }
  local archivo resultado
  archivo=$(apartar "$(resolver "$pedido" db)")
  echo "$(ahora) restaurar $(basename "$archivo") ($modo)"

  # 1. El archivo, probado aparte antes de tocar producción.
  probar "$archivo"
  trap - EXIT
  docker rm -fv "$PRUEBA" >/dev/null 2>&1 || true

  if [ "$modo" = --ensayo ]; then
    # 2. En el Postgres de producción, en una base aparte que se borra: roles y permisos reales.
    psql_prod -d postgres -q -c "DROP DATABASE IF EXISTS ${DB_NOMBRE}_ensayo" -c "CREATE DATABASE ${DB_NOMBRE}_ensayo"
    trap 'psql_prod -d postgres -q -c "DROP DATABASE IF EXISTS ${DB_NOMBRE}_ensayo" || true' EXIT
    resultado=$(restaurar_y_verificar "$archivo" "${DB_NOMBRE}_ensayo" psql_prod)
    echo "$(ahora) ensayo de restauración OK en producción: $resultado (la base de ensayo se borra; la real no se tocó)"
    return
  fi

  # 2. Un backup del estado actual (por si hay que volver a esto).
  backup
  echo "$(ahora) copia del estado actual: $ULTIMO_BACKUP"

  # 3. Sin la app, nadie escribe mientras tanto.
  local antes="${DB_NOMBRE}_antes_$(TZ=America/Argentina/Buenos_Aires date +%Y%m%d_%H%M)"
  # shellcheck disable=SC2086
  docker compose stop $SERVICIOS_APP
  # shellcheck disable=SC2086
  trap 'echo "ATENCIÓN: la restauración se cortó; la base actual no se cambió. Levantando la app." >&2; docker compose up -d $SERVICIOS_APP' ERR

  # 4. En una base nueva, verificada; recién después se cambia por la actual (que queda guardada).
  psql_prod -d postgres -q -c "DROP DATABASE IF EXISTS ${DB_NOMBRE}_restaurada" -c "CREATE DATABASE ${DB_NOMBRE}_restaurada"
  resultado=$(restaurar_y_verificar "$archivo" "${DB_NOMBRE}_restaurada" psql_prod)
  echo "$(ahora) base restaurada y verificada: $resultado"
  desconectar "$DB_NOMBRE"
  psql_prod -d postgres -q -c "ALTER DATABASE $DB_NOMBRE RENAME TO $antes" -c "ALTER DATABASE ${DB_NOMBRE}_restaurada RENAME TO $DB_NOMBRE"
  trap - ERR

  # shellcheck disable=SC2086
  docker compose up -d $SERVICIOS_APP
  esperar_app
  rm -f "$archivo"
  echo "$(ahora) RESTAURADO $(basename "$archivo"). La base anterior quedó como $antes (para volver: volver $antes --confirmar)"
}

volver() {
  local base="${1:?Uso: volver ${DB_NOMBRE}_antes_AAAAMMDD_HHMM --confirmar}"
  [ "${2:-}" = --confirmar ] || { echo "Falta --confirmar" >&2; exit 1; }
  [[ "$base" =~ ^${DB_NOMBRE}_antes_[0-9]{8}_[0-9]{4}$ ]] || { echo "Base inválida: $base" >&2; exit 1; }
  local descartada="${DB_NOMBRE}_descartada_$(TZ=America/Argentina/Buenos_Aires date +%Y%m%d_%H%M)"
  # shellcheck disable=SC2086
  docker compose stop $SERVICIOS_APP
  # shellcheck disable=SC2086
  trap 'docker compose up -d $SERVICIOS_APP' ERR
  desconectar "$DB_NOMBRE"
  psql_prod -d postgres -q -c "ALTER DATABASE $DB_NOMBRE RENAME TO $descartada" -c "ALTER DATABASE $base RENAME TO $DB_NOMBRE"
  trap - ERR
  # shellcheck disable=SC2086
  docker compose up -d $SERVICIOS_APP
  esperar_app
  echo "$(ahora) VUELTA ATRÁS: $base es otra vez la base actual; la restaurada quedó como $descartada"
}

bases() { psql_prod -d postgres -tA -c "SELECT datname FROM pg_database WHERE datname LIKE '${DB_NOMBRE}\_%' ORDER BY datname"; }

restaurar_archivos() {
  local pedido="${1:?Uso: restaurar-archivos ARCHIVO|ultimo --confirmar}"
  [ "${2:-}" = --confirmar ] || { echo "Falta --confirmar" >&2; exit 1; }
  [ -n "$ARCHIVOS" ] || { echo "Este proyecto no guarda archivos" >&2; exit 1; }
  local archivo
  archivo=$(apartar "$(resolver "$pedido" archivos)")
  probar_archivos "$archivo"
  # Los de ahora, guardados antes de pisarlos (aunque no hayan cambiado desde el último backup).
  backup_archivos forzar
  # shellcheck disable=SC2086
  docker compose stop $SERVICIOS_APP
  # shellcheck disable=SC2086
  trap 'echo "ATENCIÓN: la restauración de archivos se cortó. Levantando la app." >&2; docker compose up -d $SERVICIOS_APP' ERR
  local f
  for f in $ARCHIVOS; do con_archivos rw find "/fuentes/${f%%=*}" -mindepth 1 -delete; done
  descifrar "$archivo" | con_archivos rw tar -C /fuentes -xzf -
  trap - ERR
  # shellcheck disable=SC2086
  docker compose up -d $SERVICIOS_APP
  esperar_app
  rm -f "$DIR/archivos.huella" "$archivo"
  echo "$(ahora) ARCHIVOS RESTAURADOS desde $(basename "$archivo"). Los anteriores quedaron en el último backup de archivos."
}

instalar() {
  mkdir -p /opt/scripts
  install -m 700 "$AQUI/$NOMBRE.sh" "/opt/scripts/$PROYECTO-backup.sh"
  install -m 600 "$CONF" "/opt/scripts/$PROYECTO-backup.conf"
  # El registro lo lee la pestaña Servidor del panel (montado de solo lectura): tiene que ser un archivo.
  [ -d "/var/log/$PROYECTO-backup.log" ] && rmdir "/var/log/$PROYECTO-backup.log"
  touch "/var/log/$PROYECTO-backup.log"
  cat > "/etc/cron.d/$PROYECTO-backup" <<CRON
# Backup diario completo y cifrado (03:30, hora de Buenos Aires) y prueba de restauración mensual.
CRON_TZ=America/Argentina/Buenos_Aires
30 3 * * * root /opt/scripts/$PROYECTO-backup.sh backup >> /var/log/$PROYECTO-backup.log 2>&1
$PRUEBA_CRON root /opt/scripts/$PROYECTO-backup.sh probar >> /var/log/$PROYECTO-backup.log 2>&1
CRON
  echo "Backups de $PROYECTO instalados en /opt/scripts y programados en /etc/cron.d/$PROYECTO-backup"
}

comando="${1:-backup}"
shift || true
case "$comando" in
  backup|probar|restaurar|volver|bases|instalar) "$comando" "$@" ;;
  restaurar-archivos) restaurar_archivos "$@" ;;
  *) echo "Comando desconocido: $comando (backup, probar, restaurar, volver, bases, restaurar-archivos, instalar)" >&2; exit 1 ;;
esac
