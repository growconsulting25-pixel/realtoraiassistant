# Mise en ligne de l'assistant immobilier sur notre VPS

Salut l'équipe,

On sort la plateforme **Utilmo AI — Assistant immobilier** de Netlify pour l'héberger chez nous, à l'adresse **https://aiassistant.utilmo.com**. Je vous ai mis toutes les étapes ci-dessous. Ça devrait prendre entre 30 et 60 minutes.

C'est une seule application Node.js 22, avec une base PostgreSQL 16 et Caddy pour le HTTPS automatique, le tout lancé avec Docker Compose. C'est la même recette que notre assistant Utilmo actuel, donc rien de nouveau à installer à part ça.

---

## 1. Le serveur

| Élément | Ce qu'il faut |
|---|---|
| Système | Ubuntu 22.04 / 24.04 LTS ou Debian 12 |
| Ressources | 2 vCPU, **2 Go de RAM minimum** (4 Go idéalement), 20 Go de disque SSD |
| Logiciels | Docker Engine 24+ avec le plugin Docker Compose (`docker compose version`) |
| Pare-feu entrant | Ports **80** et **443** ouverts (TCP), plus SSH. Surtout **pas** le port 5432 de la base. |
| Accès sortants (HTTPS) | `app.utilmo.com`, `servicescarto.mrnf.gouv.qc.ca`, `api.anthropic.com`, `registry.npmjs.org`, `registry-1.docker.io`, `github.com` |

Si Docker n'est pas installé (Ubuntu) :
```bash
curl -fsSL https://get.docker.com | sh
```

## 2. Le DNS

Dans la zone DNS de `utilmo.com`, ajoutez :

| Type | Nom | Valeur | TTL |
|---|---|---|---|
| A | `aiassistant` | `<IP publique du VPS>` | 300 |
| AAAA (si on a l'IPv6) | `aiassistant` | `<IPv6 du VPS>` | 300 |

Avant de continuer, vérifiez que `dig +short aiassistant.utilmo.com` renvoie bien l'IP du VPS. Sinon, Caddy ne pourra pas obtenir le certificat HTTPS.

## 3. Les fichiers

Vous avez deux options :
- **L'archive** que je vous envoie (`utilmo-assistant-immobilier.zip`) : copiez-la sur le VPS, puis `unzip utilmo-assistant-immobilier.zip`.
- **GitHub**, si vous avez accès au dépôt :
  ```bash
  git clone -b claude/sleepy-bell-nmx268 https://github.com/growconsulting25-pixel/realtoraiassistant.git utilmo-assistant-immobilier
  ```

Les fichiers qui comptent :

| Fichier | Rôle |
|---|---|
| `docker-compose.yml` | Les 3 services : `app`, `db` (PostgreSQL 16) et `caddy` |
| `Dockerfile` | Construction de l'application |
| `deploy/Caddyfile` | HTTPS automatique (Let's Encrypt) et redirection vers l'application |
| `docker-compose.existing-proxy.yml`, `deploy/nginx.conf`, `deploy/apache.conf` | Si notre VPS a déjà un serveur web (étape 4 bis) |
| `.env.selfhost.example` | Le modèle de configuration à copier en `.env` |
| `docs/08_SELF_HOSTING.md` | La référence complète (mises à jour, sauvegardes, restauration) |

## 4. La configuration (`.env`)

```bash
cd utilmo-assistant-immobilier
cp .env.selfhost.example .env
chmod 600 .env
```

Générez chaque secret **directement sur le VPS**, avec une valeur différente pour chacun :
```bash
openssl rand -base64 48
```

| Variable | Valeur |
|---|---|
| `APP_DOMAIN` | `aiassistant.utilmo.com` (déjà rempli) |
| `POSTGRES_PASSWORD` | un secret généré |
| `SESSION_SECRET` | un secret généré |
| `AUTH_SECRET` | un secret généré |
| `ENCRYPTION_KEY` | un secret généré, **à garder précieusement** (voir l'étape 7) |
| `SETUP_TOKEN` | un secret généré. Envoyez-le-moi de façon sécurisée (étape 6). |
| `AI_PROVIDER` / `AI_API_KEY` | Laissez `none` pour l'instant. Si je vous donne une clé Anthropic : `AI_PROVIDER=anthropic` et `AI_API_KEY=<la clé>`. |

⚠️ N'envoyez jamais le contenu du `.env` par courriel ou par clavardage. Mettez-le dans notre gestionnaire de mots de passe.

## 4 bis. Notre VPS héberge déjà d'autres sites ?

On installe ça sur le VPS qu'on a déjà. S'il fait déjà tourner un serveur web (Nginx, Apache, Plesk, cPanel/WHM…), les ports 80/443 sont occupés. Dans ce cas, **on ne lance pas Caddy** : l'application écoute seulement en local, et notre serveur web lui transmet `aiassistant.utilmo.com`.

1. Au lieu de `docker compose up -d --build`, utilisez la variante prévue pour ça :
   ```bash
   docker compose -f docker-compose.existing-proxy.yml up -d --build
   ```
   L'application écoute sur `127.0.0.1:8080`, jamais exposée directement. Si le port 8080 est déjà pris, ajoutez `APP_PORT=8081` (par exemple) dans le `.env`.
2. Ajoutez le site `aiassistant.utilmo.com` à notre serveur web, avec le certificat (Let's Encrypt / certbot) :
   - **Nginx** : modèle prêt dans `deploy/nginx.conf`, puis `sudo certbot --nginx -d aiassistant.utilmo.com` ;
   - **Apache** : modèle dans `deploy/apache.conf`, puis `sudo certbot --apache -d aiassistant.utilmo.com` ;
   - **Plesk / cPanel** : créez le sous-domaine, activez Let's Encrypt, puis un « proxy inverse » vers `http://127.0.0.1:8080`, en transmettant les en-têtes `Host`, `X-Forwarded-For` et `X-Forwarded-Proto`.
3. Pour toutes les commandes qui suivent (journaux, mises à jour, sauvegardes), ajoutez `-f docker-compose.existing-proxy.yml` après `docker compose`.

Le reste du guide est identique. Il faut quand même que Docker puisse tourner sur le VPS (accès root) : un hébergement mutualisé sans accès root ne suffit pas.

## 5. Le démarrage

```bash
docker compose up -d --build
docker compose ps          # les 3 services doivent être "running" / "healthy"
docker compose logs -f app # on doit voir "applied 0001_schema.sql" … puis "listening on :8080"
```

La base de données se crée toute seule au premier démarrage, et Caddy obtient le certificat HTTPS dans la minute.

**Pour vérifier :**
```bash
curl -s https://aiassistant.utilmo.com/api/health        # → {"ok":true}
curl -sI https://aiassistant.utilmo.com/widget.js | head -1 # → HTTP/2 200
```
Ensuite, ouvrez https://aiassistant.utilmo.com/app/ : la page « Configuration initiale » doit apparaître.

## 6. Quand c'est en ligne

Envoyez-moi de façon sécurisée :
- la confirmation que https://aiassistant.utilmo.com/app/ fonctionne ;
- le `SETUP_TOKEN`.

Je crée le compte administrateur, puis je vous fais signe. À ce moment-là, **retirez la ligne `SETUP_TOKEN`** du `.env` et relancez :
```bash
docker compose up -d
```

## 7. Les sauvegardes (obligatoire)

Une sauvegarde quotidienne de la base, gardée 14 jours (adaptez le chemin si besoin). Créez d'abord le dossier :
```bash
sudo mkdir -p /var/backups/assistant-immobilier
crontab -e
```
Puis ajoutez cette ligne :
```
0 3 * * * cd /opt/utilmo-assistant-immobilier && docker compose exec -T db pg_dump -U realtor realtor | gzip > /var/backups/assistant-immobilier/realtor-$(date +\%F).sql.gz && find /var/backups/assistant-immobilier -name '*.sql.gz' -mtime +14 -delete
```
- Copiez régulièrement `/var/backups/assistant-immobilier` **ailleurs que sur le VPS** (stockage objet ou autre serveur).
- Gardez aussi une copie du `.env` hors du VPS. **Sans `ENCRYPTION_KEY`, les liens CRM des courtiers ne peuvent plus être déchiffrés**, même avec une sauvegarde de la base.
- Faites une restauration test au moins une fois :
  ```bash
  gunzip -c realtor-AAAA-MM-JJ.sql.gz | docker compose exec -T db psql -U realtor realtor
  ```

## 8. Au quotidien

| Action | Commande |
|---|---|
| Mettre à jour | `git pull` (ou la nouvelle archive), puis `docker compose up -d --build` |
| Redémarrer | `docker compose restart app` |
| Voir les journaux | `docker compose logs --since 1h app` (les courriels et téléphones y sont masqués) |
| Vérifier l'état | `docker compose ps` et `curl -s https://aiassistant.utilmo.com/api/health` |

Je vous suggère aussi une sonde externe (UptimeRobot, Better Stack…) sur `https://aiassistant.utilmo.com/api/health`, toutes les 5 minutes.

## 9. Si ça coince

| Symptôme | Cause probable |
|---|---|
| Pas de certificat HTTPS / erreur TLS | Le DNS ne pointe pas encore vers le VPS, ou les ports 80/443 sont fermés |
| `app` redémarre en boucle | Une variable manque dans le `.env` (le message est dans `docker compose logs app`) |
| La page « Configuration initiale » n'apparaît pas | Le `SETUP_TOKEN` manque dans le `.env` |
| Les leads restent « En attente » | Le VPS ne peut pas joindre `app.utilmo.com` (pare-feu sortant) |
| Le sélecteur d'adresse reste vide | Le VPS ne peut pas joindre `servicescarto.mrnf.gouv.qc.ca` |

Trois choses à **ne pas** faire :
- ouvrir le port 5432 ;
- lancer deux copies de l'application sur la même base ;
- modifier les fichiers de `netlify/database/migrations` déjà appliqués.

Si quelque chose bloque, envoyez-moi les dernières lignes de `docker compose logs app`.

Merci !
