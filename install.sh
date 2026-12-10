#!/usr/bin/env bash
# Utilmo AI — Assistant immobilier : installation en une commande sur un VPS Linux.
#   sudo ./install.sh                     (domaine par défaut : aiassistant.utilmo.com)
#   sudo ./install.sh mon.domaine.com
# Relancer le script est sans danger : le .env existant (et donc les secrets) est conservé.
set -euo pipefail
cd "$(dirname "$0")"

DOMAIN="${1:-aiassistant.utilmo.com}"
DRY_RUN="${DRY_RUN:-0}"   # DRY_RUN=1 : prépare et affiche, sans démarrer
say() { printf '\n\033[1;35m▸ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = "0" ] || [ "$DRY_RUN" = "1" ] || die "Lancez le script avec sudo : sudo ./install.sh"

# 1. Docker
if ! command -v docker >/dev/null 2>&1; then
  [ "$DRY_RUN" = "1" ] && die "Docker n'est pas installé (DRY_RUN)."
  say "Installation de Docker…"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "Le plugin « docker compose » est introuvable. Installez docker-compose-plugin puis relancez."

# 2. Configuration : secrets générés automatiquement (jamais affichés, sauf le code de configuration)
rand() { openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48; }
if [ ! -f .env ]; then
  say "Création de la configuration (.env) avec des secrets aléatoires…"
  SETUP_TOKEN_VALUE="$(rand)"
  sed -e "s|^APP_DOMAIN=.*|APP_DOMAIN=${DOMAIN}|" \
      -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rand)|" \
      -e "s|^SESSION_SECRET=.*|SESSION_SECRET=$(rand)|" \
      -e "s|^AUTH_SECRET=.*|AUTH_SECRET=$(rand)|" \
      -e "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(rand)|" \
      -e "s|^SETUP_TOKEN=.*|SETUP_TOKEN=${SETUP_TOKEN_VALUE}|" \
      .env.selfhost.example > .env
  chmod 600 .env
else
  say "Configuration existante conservée (.env)."
fi

# 3. Le VPS a-t-il déjà un serveur web sur 80/443 ?
port_busy() {
  if command -v ss >/dev/null 2>&1; then ss -ltnH "sport = :$1" 2>/dev/null | grep -q . && return 0; fi
  if command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1 && return 0; fi
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return 0   # last resort: something answers locally
  return 1
}
COMPOSE="$(grep '^COMPOSE_MODE=' .env | cut -d= -f2 || true)"
if [ -z "$COMPOSE" ]; then
  # First install: does the VPS already run a web server (Nginx, Apache, Plesk, cPanel…) on 80/443?
  COMPOSE="docker-compose.yml"
  if port_busy 80 || port_busy 443; then
    COMPOSE="docker-compose.existing-proxy.yml"
    APP_PORT=8080; while port_busy "$APP_PORT"; do APP_PORT=$((APP_PORT+1)); done
    grep -q '^APP_PORT=' .env && sed -i "s|^APP_PORT=.*|APP_PORT=${APP_PORT}|" .env || echo "APP_PORT=${APP_PORT}" >> .env
  fi
fi
grep -q '^COMPOSE_MODE=' .env && sed -i "s|^COMPOSE_MODE=.*|COMPOSE_MODE=${COMPOSE}|" .env || echo "COMPOSE_MODE=${COMPOSE}" >> .env
# Docker Compose reads COMPOSE_FILE from .env: plain "docker compose logs app" then works in both modes.
grep -q '^COMPOSE_FILE=' .env && sed -i "s|^COMPOSE_FILE=.*|COMPOSE_FILE=${COMPOSE}|" .env || echo "COMPOSE_FILE=${COMPOSE}" >> .env

if [ "$DRY_RUN" = "1" ]; then say "DRY_RUN : configuration prête, mode ${COMPOSE}."; exit 0; fi

# 4. Démarrage
say "Construction et démarrage (quelques minutes la première fois)…"
docker compose -f "$COMPOSE" up -d --build

say "Attente du démarrage de l'application…"
PORT_CHECK=$([ "$COMPOSE" = "docker-compose.yml" ] && echo "" || grep '^APP_PORT=' .env | cut -d= -f2)
for i in $(seq 1 60); do
  if [ -n "$PORT_CHECK" ]; then curl -fs "http://127.0.0.1:${PORT_CHECK}/api/health" >/dev/null 2>&1 && break
  else docker compose -f "$COMPOSE" exec -T app node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1 && break; fi
  sleep 3
done

# 5. Sauvegarde quotidienne (03 h), 14 jours conservés
BACKUP_DIR=/var/backups/assistant-immobilier
mkdir -p "$BACKUP_DIR"
CRON="0 3 * * * cd $(pwd) && docker compose -f ${COMPOSE} exec -T db pg_dump -U realtor realtor | gzip > ${BACKUP_DIR}/realtor-\$(date +\\%F).sql.gz && find ${BACKUP_DIR} -name '*.sql.gz' -mtime +14 -delete"
( crontab -l 2>/dev/null | grep -v "assistant-immobilier" ; echo "$CRON" ) | crontab -

# 6. Résumé
say "Installation terminée."
if [ "$COMPOSE" = "docker-compose.yml" ]; then
  echo "  → Le HTTPS est géré automatiquement. Ouvrez : https://${DOMAIN}/app/"
else
  echo "  → Votre VPS a déjà un serveur web : ajoutez-y le site ${DOMAIN} qui renvoie vers http://127.0.0.1:${PORT_CHECK}"
  echo "    (Nginx : deploy/nginx.conf · Apache : deploy/apache.conf · Plesk/cPanel : « proxy inverse »), avec Let's Encrypt."
fi
if grep -q '^SETUP_TOKEN=.\+' .env; then
  echo
  echo "  Code de configuration à envoyer de façon sécurisée (pour créer le premier compte) :"
  echo "  $(grep '^SETUP_TOKEN=' .env | cut -d= -f2)"
fi
echo
echo "  Sauvegardes quotidiennes : ${BACKUP_DIR} (copiez-les aussi hors du VPS, avec le fichier .env)."
echo "  Mise à jour plus tard : sudo ./update.sh"
