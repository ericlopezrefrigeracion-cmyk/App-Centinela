#!/usr/bin/env bash
# Pruebas del backup.sh común (ESTANDARES E6; fuente única: Proyectos/plantillas/backup). Se copia tal cual al lado
# del backup.sh de cada proyecto y corre en su CI: `sudo bash <carpeta>/backup.test.sh` (sudo porque el script
# guarda en /var/backups). Sin servidor ni Spaces: un `docker` de mentira simula el bucket (una carpeta), el
# pg_dump, el Postgres temporal y los contenedores de archivos; openssl, gzip y tar son los reales.
#
#   1. La copia es idéntica a la plantilla (su sha256 tiene que ser HUELLA_PLANTILLA). Si se mejora el script, se
#      mejora en la plantilla, se pone acá la huella nueva y se copian los dos a todos los proyectos el mismo día.
#   2. Retención de archivos en Spaces: cuenta solo las copias .enc (no sus .sha256), deja las 14 últimas, borra
#      cada copia vieja con su hash y nunca toca las copias de la base.
#   3. La prueba desde Spaces restaura la base y también baja y verifica la última copia de archivos; si esa copia
#      está dañada o no tiene su hash, falla con el motivo.
set -uo pipefail

HUELLA_PLANTILLA=011f4800c2c88614ab85cfa105b4ce43c7cdc047c3ceb3f16f05779ab444236e

AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PROYECTO=pruebaplantilla
DIR=/var/backups/$PROYECTO
FALLAS=0
ok() { echo "✓ $1"; }
mal() { echo "✗ $1" >&2; FALLAS=$((FALLAS + 1)); }

# ── 1. Igual a la plantilla ──────────────────────────────────────────────────────────────────────────
real=$(sha256sum "$AQUI/backup.sh" | cut -d' ' -f1)
if [ "$real" = "$HUELLA_PLANTILLA" ]; then
  ok "backup.sh es la copia de la plantilla"
else
  mal "backup.sh no es igual a la plantilla (Proyectos/plantillas/backup): sha256 $real, se esperaba $HUELLA_PLANTILLA. Lo propio del proyecto va en backup.conf."
fi

if [ "$(id -u)" != 0 ]; then echo "Las pruebas de comportamiento necesitan root (el script guarda en /var/backups): sudo bash $0" >&2; exit 1; fi

# ── Entorno de mentira ───────────────────────────────────────────────────────────────────────────────
T=$(mktemp -d)
trap 'rm -rf "$T" "$DIR"' EXIT
export FALSO="$T/falso"
mkdir -p "$FALSO/bin" "$FALSO/bucket/$PROYECTO" "$FALSO/fuentes/uploads" "$T/app"
cp "$AQUI/backup.sh" "$T/app/backup.sh"
cat > "$T/app/backup.conf" <<CONF
PROYECTO=$PROYECTO
CARPETA=$T/app
ENV_ARCHIVOS=/dev/null
DESTINO=spaces
COPIAS_LOCALES=7
PRUEBA_DESDE=spaces
DB_SERVICIO=postgres
DB_USUARIO=prueba
DB_NOMBRE=prueba
SERVICIOS_APP="api"
ARCHIVOS="uploads=vol:prueba_uploads"
AVISO_DESDE="Backups <prueba@ejemplo.com>"
AVISO_PARA="prueba@ejemplo.com"
CONF
echo "foto de prueba" > "$FALSO/fuentes/uploads/foto.jpg"
printf 'CREATE TABLE public.a (id integer);\nCOPY public.a (id) FROM stdin;\n1\n2\n\\.\nCOPY public.b (id) FROM stdin;\n7\n\\.\n' > "$FALSO/dump.sql"
printf 'public.a 2\npublic.b 1\n' > "$FALSO/filas"

cat > "$FALSO/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
# docker de mentira para backup.test.sh: el bucket es $FALSO/bucket/<proyecto>/.
set -uo pipefail
F="$FALSO"
echo "$*" >> "$F/llamadas"
traducir() { # s3://bucket/proyecto/nombre → carpeta del bucket; /datos/x → la carpeta montada en /datos.
  case "$1" in
    s3://*) local r="${1#s3://}"; echo "$F/bucket/${r#*/}" ;;
    /datos/*) echo "$DATOS/${1#/datos/}" ;;
    *) echo "$1" ;;
  esac
}
aws() {
  shift # s3
  local op="$1"; shift
  local a=()
  while [ $# -gt 0 ]; do
    case "$1" in --endpoint-url) shift 2 ;; --only-show-errors) shift ;; *) a+=("$1"); shift ;; esac
  done
  case "$op" in
    ls) local d f; d=$(traducir "${a[0]}")
        for f in "$d"*; do [ -f "$f" ] && printf '2026-12-09 03:30:00 %10d %s\n' "$(stat -c %s "$f")" "$(basename "$f")"; done; return 0 ;;
    cp) local o d; o=$(traducir "${a[0]}"); d=$(traducir "${a[1]}")
        [ -f "$o" ] || { echo "no existe $o" >&2; return 1; }
        mkdir -p "$(dirname "$d")" && cp "$o" "$d" ;;
    rm) local o; o=$(traducir "${a[0]}"); [ -f "$o" ] || return 1; rm -f "$o"; basename "$o" >> "$F/borrados" ;;
  esac
}
if [ "$1" = compose ]; then
  shift
  case "$1" in
    exec) shift; [ "$1" = -T ] && shift; shift
          case "$1" in pg_dump) cat "$F/dump.sql" ;; *) echo "" ;; esac ;;
    ps) echo idpostgres ;;
  esac
  exit 0
fi
case "$1" in
  inspect) echo postgres:16-alpine ;;
  rm) ;;
  exec) shift; [ "$1" = -i ] && shift; shift
        case "$1" in
          psql) sql=""; prev=""
                for x in "$@"; do [ "$prev" = -c ] && sql="$x"; prev="$x"; done
                if [ -z "$sql" ]; then cat > /dev/null; exit 0; fi
                grep -oE 'FROM [^ ]+' <<< "$sql" | while read -r _ t; do awk -v t="$t" '$1 == t' "$F/filas"; done ;;
        esac ;;
  run) shift; DATOS=""; imagen=""
       while [ $# -gt 0 ]; do
         case "$1" in
           --rm|-i|-d) shift ;;
           --name|-e) shift 2 ;;
           -v) case "$2" in *:/datos) DATOS="${2%:/datos}" ;; esac; shift 2 ;;
           *) imagen="$1"; shift; break ;;
         esac
       done
       case "$imagen" in
         amazon/aws-cli:*) aws "$@" ;;
         alpine:*) case "$1" in
                     sh) echo "huella-$(cat "$F/fuentes/uploads/"* | sha256sum | cut -c1-16)" ;;
                     tar) tar -C "$F/fuentes" -czf - . ;;
                   esac ;;
       esac ;;
esac
DOCKER
chmod +x "$FALSO/bin/docker"
export PATH="$FALSO/bin:$PATH"
export BACKUP_PASSPHRASE=frase-de-prueba SPACES_KEY=clave SPACES_SECRET=secreto SPACES_BUCKET=bucket-prueba

B="$FALSO/bucket/$PROYECTO"
correr() { bash "$T/app/backup.sh" "$@" < /dev/null > "$T/salida" 2>&1; }
contar() { find "$B" -maxdepth 1 -name "$1" | wc -l | tr -d ' '; }
copia_vieja() { # nombre [sin-hash]: una copia de archivos vieja en el bucket, con su hash salvo que se pida sin.
  echo "copia $1" > "$B/$1"
  [ "${2:-}" = sin-hash ] || sha256sum "$B/$1" | cut -d' ' -f1 > "$B/$1.sha256"
}
reiniciar() { rm -rf "$DIR" "$B" "$FALSO/borrados"; mkdir -p "$B"; }

# ── 2. Retención de archivos en Spaces ───────────────────────────────────────────────────────────────
# a) 7 copias con su hash (lo que dejaba el error viejo): con la nueva quedan 8, no se borra nada.
reiniciar
for d in 01 02 03 04 05 06 07; do copia_vieja "$PROYECTO-archivos-202611${d}-033000.tar.gz.enc"; done
echo "copia base" > "$B/$PROYECTO-20261101-033000.sql.gz.enc"
if correr backup forzar; then
  [ "$(contar "$PROYECTO-archivos-*.enc")" = 8 ] && [ "$(contar "$PROYECTO-archivos-*.enc.sha256")" = 8 ] && [ ! -s "$FALSO/borrados" ] \
    && ok "retención: 7 copias + 1 nueva = 8, no borra ninguna (antes los .sha256 contaban como copias)" \
    || mal "retención con 7 copias: quedaron $(contar "$PROYECTO-archivos-*.enc") copias y se borró: $(tr '\n' ' ' < "$FALSO/borrados" 2>/dev/null)"
else mal "el backup falló: $(tail -3 "$T/salida")"; fi

# b) 20 copias (las 3 más viejas sin hash, de antes del 08/12): quedan las 14 más nuevas; cada vieja se va con su hash.
reiniciar
for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 20; do
  if [ "$d" -le 03 ]; then copia_vieja "$PROYECTO-archivos-202611${d}-033000.tar.gz.enc" sin-hash
  else copia_vieja "$PROYECTO-archivos-202611${d}-033000.tar.gz.enc"; fi
done
for d in 01 02 03; do echo "copia base" > "$B/$PROYECTO-202611${d}-033000.sql.gz.enc"; done
if correr backup forzar; then
  quedan=$(find "$B" -maxdepth 1 -name "$PROYECTO-archivos-*.enc" -printf '%f\n' | sort | head -1)
  if [ "$(contar "$PROYECTO-archivos-*.enc")" = 14 ] && [ "$(contar "$PROYECTO-archivos-*.enc.sha256")" = 14 ] \
    && [ "$quedan" = "$PROYECTO-archivos-20261108-033000.tar.gz.enc" ] && [ "$(contar "$PROYECTO-2026*.sql.gz.enc")" = 4 ] \
    && ! grep -q '\.sql\.gz\.enc' "$FALSO/borrados"; then
    ok "retención: de 21 copias quedan las 14 más nuevas con su hash; las de la base, todas"
  else
    mal "retención con 21 copias: $(contar "$PROYECTO-archivos-*.enc") copias, $(contar "$PROYECTO-archivos-*.enc.sha256") hashes, la más vieja $quedan, borrados: $(tr '\n' ' ' < "$FALSO/borrados")"
  fi
else mal "el backup falló: $(tail -3 "$T/salida")"; fi

# ── 3. Prueba desde Spaces con archivos ──────────────────────────────────────────────────────────────
reiniciar
if correr backup && correr probar; then
  grep -q "prueba de archivos OK desde Spaces ($PROYECTO-archivos-.*hash verificado): 1 archivos" "$T/salida" \
    && grep -q "prueba de restauración OK desde Spaces ($PROYECTO-.*hash verificado): 2 tablas, 3 filas" "$T/salida" \
    && ok "la prueba desde Spaces restaura la base y verifica la copia de archivos bajada" \
    || mal "la prueba desde Spaces no informó lo esperado: $(cat "$T/salida")"
  [ -z "$(ls -A "$DIR/prueba-spaces" 2>/dev/null)" ] && ok "la prueba borra lo que bajó" || mal "la prueba dejó archivos en $DIR/prueba-spaces"
else mal "backup + prueba fallaron: $(tail -5 "$T/salida")"; fi

# La copia de archivos dañada en Spaces: la prueba falla y dice por qué.
for f in "$B/$PROYECTO"-archivos-*.tar.gz.enc; do echo "basura" >> "$f"; done
if correr probar; then mal "la prueba pasó con la copia de archivos dañada"
else grep -q "no coincide con el que se subió" "$T/salida" && ok "una copia de archivos dañada hace fallar la prueba" || mal "falló sin el motivo esperado: $(tail -2 "$T/salida")"; fi

# La última copia de archivos sin su hash: la prueba falla y dice por qué.
reiniciar
correr backup >/dev/null; rm -f "$B/$PROYECTO"-archivos-*.sha256
if correr probar; then mal "la prueba pasó con la copia de archivos sin hash"
else grep -q "no tiene su hash en Spaces" "$T/salida" && ok "una copia de archivos sin hash hace fallar la prueba" || mal "falló sin el motivo esperado: $(tail -2 "$T/salida")"; fi

echo
[ "$FALLAS" = 0 ] && echo "backup.sh: todas las pruebas OK" || { echo "backup.sh: $FALLAS pruebas fallaron" >&2; exit 1; }
