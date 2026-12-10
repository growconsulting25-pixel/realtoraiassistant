# Ma checklist — mise en ligne de l'assistant immobilier

L'équipe technique s'occupe du serveur (leur guide : `09_GUIDE_EQUIPE_TECHNIQUE.md`). Voici ce qui reste de mon côté.

## Avant la mise en ligne
- [ ] J'envoie à l'équipe l'archive `utilmo-assistant-immobilier.zip` (ou l'accès GitHub) et le guide `09_GUIDE_EQUIPE_TECHNIQUE.md`.
- [ ] Je décide pour l'IA :
  - **Guidé seulement** (aucun coût) : rien à faire ;
  - **Intelligent** : je crée une clé API sur console.anthropic.com, avec une limite de dépenses mensuelle, et je la remets **directement** à l'équipe (elle va dans le fichier `.env`, puis `sudo ./update.sh`). Jamais dans un clavardage.
- [ ] Je révoque la clé API Utilmo que j'ai collée dans une conversation (`api-tokens.php`).

## Le jour J (quand l'équipe me confirme que c'est en ligne)
- [ ] J'ouvre https://aiassistant.utilmo.com/app/ et j'entre le code de configuration reçu de l'équipe, mon courriel et un mot de passe. Ça crée mon compte administrateur et la démo Utilmo.
- [ ] Je fais signe à l'équipe pour qu'ils lancent `sudo ./update.sh --finish-setup`.
- [ ] Je vérifie la démo : https://aiassistant.utilmo.com/demo, avec une conversation complète.
- [ ] Si j'ai choisi l'IA : Apparence → Intelligence → « Tester l'IA ».

## Les réponses partagées
- [ ] Plateforme → **Révision des réponses** : je fais approuver les réponses réglementées (financement, fiscalité, contrats…) par une personne qualifiée. Tant qu'elles ne sont pas publiées, le bot dirige vers le courtier ou un professionnel.

## Pour chaque courtier
1. Plateforme → **Nouveau courtier** : nom, agence, coordonnées, secteurs, puis **Configurer maintenant**.
2. **Apparence** : logo, avatar, couleurs, message d'accueil, mode Guidé ou Intelligent.
3. **Profil du courtier** : lien vers sa politique de confidentialité (obligatoire), commission, partenaires, notes par secteur.
4. **Réponses (FAQ)** : ses réponses à lui (services, territoire…).
5. **Utilmo CRM** :
   - je choisis « Utilmo CRM (webhook) » et je colle son lien webhook (Utilmo → Profil → Webhook interne) ;
   - je clique **Tester la connexion** ;
   - j'ajoute ses plans d'action et ses types de lead.
6. **Installation** :
   - j'ajoute son domaine ;
   - j'envoie **son code** à son webmestre, ou je le colle moi-même sur son site ;
   - je clique **Vérifier l'installation**, puis **Activer**.
7. Je fais une conversation test sur son site (fenêtre privée, vrai courriel) et je vérifie que le lead arrive dans Utilmo.

## Mises à jour
Quand le bot est modifié, je préviens l'équipe : ils lancent `sudo ./update.sh`. Les accès au VPS, les mots de passe et les sauvegardes restent chez eux.
