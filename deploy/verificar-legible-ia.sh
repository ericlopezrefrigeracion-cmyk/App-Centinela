#!/usr/bin/env bash
# Verificación del deploy de ESTANDARES F18 (plantilla común legible-ia; se copia igual a cada proyecto).
# Uso: verificar-legible-ia.sh https://dominio "Texto que tiene que estar en /llms.txt (el lema vigente o el nombre)"
# Comprueba contra el dominio real:
#   1. /llms.txt responde 200, con Content-Type text/plain, empieza con "# " (la H1 de llms.txt) y no es HTML.
#   2. Trae el texto esperado (el lema vigente leído de los datos del proyecto, no escrito en el workflow).
#   3. Un .txt y una imagen que no existen responden 404 (no el index.html de la SPA con 200).
#   4. robots.txt nombra a los rastreadores de IA (GPTBot, ClaudeBot, PerplexityBot, Google-Extended).
set -euo pipefail
BASE="${1:?falta el dominio (https://…)}"
ESPERADO="${2:-}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

codigo=$(curl -sS -o "$TMP/llms.txt" -D "$TMP/cabeceras" -w '%{http_code}' "$BASE/llms.txt")
[ "$codigo" = "200" ] || { echo "✗ $BASE/llms.txt respondió $codigo"; exit 1; }
grep -qi '^content-type: *text/plain' "$TMP/cabeceras" || { echo "✗ $BASE/llms.txt no es text/plain: $(grep -i '^content-type' "$TMP/cabeceras" | tr -d '\r')"; exit 1; }
head -c 2 "$TMP/llms.txt" | grep -q '^# ' || { echo "✗ $BASE/llms.txt no empieza con la H1 (\"# Nombre\")"; exit 1; }
if grep -qi '<!doctype\|<html' "$TMP/llms.txt"; then echo "✗ $BASE/llms.txt trae HTML"; exit 1; fi
if [ -n "$ESPERADO" ]; then
  grep -qF -- "$ESPERADO" "$TMP/llms.txt" || { echo "✗ $BASE/llms.txt no trae \"$ESPERADO\""; exit 1; }
fi
echo "✓ $BASE/llms.txt: 200, text/plain${ESPERADO:+, con \"$ESPERADO\"}"

azar="no-existe-$(date +%s)$RANDOM"
for ruta in "/$azar.txt" "/$azar.png"; do
  codigo=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE$ruta")
  [ "$codigo" = "404" ] || { echo "✗ $BASE$ruta respondió $codigo (tiene que ser 404, no la app)"; exit 1; }
done
echo "✓ $BASE: un archivo inexistente responde 404"

curl -fsS "$BASE/robots.txt" -o "$TMP/robots.txt"
for bot in GPTBot ClaudeBot PerplexityBot Google-Extended; do
  grep -qi "^User-agent: *$bot\$" "$TMP/robots.txt" || { echo "✗ $BASE/robots.txt no nombra a $bot"; exit 1; }
done
echo "✓ $BASE/robots.txt: grupo de rastreadores de IA"
