#!/usr/bin/env bash
# Monitoreo del VPS de Centinela (ESTANDARES.md E3; copia del de Web-AltoqueAds). Lo instala cada deploy
# (deploy/desplegar.sh). Desde el 04/12/2026 Centinela tiene API y base propias (registros de la landing, superadmin):
#   instalar      se copia a /opt/scripts (fuera de lo que reemplaza el deploy) y programa el cron.
#   revisar       cada 5 minutos: la API responde con la base (si no, o si Docker la marca "unhealthy", dos
#                 veces seguidas → reinicia la API, y si sigue mal, los contenedores), disco, swap y el backup
#                 del día; una vez por día, los días que le quedan al certificado. Deja además la foto del
#                 host en $DIR_ESTADO/servidor.json para la pestaña Servidor del panel (la API no ve el host).
#   probar-aviso  manda un email de prueba a la dirección de alertas y muestra la respuesta de Resend.
# Avisa por email (Resend, la clave de Integraciones o la del .env) solo cuando algo cambia de estado: una vez al caer y una vez al
# volver. El chequeo desde afuera (si se cae el servidor entero) lo hace el VPS del Mayorista: la página y el
# certificado de clientes.telemet.com.ar (tabla de vigilancia cruzada de ESTANDARES.md).
set -uo pipefail
DIR_ESTADO=/var/lib/centinela-monitor
REGISTRO=/var/log/centinela-monitor.log
DESTINO=ericlopezrefrigeracion@gmail.com
REMITENTE="Monitoreo Centinela <martin@altoque.pro>"
ahora() { TZ=America/Argentina/Buenos_Aires date '+%Y-%m-%d %H:%M:%S'; }

instalar() {
  install -m 700 "$(readlink -f "$0")" /opt/scripts/centinela-monitor.sh
  mkdir -p "$DIR_ESTADO"
  touch "$REGISTRO"
  cat > /etc/cron.d/centinela-monitor <<'CRON'
# Monitoreo de Centinela (hora de Buenos Aires). Lo instala deploy/monitor.sh.
CRON_TZ=America/Argentina/Buenos_Aires
*/5 * * * * root /opt/scripts/centinela-monitor.sh revisar >> /var/log/centinela-monitor.log 2>&1
CRON
  # El registro no crece sin límite.
  cat > /etc/logrotate.d/centinela-monitor <<'ROT'
/var/log/centinela-monitor.log {
  monthly
  rotate 6
  compress
  missingok
  notifempty
}
ROT
  # La foto del host, enseguida (la pestaña Servidor la lee).
  foto_servidor || true
  echo "Monitoreo instalado (/opt/scripts/centinela-monitor.sh, cada 5 minutos)"
}

# La de Integraciones (el deploy la copia a /opt/scripts/centinela-resend.env) manda sobre la del .env.
clave_resend() { cat /opt/centinela/.env /opt/scripts/centinela-resend.env 2>/dev/null | sed -n 's/^RESEND_API_KEY=//p' | tail -1 | tr -d "\"'\r"; }

# Manda el email y devuelve la respuesta de Resend ({"id":…} si salió, {"statusCode":…,"message":…} si no).
enviar() {
  local asunto="$1" texto="$2" clave
  clave=$(clave_resend)
  [ -n "$clave" ] || { echo '{"error":"falta RESEND_API_KEY (Integraciones o /opt/centinela/.env)"}'; return 1; }
  texto="$texto

Servidor: $(hostname) (137.184.10.166). Registro: $REGISTRO"
  # El JSON lo arma python (como el Mayorista): comillas, barras y saltos de línea quedan bien escapados.
  curl -sS -m 20 https://api.resend.com/emails -H "Authorization: Bearer $clave" -H 'Content-Type: application/json' \
    -d "$(ASUNTO="$asunto" TEXTO="$texto" DE="$REMITENTE" PARA="$DESTINO" python3 -c 'import json,os; print(json.dumps({"from":os.environ["DE"],"to":[os.environ["PARA"]],"subject":os.environ["ASUNTO"],"text":os.environ["TEXTO"]}))')"
}

avisar() {
  local asunto="$1" texto="$2" respuesta
  echo "$(ahora) AVISO: $asunto — $texto"
  respuesta=$(enviar "$asunto" "$texto" 2>&1)
  # Resend no falla con un código HTTP de error en todos los casos: se mira que haya devuelto un id.
  if ! grep -q '"id"' <<< "$respuesta"; then echo "$(ahora) no se pudo mandar el aviso por email: $respuesta"; fi
}

probar_aviso() {
  local respuesta
  respuesta=$(enviar "Centinela: prueba del monitoreo" "Email de prueba del monitoreo de Centinela ($(ahora)). Si te llegó, los avisos funcionan.")
  echo "$(ahora) prueba de aviso a $DESTINO: $respuesta"
  grep -q '"id"' <<< "$respuesta"
}

# Cambio de estado: avisa una vez al caer y una vez al volver.
estado() {
  local clave="$1" nuevo="$2" asunto_mal="$3" asunto_bien="$4" detalle="$5" previo
  previo=$(cat "$DIR_ESTADO/$clave" 2>/dev/null || echo bien)
  if [ "$nuevo" != "$previo" ]; then
    if [ "$nuevo" = mal ]; then avisar "$asunto_mal" "$detalle"; else avisar "$asunto_bien" "$detalle"; fi
  fi
  echo "$nuevo" > "$DIR_ESTADO/$clave"
}

# Días que le quedan al certificado (vacío si no se puede leer).
dias_ssl() {
  local vence
  # El certificado vive en el volumen de certbot (lo lee el contenedor nginx), no en el host.
  vence=$(cd /opt/centinela && docker compose exec -T nginx cat /etc/letsencrypt/live/clientes.telemet.com.ar/fullchain.pem 2>/dev/null | openssl x509 -enddate -noout 2>/dev/null | cut -d= -f2)
  [ -n "$vence" ] && echo $(( ($(date -d "$vence" +%s) - $(date +%s)) / 86400 ))
}

# Lo del host que la API no puede ver desde su contenedor (pestaña Servidor del superadmin, ESTANDARES D3): certificado,
# actualizaciones pendientes (las de seguridad aparte), si pide reiniciar, IPs bloqueadas por fail2ban, la swap y los
# backups (último, último subido a Spaces, cuántas copias y cuánto ocupan, última prueba de restauración y si salió bien, del registro del
# backup). La API lo lee montado solo lectura (docker-compose.yml). Las actualizaciones se cuentan una vez por hora (apt
# es pesado para un servidor de 512 MB); el resto, cada 5 minutos. Solo números, fechas ISO y true/false: nada que escapar.
foto_servidor() {
  mkdir -p "$DIR_ESTADO"
  local archivo="$DIR_ESTADO/servidor.json" pend="$DIR_ESTADO/actualizaciones" ssl reinicio baneadas swap swap_total total seguridad
  local log_backup=/var/log/centinela-backup.log backup_ultimo spaces_ultimo prueba_linea prueba_ultima prueba_ok prueba_origen copias backup_mb
  if [ ! -f "$pend" ] || [ -n "$(find "$pend" -mmin +60)" ]; then
    local lista
    lista=$(apt list --upgradable 2>/dev/null | tail -n +2)
    total=$(grep -c . <<< "$lista" || true)
    seguridad=$(grep -c -- '-security' <<< "$lista" || true)
    echo "$total $seguridad" > "$pend"
  fi
  read -r total seguridad < "$pend"
  ssl=$(dias_ssl); reinicio=false; [ -f /var/run/reboot-required ] && reinicio=true
  baneadas=$(fail2ban-client status sshd 2>/dev/null | awk -F: '/Currently banned/ {gsub(/[ 	]/,"",$2); print $2}')
  swap=$(free -m | awk '/Swap/ {print $3}'); swap_total=$(free -m | awk '/Swap/ {print $2}')
  # "<fecha ISO> backup: <archivo> (<tamaño>)" y "<fecha ISO> prueba de restauración OK (…)" / "ERROR: La prueba de restauración falló".
  backup_ultimo=$(grep -E '^[0-9T:+-]+ backup: ' "$log_backup" 2>/dev/null | tail -1 | cut -d' ' -f1)
  # Subido a Spaces: la línea del backup sin "solo en el servidor" (backup.sh la escribe después de subirlo).
  spaces_ultimo=$(grep -E '^[0-9T:+-]+ backup: ' "$log_backup" 2>/dev/null | grep -v 'solo en el servidor' | tail -1 | cut -d' ' -f1)
  prueba_linea=$(grep -E '^[0-9T:+-]+ (prueba de restauración OK|ERROR: La prueba de restauración)' "$log_backup" 2>/dev/null | tail -1)
  prueba_ultima=$(cut -d' ' -f1 <<< "$prueba_linea"); prueba_ok=null; prueba_origen=
  # De dónde salió la copia probada: Spaces (la prueba nueva lo dice en su línea) o el disco del servidor.
  if [ -n "$prueba_linea" ]; then if grep -q 'desde Spaces' <<< "$prueba_linea"; then prueba_origen=spaces; else prueba_origen=local; fi; fi
  if [ -n "$prueba_linea" ]; then if grep -q 'OK' <<< "$prueba_linea"; then prueba_ok=true; else prueba_ok=false; fi; fi
  copias=$(ls /var/backups/centinela/centinela-[0-9]*.sql.gz.enc 2>/dev/null | wc -l)
  backup_mb=$(du -sm /var/backups/centinela 2>/dev/null | cut -f1)
  q() { [ -n "$1" ] && printf '"%s"' "$1" || printf null; }
  printf '{"instante":"%s","sslDias":%s,"actualizaciones":%s,"actualizacionesSeguridad":%s,"reinicioPendiente":%s,"ipsBloqueadas":%s,"swapUsadaMb":%s,"swapTotalMb":%s,"backupUltimo":%s,"spacesUltimo":%s,"backupCopias":%s,"backupMb":%s,"pruebaUltima":%s,"pruebaOk":%s,"pruebaOrigen":%s}\n' \
    "$(date -Is)" "${ssl:-null}" "${total:-null}" "${seguridad:-null}" "$reinicio" "${baneadas:-null}" "${swap:-null}" "${swap_total:-null}" \
    "$(q "$backup_ultimo")" "$(q "$spaces_ultimo")" "${copias:-0}" "${backup_mb:-null}" "$(q "$prueba_ultima")" "$prueba_ok" "$(q "$prueba_origen")" > "$archivo.nuevo"
  chmod 644 "$archivo.nuevo" && mv "$archivo.nuevo" "$archivo"
}

revisar() {
  mkdir -p "$DIR_ESTADO"
  # Actualización mensual en curso (ESTANDARES.md A12): reinicia Docker o el servidor a propósito; no se toca nada
  # (ella misma verifica y avisa).
  flock -n /run/actualizacion-mensual.lock true 2>/dev/null || return 0
  # API con la base, y el estado que le da el HEALTHCHECK de la imagen.
  local salud
  salud=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' centinela-api-1 2>/dev/null || echo ausente)
  if [ "$salud" != unhealthy ] && curl -fsS -m 10 http://127.0.0.1:4100/api/salud | grep -q '"db":true'; then
    rm -f "$DIR_ESTADO/fallas_api"
    estado api bien "Centinela no responde" "Centinela volvió a responder" "La API responde con la base."
  else
    fallas=$(( $(cat "$DIR_ESTADO/fallas_api" 2>/dev/null || echo 0) + 1 ))
    echo "$fallas" > "$DIR_ESTADO/fallas_api"
    if [ "$fallas" -ge 2 ]; then
      echo "$(ahora) la API no responde (estado: $salud, $fallas veces): la reinicio"
      if [ "$fallas" -ge 4 ]; then
        (cd /opt/centinela && docker compose up -d >/dev/null 2>&1) || true
      else
        (cd /opt/centinela && docker compose restart api >/dev/null 2>&1) || true
      fi
      estado api mal "Centinela no responde" "Centinela volvió a responder" "La API no respondió en dos chequeos seguidos (estado de Docker: $salud); se reinició."
    fi
  fi
  # Disco (9 GB) y memoria (512 MB + 2 GB de swap).
  uso=$(df --output=pcent / | tail -1 | tr -dc '0-9')
  if [ "${uso:-0}" -ge 85 ]; then estado disco mal "Centinela: disco casi lleno" "Centinela: disco en orden" "El disco está al $uso %."; else estado disco bien "" "Centinela: disco en orden" "El disco está al $uso %."; fi
  swap=$(free -m | awk '/Swap/ {print $3}')
  if [ "${swap:-0}" -ge 1500 ]; then estado memoria mal "Centinela: se quedó sin memoria" "Centinela: memoria en orden" "Usa $swap MB de swap."; else estado memoria bien "" "Centinela: memoria en orden" "Usa $swap MB de swap."; fi
  # Backup diario (03:30) y certificado: una vez por día, a las 9.
  hora=$(TZ=America/Argentina/Buenos_Aires date +%H%M)
  if [ "$hora" -ge 900 ] && [ "$hora" -lt 905 ]; then
    ultimo=$(ls -t /var/backups/centinela/centinela-[0-9]*.sql.gz.enc 2>/dev/null | head -1)
    if [ -n "$ultimo" ] && [ -z "$(find "$ultimo" -mmin +1800)" ]; then
      estado backup bien "" "Centinela: backup en orden" "Último backup: $(basename "$ultimo")."
    else
      estado backup mal "Centinela: falta el backup diario" "Centinela: backup en orden" "El último backup es ${ultimo:-inexistente}. Ver /var/log/centinela-backup.log."
    fi
    dias=$(dias_ssl)
    if [ -n "$dias" ]; then
      if [ "$dias" -lt 20 ]; then estado ssl mal "Centinela: el certificado SSL vence pronto" "Centinela: certificado renovado" "Le quedan $dias días y no se renovó solo."; else estado ssl bien "" "Centinela: certificado renovado" "Le quedan $dias días."; fi
    fi
  fi
  foto_servidor || echo "$(ahora) no se pudo armar la foto del servidor"
}

case "${1:-}" in
  instalar) instalar ;;
  revisar) revisar ;;
  aviso) avisar "$2" "$3" ;;  # lo usa la actualización mensual (deploy/actualizacion-mensual.sh, A12)
  probar-aviso) probar_aviso ;;
  *) echo "Uso: $0 instalar|revisar|aviso ASUNTO TEXTO|probar-aviso" >&2; exit 1 ;;
esac
