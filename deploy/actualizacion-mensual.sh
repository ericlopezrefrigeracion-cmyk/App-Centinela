#!/usr/bin/env bash
# Actualización mensual completa del servidor (ESTANDARES.md A12). Script COMÚN: la misma copia, sin cambios,
# en los 6 proyectos (deploy/actualizacion-mensual.sh). Lo propio de cada servidor (cuándo, cómo se detecta
# su deploy, cómo avisa y qué salud mira) va en /etc/actualizacion-mensual.conf, que escribe su
# deploy/servidor.sh. Nada de esto se hace a mano en el VPS.
#
# unattended-upgrades (A8) instala solo lo de seguridad. Esto instala el resto una vez por mes, de madrugada:
# noble-updates (apparmor, cloud-init, kernels nuevos, etc.) y Docker de su repositorio oficial.
#
#   instalar   (lo llama servidor.sh en cada deploy) se copia a /opt/scripts e instala el timer de systemd
#              (Persistent=true, RandomizedDelaySec=10min), el servicio que verifica después de un reinicio y
#              la rotación del registro. Idempotente. La primera vez en un servidor programa además una
#              corrida única para la próxima madrugada (si no, podría pasar un mes sin actualizar).
#   esperar    (lo llama servidor.sh al empezar cada deploy) si la actualización está corriendo, el deploy
#              espera a que termine (hasta 40 minutos); si el servidor se está reiniciando por ella, se corta.
#   ejecutar   (lo corre el timer) solo dentro de su horario de madrugada; si hay un deploy en curso o apt
#              ocupado espera hasta 30 minutos y, si sigue, la pasa a la noche siguiente y avisa.
#              apt-get update + "apt-get upgrade --with-new-pkgs" (nunca quita paquetes; conserva las
#              configuraciones modificadas: --force-confdef --force-confold y UCF_FORCE_CONFFOLD) y, si
#              instaló bien, "apt-get clean" (los .deb descargados ya no hacen falta). Después
#              verifica: Docker, los contenedores que estaban corriendo antes (corriendo y, si tienen
#              HEALTHCHECK, "healthy") y la salud HTTP del proyecto. Si queda /var/run/reboot-required,
#              reinicia y la verificación se repite al arrancar (verificar-tras-reinicio).
#   --simular  lista lo que instalaría, sin instalar nada (hace apt-get update para que la lista sea real).
#   verificar  solo la verificación, sin actualizar (para probar la configuración de salud).
#
# Si algo falla: intenta levantar los contenedores que estaban corriendo y, falle o no, avisa por email con
# el mismo camino que los avisos del monitor del servidor (AVISO en la configuración; E3). Registro:
# /var/log/actualizacion-mensual.log (rota con logrotate).
set -uo pipefail

CONF=/etc/actualizacion-mensual.conf
INSTALADO=/opt/scripts/actualizacion-mensual.sh
DIR_ESTADO=/var/lib/actualizacion-mensual
MARCA_REINICIO=$DIR_ESTADO/verificar-tras-reinicio
REGISTRO=/var/log/actualizacion-mensual.log
# Lo toma la actualización mientras trabaja: el deploy (servidor.sh) espera y el monitor no reinicia nada.
CANDADO=/run/actualizacion-mensual.lock
INSTANCIA=/run/actualizacion-mensual.instancia
ESPERA_OCUPADO=1800   # deploy en curso o apt ocupado: hasta 30 minutos
ESPERA_SALUD=600      # hasta 10 minutos para que todo vuelva a estar sano
ZONA=America/Argentina/Buenos_Aires

ahora() { TZ=$ZONA date '+%Y-%m-%d %H:%M:%S'; }
hhmm() { TZ=$ZONA date '+%H:%M'; }
log() { echo "$(ahora) $*"; }

cargar_conf() {
  [ -r "$CONF" ] || { echo "Falta $CONF (lo escribe deploy/servidor.sh)" >&2; exit 1; }
  # shellcheck source=/dev/null
  . "$CONF"
  : "${PROYECTO:?falta PROYECTO en $CONF}" "${CUANDO:?falta CUANDO}" "${ULTIMO_INICIO:?falta ULTIMO_INICIO}" "${PATRON_DEPLOY:?falta PATRON_DEPLOY}"
  AVISO=${AVISO:-}
  SALUD=${SALUD:-}
  HORA=$(grep -oE '[0-9]{2}:[0-9]{2}' <<<"$CUANDO" | tail -1)
}

avisar() {
  local asunto="$PROYECTO: $1" texto="$2"
  log "AVISO: $asunto. $texto"
  texto="$texto

Últimas líneas de $REGISTRO:
$(tail -n 30 "$REGISTRO" 2>/dev/null | tr -d '\r\t' | cut -c1-300)"
  if [ -z "$AVISO" ]; then log "este servidor no tiene aviso por email (AVISO vacío): queda solo en el registro"; return 0; fi
  # shellcheck disable=SC2086 # AVISO es "comando subcomando", a propósito sin comillas
  $AVISO "$asunto" "$texto" || log "no se pudo mandar el aviso"
}

# Horario permitido para arrancar: de HORA a ULTIMO_INICIO (hora de Buenos Aires). Con Persistent=true, si el
# servidor estaba apagado a la hora programada, el timer corre al arrancar: fuera de la madrugada, se pospone.
dentro_de_horario() { local h; h=$(hhmm); [[ ! "$h" < "$HORA" ]] && [[ "$h" < "$ULTIMO_INICIO" ]]; }

# Motivo por el que no conviene arrancar (vacío si se puede).
ocupado() {
  if pgrep -f -- "$PATRON_DEPLOY" >/dev/null 2>&1; then echo "hay un deploy en curso"; return 0; fi
  if systemctl is-active --quiet apt-daily.service apt-daily-upgrade.service; then echo "apt está ocupado (apt-daily o unattended-upgrades)"; return 0; fi
  if pgrep -x 'apt|apt-get|dpkg|aptitude' >/dev/null 2>&1; then echo "apt está ocupado"; return 0; fi
  return 1
}

# La deja para la noche siguiente a la misma hora (timer transitorio de systemd-run; si el servidor se
# reinicia antes, se pierde y queda para el mes que viene) y avisa. La unidad lleva el día en el nombre: una
# corrida pospuesta que tiene que posponerse otra vez sigue viva mientras programa la siguiente, y systemd-run
# no crea una unidad con el nombre de otra que existe.
posponer() {
  local motivo="$1" dia
  dia=$(TZ=$ZONA date -d tomorrow +%F)
  systemctl stop 'actualizacion-mensual-pospuesta*.timer' >/dev/null 2>&1 || true
  systemctl reset-failed 'actualizacion-mensual-pospuesta*' >/dev/null 2>&1 || true
  if systemd-run --quiet --unit="actualizacion-mensual-pospuesta-$dia" --on-calendar="$dia $HORA:00 $ZONA" \
      --timer-property=AccuracySec=1min "$INSTALADO" ejecutar; then
    avisar "actualización mensual pospuesta" "No se actualizó: $motivo. Quedó para el $dia a las $HORA."
  else
    avisar "actualización mensual salteada" "No se actualizó: $motivo, y no se pudo reprogramar: queda para el mes que viene."
  fi
}

apt_update() {
  local i
  for i in 1 2 3; do
    if apt-get -q -o DPkg::Lock::Timeout=600 update; then return 0; fi
    log "apt-get update falló (intento $i)"; sleep 60
  done
  return 1
}

# Simulación de lo que se instalaría (apt-get -s). Debug::NoLocking: no toma el candado de apt.
simulacion() { apt-get -s -o Debug::NoLocking=1 --with-new-pkgs upgrade 2>/dev/null; }

estado_contenedor() { docker inspect -f '{{.State.Status}}{{if .State.Health}} {{.State.Health.Status}}{{end}}' "$1" 2>/dev/null || echo "no existe"; }

# Lista de lo que no está bien (vacía = todo sano).
problemas_salud() {
  local c e url texto host
  systemctl is-active --quiet docker || echo "Docker no está corriendo"
  if [ -s "$DIR_ESTADO/contenedores" ]; then
    while read -r c; do
      [ -n "$c" ] || continue
      e=$(estado_contenedor "$c")
      case "$e" in "running"|"running healthy") ;; *) echo "contenedor $c: $e" ;; esac
    done < "$DIR_ESTADO/contenedores"
  fi
  while IFS='|' read -r url texto; do
    [ -n "$url" ] || continue
    local opc=()
    # Por HTTPS se entra por el Nginx de este servidor (no por DNS): prueba Nginx, certificado y app.
    if [[ "$url" == https://* ]]; then host=${url#https://}; host=${host%%/*}; opc=(--resolve "$host:443:127.0.0.1"); fi
    curl -fsS -m 10 "${opc[@]}" "$url" 2>/dev/null | grep -qF -- "$texto" || echo "salud: $url no respondió con $texto"
  done <<<"$SALUD"
}

# Espera hasta $1 segundos a que todo esté sano. Deja lo que falla en PROBLEMAS.
verificar() {
  local limite=$(( $(date +%s) + ${1:-$ESPERA_SALUD} ))
  while :; do
    PROBLEMAS=$(problemas_salud)
    [ -z "$PROBLEMAS" ] && return 0
    [ "$(date +%s)" -ge "$limite" ] && return 1
    sleep 15
  done
}

# Algo no volvió: levanta los contenedores que estaban corriendo antes, vuelve a verificar y avisa.
reparar_y_avisar() {
  local momento="$1" c antes
  antes=$PROBLEMAS
  log "algo no está sano $momento: $(tr '\n' ';' <<<"$PROBLEMAS")"
  systemctl is-active --quiet docker || systemctl start docker || true
  while read -r c; do
    [ -n "$c" ] || continue
    case "$(estado_contenedor "$c")" in
      "running"|"running healthy"|"running starting") ;;
      "running unhealthy") log "reinicio $c"; docker restart "$c" >/dev/null || true ;;
      *) log "levanto $c"; docker start "$c" >/dev/null || true ;;
    esac
  done < "$DIR_ESTADO/contenedores"
  if verificar 300; then
    log "con eso volvió todo"
    avisar "actualización mensual: hubo que levantar contenedores" "Después de actualizar ($momento) no estaba todo sano: $antes. Se levantaron los contenedores y ahora todo responde."
  else
    log "sigue mal: $(tr '\n' ';' <<<"$PROBLEMAS")"
    avisar "la actualización mensual dejó algo caído" "Después de actualizar ($momento) sigue mal, aun después de levantar los contenedores: $PROBLEMAS. Hay que revisarlo."
  fi
}

ejecutar() {
  cargar_conf
  mkdir -p "$DIR_ESTADO"
  exec >>"$REGISTRO" 2>&1
  exec 8>"$INSTANCIA"
  flock -n 8 || { log "ya hay otra actualización mensual corriendo"; exit 0; }
  log "=== Actualización mensual de $PROYECTO"
  if ! dentro_de_horario; then
    posponer "arrancó a las $(hhmm), fuera de su horario ($HORA a $ULTIMO_INICIO), seguramente porque el servidor estaba apagado a la hora programada"
    exit 0
  fi
  local esperado=0 motivo pendientes retenidos
  while motivo=$(ocupado); do
    if [ "$esperado" -ge "$ESPERA_OCUPADO" ] || ! dentro_de_horario; then
      posponer "$motivo (se esperó $((esperado / 60)) minutos)"; exit 0
    fi
    [ "$esperado" -eq 0 ] && log "$motivo: espero"
    sleep 60; esperado=$((esperado + 60))
  done
  exec 9>"$CANDADO"
  flock 9

  docker ps --format '{{.Names}}' 2>/dev/null | sort > "$DIR_ESTADO/contenedores"
  log "contenedores corriendo: $(tr '\n' ' ' < "$DIR_ESTADO/contenedores")"
  if ! apt_update; then avisar "falló la actualización mensual" "apt-get update falló tres veces: no se instaló nada."; exit 1; fi
  pendientes=$(simulacion | grep -c '^Inst ')
  retenidos=$(simulacion | sed -nE '/(kept back|deferred due to phasing):/,/^[^ ]/p' | grep '^ ' | tr -s ' \n' ' ')
  log "paquetes para actualizar: $pendientes"
  [ -n "$retenidos" ] && log "retenidos (apt no los instala sin quitar otros paquetes, o los difiere por fases de Ubuntu):$retenidos"

  if [ "$pendientes" -gt 0 ]; then
    # needrestart (Ubuntu 24.04) reinicia solo los servicios afectados (NEEDRESTART_MODE=a). Si se actualiza
    # Docker, dockerd se reinicia y los contenedores (restart: unless-stopped) vuelven solos: se verifica abajo.
    if ! DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a UCF_FORCE_CONFFOLD=1 apt-get -q -y \
        -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold \
        --with-new-pkgs upgrade; then
      avisar "falló la actualización mensual" "apt-get upgrade terminó con error (puede haber quedado a medias: dpkg --audit)."
      verificar || reparar_y_avisar "tras el error de apt"
      exit 1
    fi
    log "instalado"
    # Los .deb descargados quedan en /var/cache/apt/archives (apt-get no los borra solo, y el autoclean semanal
    # de A8 solo saca los que ya no se pueden bajar): en Centinela eran 229 MB de un disco de 8,7 GB. Con todo
    # instalado ya no hacen falta; si la instalación falló no se llega acá y quedan para el reintento.
    apt-get -q -o DPkg::Lock::Timeout=600 clean || log "no se pudo limpiar la caché de apt"
  fi

  if verificar; then log "todo arriba y sano"; else
    if [ -f /var/run/reboot-required ]; then log "no está todo sano ($(tr '\n' ';' <<<"$PROBLEMAS")): reinicia igual y se vuelve a verificar al arrancar"
    else reparar_y_avisar "sin reiniciar"; fi
  fi

  if [ -f /var/run/reboot-required ]; then
    log "pide reiniciar ($(tr '\n' ' ' < /var/run/reboot-required.pkgs 2>/dev/null)): reinicio"
    touch "$MARCA_REINICIO"
    systemctl --no-block reboot
    # Se queda con el candado hasta que el apagado lo corte: ningún deploy arranca en el medio.
    sleep 600
    log "pasaron 10 minutos y el servidor no se reinició: queda para el reinicio de A8 (04:30)"
    exit 0
  fi
  log "=== Listo"
}

verificar_tras_reinicio() {
  [ -f "$MARCA_REINICIO" ] || exit 0
  cargar_conf
  exec >>"$REGISTRO" 2>&1
  rm -f "$MARCA_REINICIO"
  exec 9>"$CANDADO"
  flock 9
  log "arrancó después del reinicio de la actualización mensual (kernel $(uname -r))"
  if verificar; then log "todo arriba y sano"; else reparar_y_avisar "después del reinicio"; fi
  log "=== Listo"
}

esperar() {
  exec 9>"$CANDADO"
  if ! flock -n 9; then
    echo "La actualización mensual del servidor está corriendo: el deploy espera (hasta 40 minutos)"
    flock -w 2400 9 || { echo "Sigue la actualización mensual del servidor: el deploy se corta; volvé a correrlo más tarde" >&2; exit 1; }
  fi
  if [ -f "$MARCA_REINICIO" ] && [ -z "$(find "$MARCA_REINICIO" -mmin +120)" ]; then
    echo "El servidor se está reiniciando por la actualización mensual: el deploy se corta; volvé a correrlo en unos minutos" >&2
    exit 1
  fi
}

simular() {
  cargar_conf
  local salida lista
  apt-get -qq -o DPkg::Lock::Timeout=600 update || echo "(apt-get update falló: la lista puede estar vieja)"
  salida=$(simulacion)
  lista=$(grep '^Inst ' <<<"$salida" | sed 's/^Inst //')
  echo "$PROYECTO: $(grep -c . <<<"$lista") paquetes para actualizar (apt-get upgrade --with-new-pkgs, simulado; no se instaló nada):"
  [ -n "$lista" ] && sed 's/^/  /' <<<"$lista"
  sed -nE '/(kept back|deferred due to phasing):/,/^[^ ]/p' <<<"$salida" | grep '^ ' | sed 's/^/  retenido: /'
  [ -f /var/run/reboot-required ] && echo "Ahora mismo el servidor ya pide reiniciar (lo hace A8 a las 04:30)."
  systemctl list-timers actualizacion-mensual.timer --no-pager 2>/dev/null | head -2
}

# Escribe un archivo solo si cambió. Devuelve 0 si lo cambió.
escribir_si_cambia() {
  local destino="$1" nuevo
  nuevo=$(cat)
  if [ -f "$destino" ] && [ "$(cat "$destino")" = "$nuevo" ]; then return 1; fi
  printf '%s\n' "$nuevo" > "$destino.nuevo" && mv "$destino.nuevo" "$destino"
}

# Primera instalación en un servidor. Persistent=true solo recupera las corridas perdidas desde que el timer
# existe (systemd.timer(5)): si la fecha de este mes ya pasó, el servidor quedaría hasta un mes sin actualizar
# (Mayorista: instalado el jueves 03/12/2026, un día después de su miércoles; el 12/12 tenía 78 pendientes).
# Se programa una corrida única para la próxima madrugada a la hora de siempre: es "ejecutar", con su
# verificación y su aviso. Si coincide con la del timer, la segunda no encuentra nada para instalar.
programar_primera() {
  local dia
  if [[ "$(hhmm)" < "$HORA" ]]; then dia=$(TZ=$ZONA date +%F); else dia=$(TZ=$ZONA date -d tomorrow +%F); fi
  if systemd-run --quiet --unit="actualizacion-mensual-primera-$dia" --on-calendar="$dia $HORA:00 $ZONA"       --timer-property=AccuracySec=1min "$INSTALADO" ejecutar; then
    echo "Actualización mensual (A12): servidor nuevo, primera corrida el $dia a las $HORA"
  else
    echo "AVISO: no se pudo programar la primera corrida de la actualización mensual (queda para su fecha del mes)" >&2
  fi
}

instalar() {
  cargar_conf
  local recargar=no timer=no primera=no
  # El registro lo crea esta función: si no existe, es la primera vez en este servidor.
  [ -e "$REGISTRO" ] || primera=si
  systemd-analyze calendar "$CUANDO" >/dev/null || { echo "CUANDO no es un calendario válido de systemd: $CUANDO" >&2; exit 1; }
  mkdir -p /opt/scripts "$DIR_ESTADO"
  cmp -s "$(readlink -f "$0")" "$INSTALADO" || install -m 700 "$(readlink -f "$0")" "$INSTALADO"

  escribir_si_cambia /etc/systemd/system/actualizacion-mensual.service <<EOF && recargar=si
# ESTANDARES.md A12. Lo instala deploy/actualizacion-mensual.sh (deploy de $PROYECTO); no editar a mano.
[Unit]
Description=Actualización mensual completa del servidor (ESTANDARES A12)
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=$INSTALADO ejecutar
TimeoutStartSec=3h
EOF
  escribir_si_cambia /etc/systemd/system/actualizacion-mensual.timer <<EOF && { recargar=si; timer=si; }
# ESTANDARES.md A12. Lo instala deploy/actualizacion-mensual.sh (deploy de $PROYECTO); no editar a mano.
[Unit]
Description=Actualización mensual completa del servidor (ESTANDARES A12)

[Timer]
OnCalendar=$CUANDO
Persistent=true
RandomizedDelaySec=10min
AccuracySec=1min

[Install]
WantedBy=timers.target
EOF
  # Type=simple (no oneshot): una unidad que pide multi-user.target queda ordenada antes que el target
  # (systemd.target(5)); así la espera de la verificación no demora el arranque.
  escribir_si_cambia /etc/systemd/system/actualizacion-mensual-verificar.service <<EOF && recargar=si
# ESTANDARES.md A12. Lo instala deploy/actualizacion-mensual.sh (deploy de $PROYECTO); no editar a mano.
[Unit]
Description=Verificación después del reinicio de la actualización mensual (ESTANDARES A12)
Wants=network-online.target
After=network-online.target docker.service
ConditionPathExists=$MARCA_REINICIO

[Service]
Type=simple
ExecStart=$INSTALADO verificar-tras-reinicio

[Install]
WantedBy=multi-user.target
EOF
  escribir_si_cambia /etc/logrotate.d/actualizacion-mensual <<'EOF' || true
/var/log/actualizacion-mensual.log {
  monthly
  rotate 12
  compress
  missingok
  notifempty
}
EOF
  touch "$REGISTRO"
  [ "$recargar" = si ] && systemctl daemon-reload
  systemctl enable --quiet actualizacion-mensual-verificar.service
  systemctl enable --quiet actualizacion-mensual.timer
  if [ "$timer" = si ]; then systemctl restart actualizacion-mensual.timer; else systemctl start actualizacion-mensual.timer; fi
  echo "Actualización mensual (A12): $CUANDO; próxima: $(systemctl show actualizacion-mensual.timer -p NextElapseUSecRealtime --value)"
  [ "$primera" = si ] && programar_primera
  return 0
}

case "${1:-}" in
  instalar) instalar ;;
  esperar) esperar ;;
  ejecutar) ejecutar ;;
  verificar-tras-reinicio) verificar_tras_reinicio ;;
  verificar) cargar_conf; DIR_ESTADO=$(mktemp -d); trap 'rm -rf "$DIR_ESTADO"' EXIT
             docker ps --format '{{.Names}}' | sort > "$DIR_ESTADO/contenedores"
             if verificar 60; then echo "Todo sano"; else echo "Problemas:"; echo "$PROBLEMAS"; exit 1; fi ;;
  --simular|simular) simular ;;
  *) echo "Uso: $0 instalar|esperar|ejecutar|verificar-tras-reinicio|verificar|--simular" >&2; exit 1 ;;
esac
