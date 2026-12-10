# Mise en ligne de l'assistant immobilier sur notre VPS

Salut l'équipe,

On installe la plateforme **Utilmo AI — Assistant immobilier** sur notre VPS, à l'adresse **https://aiassistant.utilmo.com**. J'ai fait en sorte que ce soit simple : **un enregistrement DNS et une commande**. Le script s'occupe du reste.

---

## 1. Le DNS

Dans la zone DNS de `utilmo.com`, ajoutez :

| Type | Nom | Valeur |
|---|---|---|
| A | `aiassistant` | `<IP de notre VPS>` |

## 2. L'installation (une commande)

Copiez l'archive `utilmo-assistant-immobilier.zip` sur le VPS, puis :
```bash
unzip utilmo-assistant-immobilier.zip && cd utilmo-assistant-immobilier
sudo ./install.sh
```

Le script fait tout seul :
- il installe Docker s'il n'y est pas ;
- il crée la configuration avec des mots de passe aléatoires (personne n'a à les inventer) ;
- il vérifie si notre VPS a déjà un serveur web (Nginx, Apache, Plesk, cPanel…) et s'adapte, **sans toucher à nos autres sites** ;
- il démarre l'application et sa base de données ;
- il programme une sauvegarde automatique chaque nuit.

À la fin, il affiche un **code de configuration**. Envoyez-le-moi de façon sécurisée.

## 3. Seulement si notre VPS a déjà un serveur web

Le script vous le dira à la fin, avec le port à utiliser (en général 8080). Il reste alors à ajouter le site `aiassistant.utilmo.com` dans notre serveur web, comme un **proxy inverse** vers `http://127.0.0.1:8080`, avec un certificat Let's Encrypt :
- **Plesk / cPanel** : créer le sous-domaine, activer Let's Encrypt, ajouter le proxy inverse ;
- **Nginx** : modèle prêt dans `deploy/nginx.conf`, puis `sudo certbot --nginx -d aiassistant.utilmo.com` ;
- **Apache** : modèle prêt dans `deploy/apache.conf`, puis `sudo certbot --apache -d aiassistant.utilmo.com`.

Si le VPS n'a pas de serveur web, il n'y a rien à faire : le HTTPS est automatique.

## 4. Quand j'ai créé mon compte

Je vous fais signe, et vous lancez :
```bash
sudo ./update.sh --finish-setup
```
(ça retire le code de configuration)

## 5. Plus tard

| Besoin | Commande |
|---|---|
| Installer une nouvelle version | `sudo ./update.sh` |
| Voir les journaux | `docker compose logs --since 1h app` |

Sauvegardes : elles sont dans `/var/backups/assistant-immobilier`. **Copiez-les régulièrement hors du VPS, avec le fichier `.env`** : sans lui, les liens CRM des courtiers ne peuvent pas être relus.

Ne partagez jamais le fichier `.env` par courriel ou clavardage.

Si quelque chose bloque, envoyez-moi ce qu'affiche le script, ou les dernières lignes de `docker compose logs app`.

Merci !

---
*Référence technique complète (prérequis, restauration, dépannage) : `docs/08_SELF_HOSTING.md`.*
