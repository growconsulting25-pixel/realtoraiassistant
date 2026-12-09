# Mise en ligne sur le VPS — Guide pour l'équipe technique

**Projet :** Utilmo AI — Assistant immobilier (plateforme multi-courtiers)
**Adresse finale :** https://aiassistant.utilmo.com
**Contenu :** 1 application Node.js 22 + PostgreSQL 16 + Caddy (HTTPS automatique), lancés avec Docker Compose. Rien d'autre à installer.

> Durée estimée : 30 à 60 minutes. Aucun accès à un service payant n'est requis pour démarrer.

---

## 1. Le serveur (VPS)

| Élément | Requis |
|---|---|
| Système | Ubuntu 22.04 / 24.04 LTS ou Debian 12 |
| Ressources | 2 vCPU, **2 Go de RAM minimum** (4 Go recommandé), 20 Go de disque SSD |
| Logiciels | Docker Engine 24+ et le plugin Docker Compose (`docker compose version`) |
| Pare-feu | Entrées **80** et **443** ouvertes (TCP) + SSH. Le port 5432 (base de données) ne doit **pas** être ouvert. |
| Sorties | HTTPS (443) vers : `app.utilmo.com`, `servicescarto.mrnf.gouv.qc.ca`, `api.anthropic.com`, `registry.npmjs.org`, `registry-1.docker.io`, `github.com` |

Installation de Docker (Ubuntu), si absent :
```bash
curl -fsSL https://get.docker.com | sh
```

## 2. Le DNS

Chez le gestionnaire DNS de `utilmo.com`, créer :

| Type | Nom | Valeur | TTL |
|---|---|---|---|
| A | `aiassistant` | `<IP publique du VPS>` | 300 |
| AAAA (si IPv6) | `aiassistant` | `<IPv6 du VPS>` | 300 |

Vérifier avant de continuer : `dig +short aiassistant.utilmo.com` doit renvoyer l'IP du VPS. Le certificat HTTPS ne peut pas être obtenu sans ça.

## 3. Récupérer les fichiers

Au choix :
- **Archive** fournie (`utilmo-assistant-immobilier.zip`) : la copier sur le VPS puis `unzip utilmo-assistant-immobilier.zip`.
- **Ou GitHub** (accès au dépôt requis) :
  ```bash
  git clone -b claude/sleepy-bell-nmx268 https://github.com/growconsulting25-pixel/realtoraiassistant.git utilmo-assistant-immobilier
  ```

Fichiers importants :

| Fichier | Rôle |
|---|---|
| `docker-compose.yml` | Les 3 services : `app`, `db` (PostgreSQL 16), `caddy` |
| `Dockerfile` | Construction de l'application |
| `deploy/Caddyfile` | HTTPS automatique (Let's Encrypt) + redirection vers l'application |
| `.env.selfhost.example` | Modèle de configuration à copier en `.env` |
| `docs/08_SELF_HOSTING.md` | Référence complète (mises à jour, sauvegardes, restauration) |

## 4. La configuration (`.env`)

```bash
cd utilmo-assistant-immobilier
cp .env.selfhost.example .env
chmod 600 .env
```

Générer chaque secret **sur le VPS**, une valeur différente pour chacun :
```bash
openssl rand -base64 48
```

| Variable | Valeur |
|---|---|
| `APP_DOMAIN` | `aiassistant.utilmo.com` (déjà rempli) |
| `POSTGRES_PASSWORD` | secret généré |
| `SESSION_SECRET` | secret généré |
| `AUTH_SECRET` | secret généré |
| `ENCRYPTION_KEY` | secret généré — **à conserver précieusement** (voir §7) |
| `SETUP_TOKEN` | secret généré — à transmettre de façon sécurisée au responsable de la plateforme (étape 6) |
| `AI_PROVIDER` / `AI_API_KEY` | `none` au départ. Si le responsable fournit une clé Anthropic : `AI_PROVIDER=anthropic` et `AI_API_KEY=<clé>` |

⚠️ Ne jamais envoyer le contenu du `.env` par courriel ou clavardage. Le stocker dans le gestionnaire de mots de passe de l'équipe.

## 5. Démarrer

```bash
docker compose up -d --build
docker compose ps          # les 3 services "running" / "healthy"
docker compose logs -f app # doit afficher "applied 0001_schema.sql" … puis "listening on :8080"
```

Les tables de la base sont créées automatiquement au premier démarrage. Caddy obtient le certificat HTTPS dans la minute.

**Vérifications :**
```bash
curl -s https://aiassistant.utilmo.com/api/health        # → {"ok":true}
curl -sI https://aiassistant.utilmo.com/widget.js | head -1 # → HTTP/2 200
```
Puis ouvrir https://aiassistant.utilmo.com/app/ : la page « Configuration initiale » s'affiche.

## 6. Remise au responsable

Transmettre de façon sécurisée au responsable de la plateforme :
- l'adresse https://aiassistant.utilmo.com/app/
- le `SETUP_TOKEN`

Une fois qu'il confirme avoir créé son compte : **retirer la ligne `SETUP_TOKEN`** du `.env` puis
```bash
docker compose up -d
```

## 7. Sauvegardes (obligatoire)

Sauvegarde quotidienne de la base, conservée 14 jours (adapter le chemin) :
```bash
sudo mkdir -p /var/backups/assistant-immobilier
crontab -e
```
```
0 3 * * * cd /opt/utilmo-assistant-immobilier && docker compose exec -T db pg_dump -U realtor realtor | gzip > /var/backups/assistant-immobilier/realtor-$(date +\%F).sql.gz && find /var/backups/assistant-immobilier -name '*.sql.gz' -mtime +14 -delete
```
- Copier régulièrement `/var/backups/assistant-immobilier` **hors du VPS** (stockage objet, autre serveur).
- Garder une copie du `.env` hors du VPS : **sans `ENCRYPTION_KEY`, les liens CRM des courtiers ne peuvent plus être déchiffrés**, même avec une sauvegarde de la base.
- Tester une restauration une fois :
  ```bash
  gunzip -c realtor-AAAA-MM-JJ.sql.gz | docker compose exec -T db psql -U realtor realtor
  ```

## 8. Exploitation

| Action | Commande |
|---|---|
| Mettre à jour | `git pull` (ou nouvelle archive) puis `docker compose up -d --build` |
| Redémarrer | `docker compose restart app` |
| Journaux | `docker compose logs --since 1h app` (courriels et téléphones masqués) |
| État | `docker compose ps` et `curl -s https://aiassistant.utilmo.com/api/health` |

Surveillance recommandée : une sonde externe (UptimeRobot, Better Stack…) sur `https://aiassistant.utilmo.com/api/health` toutes les 5 minutes.

## 9. Problèmes fréquents

| Symptôme | Cause probable |
|---|---|
| Pas de certificat HTTPS / erreur TLS | DNS pas encore propagé vers le VPS, ou ports 80/443 fermés |
| `app` redémarre en boucle | Variable manquante dans `.env` (le message est dans `docker compose logs app`) |
| Page « Configuration initiale » ne s'affiche pas | `SETUP_TOKEN` absent du `.env` |
| Leads restent « En attente » | Le VPS ne peut pas joindre `app.utilmo.com` (pare-feu sortant) |
| Sélecteur d'adresse vide | Le VPS ne peut pas joindre `servicescarto.mrnf.gouv.qc.ca` |

**Ne pas** exposer le port 5432, **ne pas** lancer deux copies de l'application sur la même base, **ne pas** modifier les fichiers de `netlify/database/migrations` déjà appliqués.
