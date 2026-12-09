# Mise en ligne — Checklist du responsable (vous + Claude)

L'équipe technique s'occupe du serveur (guide : `09_GUIDE_EQUIPE_TECHNIQUE.md`). Voici ce qui reste de votre côté.

## Avant la mise en ligne
- [ ] Transmettre à l'équipe : l'archive `utilmo-assistant-immobilier.zip` (ou l'accès GitHub) et le guide `09_GUIDE_EQUIPE_TECHNIQUE.md`.
- [ ] Décider pour l'IA :
  - **Guidé seulement** (aucun coût) → rien à faire ;
  - **Intelligent** → créer une clé API sur console.anthropic.com (avec une limite de dépenses mensuelle) et la remettre **directement** à l'équipe pour le `.env` (jamais dans un clavardage).
- [ ] Révoquer la clé API Utilmo collée dans la conversation précédente (`api-tokens.php`).

## Le jour J (après le message de l'équipe)
- [ ] Ouvrir https://aiassistant.utilmo.com/app/, entrer le `SETUP_TOKEN`, votre courriel et un mot de passe → crée le compte administrateur Utilmo et la démo.
- [ ] Confirmer à l'équipe pour qu'elle retire le `SETUP_TOKEN`.
- [ ] Vérifier la démo : https://aiassistant.utilmo.com/demo → une conversation complète.
- [ ] (Si IA) Apparence → Intelligence → « Tester l'IA ».

## Réviser les réponses partagées
- [ ] Plateforme → **Révision des réponses** : faire approuver les réponses réglementées (financement, fiscalité, contrats…) par une personne qualifiée. Tant qu'elles ne sont pas publiées, le bot dirige vers le courtier ou un professionnel.

## Pour chaque courtier
1. Plateforme → **Nouveau courtier** : nom, agence, coordonnées, secteurs → **Configurer maintenant**.
2. **Apparence** : logo, avatar, couleurs, message d'accueil, mode Guidé ou Intelligent.
3. **Profil du courtier** : politique de confidentialité (lien obligatoire), commission, partenaires, notes par secteur.
4. **Réponses (FAQ)** : ses réponses à lui (services, territoire…).
5. **Utilmo CRM** : « Utilmo CRM (webhook) » → coller son lien webhook (Utilmo → Profil → Webhook interne) → **Tester la connexion** → plans d'action / types de lead.
6. **Installation** : ajouter son domaine, envoyer **son code** à son webmestre (ou le coller vous-même), puis **Vérifier l'installation** → **Activer**.
7. Faire une conversation test sur son site (fenêtre privée, vrai courriel) et vérifier le lead dans Utilmo.

## Ce que Claude peut faire avec vous
- Ajuster le bot, les questions, le tableau de bord, le connecteur Utilmo.
- Lire les journaux Netlify tant que la version de test y reste.
- Préparer les mises à jour : l'équipe n'a qu'à relancer `git pull && docker compose up -d --build`.

Claude n'a pas accès au VPS : l'installation, les mots de passe et les sauvegardes restent chez votre équipe.
