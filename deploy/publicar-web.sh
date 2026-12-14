#!/usr/bin/env bash
# Publica la web de Centinela de una vez (ESTANDARES.md B6, como "publicar-web.sh" de ClimaDesk y Ticketya): la app de
# clientes, /demo, /martin, /admin, /suscripcion y /legales, todo de un solo build que el CI deja en
# /opt/centinela/publicar/web.tgz. Antes se copiaba con scp encima de dist/ y por unos segundos convivían archivos de
# dos versiones.
#
# Cada versión se arma aparte en /opt/centinela/publicado/versiones/<sha> y después se cambia el enlace
# publicado/actual de una sola vez (rename atómico de un enlace simbólico relativo: nginx y la API montan
# /opt/centinela/publicado y siguen el enlace en cada pedido, sin reiniciar). Si la verificación en el dominio falla,
# el workflow corre "volver <sha>" y el enlace vuelve a la versión anterior.
#
#   iniciar          primera vez: si no hay publicado/actual, lo arma con la dist/ vieja (la que se copiaba con scp),
#                    así nginx y la API no quedan sin sitio entre el cambio del compose y la primera publicación.
#   publicar SHA     arma versiones/SHA con web.tgz (más los archivos con hash de la versión actual, 30 días: una
#                    pestaña abierta con la versión vieja puede pedir un pedazo que todavía no cargó), verifica que
#                    estén todas las páginas, anota la anterior y cambia el enlace. Quedan las 3 últimas versiones.
#   volver SHA       si la publicada es SHA, vuelve el enlace a la anterior (la verificación del deploy falló).
set -Eeuo pipefail
BASE=/opt/centinela/publicado
PAQUETE=/opt/centinela/publicar/web.tgz
# Lo que no puede faltar en una versión: la app, la demo, la landing, el superadmin, la suscripción y los legales.
PAGINAS="index.html demo/index.html martin/index.html martin/plantilla.html admin/index.html suscripcion/index.html legales/terminos/index.html legales/privacidad/index.html robots.txt"

# Cambia publicado/actual a versiones/$1 de una vez (un enlace nuevo renombrado encima del viejo).
enlazar() {
  ln -sfn "versiones/$1" "$BASE/actual.nuevo"
  mv -Tf "$BASE/actual.nuevo" "$BASE/actual"
}
version_actual() { basename "$(readlink "$BASE/actual" 2>/dev/null || echo ninguna)"; }

iniciar() {
  mkdir -p "$BASE/versiones"
  [ -L "$BASE/actual" ] && return 0
  if [ -d /opt/centinela/dist ] && [ -f /opt/centinela/dist/index.html ]; then
    rm -rf "$BASE/versiones/inicial"
    cp -a /opt/centinela/dist "$BASE/versiones/inicial"
  else
    # Servidor nuevo: una página mínima hasta la primera publicación (que llega en el mismo deploy).
    mkdir -p "$BASE/versiones/inicial"
    echo '<!doctype html><title>Centinela</title><p>Publicando…</p>' > "$BASE/versiones/inicial/index.html"
  fi
  enlazar inicial
  echo "Publicación iniciada en $BASE/actual"
}

publicar() {
  local sha="$1" nueva actual
  [[ "$sha" =~ ^[0-9a-f]{7,40}$ ]] || { echo "Versión inválida: $sha" >&2; exit 1; }
  [ -f "$PAQUETE" ] || { echo "No está el paquete $PAQUETE" >&2; exit 1; }
  iniciar
  nueva="$BASE/versiones/$sha"
  rm -rf "$nueva.armando" && mkdir -p "$nueva.armando"
  tar -xzf "$PAQUETE" -C "$nueva.armando"
  for p in $PAGINAS; do
    [ -f "$nueva.armando/$p" ] || { echo "Al paquete le falta $p: no se publica" >&2; rm -rf "$nueva.armando"; exit 1; }
  done
  # Los pedazos con hash de la versión actual (app y demo en assets/, sitio en recursos/), de hasta 30 días.
  actual="$BASE/actual"
  for d in assets demo/assets recursos; do
    if [ -d "$actual/$d" ]; then
      mkdir -p "$nueva.armando/$d"
      find -L "$actual/$d" -maxdepth 1 -type f -mtime -30 -exec cp -np {} "$nueva.armando/$d/" \;
    fi
  done
  rm -rf "$nueva" && mv "$nueva.armando" "$nueva"
  version_actual > "$BASE/anterior"
  enlazar "$sha"
  echo "Publicada la versión $sha (antes: $(cat "$BASE/anterior"))"
  # Quedan la actual, la anterior y una más (para volver atrás a mano si hiciera falta).
  ls -1dt "$BASE"/versiones/*/ | tail -n +4 | while read -r vieja; do
    [ "$(basename "$vieja")" = "$sha" ] || [ "$(basename "$vieja")" = "$(cat "$BASE/anterior")" ] || rm -rf "$vieja"
  done
  # La dist/ de antes (con restos de Expo) ya no la monta nadie.
  rm -rf /opt/centinela/dist
}

volver() {
  local sha="$1" anterior
  anterior=$(cat "$BASE/anterior" 2>/dev/null || true)
  if [ "$(version_actual)" != "$sha" ]; then echo "La publicada no es $sha: no se toca"; return 0; fi
  [ -n "$anterior" ] && [ -d "$BASE/versiones/$anterior" ] || { echo "No hay versión anterior a la que volver" >&2; exit 1; }
  enlazar "$anterior"
  echo "Vuelta atrás: publicada otra vez la versión $anterior (la $sha falló la verificación)"
}

case "${1:-}" in
  iniciar) iniciar ;;
  publicar) publicar "${2:?falta el sha}" ;;
  volver) volver "${2:?falta el sha}" ;;
  *) echo "Uso: $0 iniciar|publicar SHA|volver SHA" >&2; exit 1 ;;
esac
