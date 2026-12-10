# 8. Hébergement sur votre VPS

Une seule application Node.js + PostgreSQL 16 + Caddy (HTTPS automatique), avec Docker Compose — la même recette que votre assistant Utilmo actuel. Testé avec un vrai PostgreSQL 16 : migrations, premier compte, démo, lead transmis au CRM.

## Ce qu'il faut
- Un VPS Linux (Ubuntu 22.04/24.04 ou Debian 12), **2 Go de RAM minimum**, 20 Go de disque.
- **Docker** et **Docker Compose** (`docker compose version`).
- Un **nom de domaine** pour la plateforme, ici **`aiassistant.utilmo.com`**, avec un enregistrement DNS **A** vers l'IP du VPS.
- Ports **80 et 443** ouverts (pare-feu du VPS et du fournisseur).
- Pour le mode « IA intelligente » : une **clé API Anthropic** (console.anthropic.com). Sur un VPS il n'y a pas la passerelle IA de Netlify. Sans clé, tout fonctionne en mode « Guidé ».

## Installation rapide (recommandée)
```bash
sudo ./install.sh            # domaine par défaut : aiassistant.utilmo.com
```
Le script installe Docker si besoin, génère le `.env` avec des secrets aléatoires, détecte un serveur web existant (mode `docker-compose.existing-proxy.yml`, application sur 127.0.0.1), démarre tout, programme la sauvegarde quotidienne et affiche le code de configuration. Mises à jour : `sudo ./update.sh`. Après création du premier compte : `sudo ./update.sh --finish-setup`.

## Installation manuelle (première fois)
```bash
git clone -b claude/sleepy-bell-nmx268 https://github.com/growconsulting25-pixel/realtoraiassistant.git
cd realtoraiassistant
cp .env.selfhost.example .env
```
Remplissez `.env` :
- `APP_DOMAIN` : votre domaine (sans https://).
- `POSTGRES_PASSWORD`, `SESSION_SECRET`, `AUTH_SECRET`, `ENCRYPTION_KEY`, `SETUP_TOKEN` : chacun une valeur aléatoire différente, générée **sur le VPS** :
  ```bash
  openssl rand -base64 48
  ```
- IA : `AI_PROVIDER=anthropic`, `AI_MODEL=claude-haiku-5-5`, `AI_API_KEY=<votre clé>` — ou laissez `AI_PROVIDER=none`.
- Gardez `REQUIRE_DOMAIN_VERIFICATION=true`.

Démarrez :
```bash
docker compose up -d --build
docker compose logs -f app
```
Les migrations de la base s'appliquent toutes seules au démarrage. Ouvrez `https://APP_DOMAIN/app/`, entrez le `SETUP_TOKEN`, votre courriel et un mot de passe : cela crée le compte administrateur Utilmo et la démo. Retirez ensuite `SETUP_TOKEN` du `.env` et redémarrez (`docker compose up -d`).

## Mises à jour
```bash
git pull
docker compose up -d --build
```

## Sauvegardes (à mettre en place dès le jour 1)
Sauvegarde quotidienne de la base (crontab de l'utilisateur qui gère Docker) :
```bash
0 3 * * * cd /chemin/realtoraiassistant && docker compose exec -T db pg_dump -U realtor realtor | gzip > /var/backups/realtor-$(date +\%F).sql.gz && find /var/backups -name 'realtor-*.sql.gz' -mtime +14 -delete
```
Gardez aussi une copie de `.env` hors du serveur (gestionnaire de mots de passe) : **sans `ENCRYPTION_KEY`, les liens CRM enregistrés ne peuvent plus être lus.**

Restauration :
```bash
gunzip -c realtor-AAAA-MM-JJ.sql.gz | docker compose exec -T db psql -U realtor realtor
```

## Passer de Netlify au VPS
- Les données actuelles sur Netlify sont des tests : le plus simple est de **repartir à neuf** sur le VPS (le premier compte recrée la démo).
- Faites la bascule **avant d'installer le code chez de vrais courtiers** : le code d'installation contient l'adresse de la plateforme (`https://APP_DOMAIN/widget.js`). Les courtiers déjà installés devront recevoir le nouveau code.
- Le site Netlify peut rester en ligne pour les tests, ou être supprimé ensuite.

## Bon à savoir
- Tout tourne dans un seul processus : site, API, tableau de bord et envoi au CRM (toutes les minutes), plus le ménage horaire (conservation des données).
- Caddy obtient et renouvelle seul le certificat HTTPS (le DNS doit déjà pointer vers le VPS).
- Le serveur doit pouvoir joindre : `app.utilmo.com` (webhooks CRM), `servicescarto.mrnf.gouv.qc.ca` (adresses Québec) et `api.anthropic.com` (si l'IA est activée).
- Journaux : `docker compose logs app` (courriels et téléphones masqués).
- Ne lancez **qu'une seule** copie de l'application avec la même base, sauf besoin de montée en charge (l'envoi CRM est sûr en parallèle, mais inutile).
