#!/usr/bin/env bash
# Mise à jour de l'assistant immobilier : nouvelle version + redémarrage, données et configuration conservées.
#   sudo ./update.sh
# Option : ./update.sh --finish-setup  (retire le code de configuration une fois le premier compte créé)
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Pas de .env : lancez d'abord sudo ./install.sh"; exit 1; }
COMPOSE="$(grep '^COMPOSE_MODE=' .env | cut -d= -f2)"; COMPOSE="${COMPOSE:-docker-compose.yml}"

if [ "${1:-}" = "--finish-setup" ]; then
  sed -i 's|^SETUP_TOKEN=.*|SETUP_TOKEN=|' .env
  echo "Code de configuration retiré."
fi
if [ -d .git ]; then git pull --ff-only; fi
docker compose -f "$COMPOSE" up -d --build
echo "À jour."
