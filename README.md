# Gestion de flotte — Feu et Transmission

Application web francophone à déployer sur Vercel : interface statique, accueil avec les choix **Feu** et **Transmission**, et API serverless Node.js. Les données sont stockées dans le dépôt GitHub configuré, un fichier JSON par parc : `data/feu.json` et `data/transmission.json`. Chaque fichier contient les véhicules (y compris les annonces et leurs historiques), l’état des écoles, la liste de distribution des e-mails et leurs versions.

## Prérequis

- Un compte GitHub et un compte Vercel.
- Un dépôt GitHub privé recommandé (les données de flotte et adresses e-mail sont dans ce dépôt).
- Facultatif : identifiants d'un serveur SMTP pour envoyer les e-mails d'annonce.

## 1. Créer un token GitHub

1. Dans GitHub, ouvrez **Settings → Developer settings → Personal access tokens → Fine-grained tokens**, puis créez un token.
2. Choisissez comme propriétaire de ressource celui du dépôt, limitez l’accès à ce dépôt uniquement, puis accordez **Contents: Read and write** dans les permissions du dépôt. Ce droit permet à l’API de lire les JSON et d’enregistrer une nouvelle version.
3. Définissez une expiration raisonnable, créez le token, puis copiez-le immédiatement. Ne le placez jamais dans le code, dans le dépôt ou dans le frontend.

## 2. Déployer le projet

1. Déposez le contenu du projet (`public/`, `api/`, `data/`, `package.json`, `vercel.json`, `.gitignore`, `.env.example`, `README.md`) dans votre dépôt GitHub. Les deux fichiers JSON de données initialisés sont inclus.
2. Importez ce dépôt dans Vercel (**Add New → Project**) et gardez les réglages par défaut adaptés à l’application Node.js sans étape de compilation frontend.
3. Dans **Settings → Environment Variables**, définissez :
   - `GITHUB_TOKEN` : le token fine-grained ci-dessus.
   - `GITHUB_REPO` : `propriétaire/nom-du-dépôt`.
   - `GITHUB_BRANCH` : branche de données, par exemple `data` (si omise, `main`). La branche doit exister dans le dépôt et contenir les fichiers de démarrage `data/feu.json` et `data/transmission.json` (copiez-les dans la branche choisie avant le premier appel API).
   - `GITHUB_DATA_DIR` : facultatif, `data` par défaut.
4. Redéployez après l’ajout ou la modification des variables.

Le token est utilisé uniquement côté serveur Vercel et jamais transmis au navigateur. Gardez les données privées : un dépôt **privé est fortement recommandé**. Les véhicules et métadonnées, ainsi que les adresses e-mail enregistrées dans la liste de distribution, seront stockés dans GitHub.

## Branche de données et déploiements

Chaque sauvegarde acceptée modifie le JSON par l’API GitHub Contents et crée un commit. Un commit sur une branche reliée à Vercel peut déclencher un nouveau déploiement, y compris à répétition lors des sauvegardes. Pour éviter cela, configurez `GITHUB_BRANCH=data` et créez cette branche dédiée aux données, distincte de la branche de code. Autre possibilité : configurez une **Ignored Build Step** dans les réglages Git Vercel (ou une commande d’ignorance des builds dans `vercel.json`, si prise en charge par la version et le projet) afin que les changements sur la branche de données ne déclenchent pas de build. Par exemple, la commande peut ignorer les déploiements dont `VERCEL_GIT_COMMIT_REF` vaut `data`, tout en laissant passer les autres branches. Vérifiez ce comportement dans les réglages de votre projet avant mise en production.

## Envoi d'annonces par e-mail (facultatif)

Pour activer l’envoi SMTP, configurez `SMTP_HOST`, `SMTP_PORT` (587 habituellement), `SMTP_SECURE` (`true` si TLS implicite), `SMTP_USER`, `SMTP_PASS` et `SMTP_FROM` dans Vercel. Sans ces paramètres, la sauvegarde des annonces reste disponible, mais l’envoi renvoie un message de configuration manquante.

## API et résolution des conflits

Le frontend appelle `POST /api` avec `{method, arg, parc}`. Les actions `getData`, `saveVehicle`, `saveSchoolState`, `getDistributionList`, `saveDistributionList` et `sendAnnouncementEmail` restent compatibles avec l’interface. L’API utilise `fetch` natif et l’API GitHub Contents : lecture du contenu et `sha`, puis mise à jour avec ce `sha`. En cas de conflit d’écriture (HTTP 409/422), elle relit le fichier, réapplique la logique de fusion des véhicules/listes et réessaie jusqu’à quatre tentatives. Les conflits applicatifs portant sur le même enregistrement continuent d’être renvoyés au frontend.

## Sécurité et sauvegardes

- N’ajoutez jamais le token GitHub, un fichier `.env` ou des secrets SMTP au dépôt. `.gitignore` exclut les fichiers d’environnement.
- Toute sauvegarde produit un commit contenant l’état JSON correspondant. Les commits ne sont pas chiffrés : protégez l’accès au dépôt et contrôlez les droits de ses collaborateurs.
- Prévoyez une politique de sauvegarde/rétention du dépôt et évitez d’y conserver des données personnelles au-delà de la durée nécessaire.
- SMTP demeure facultatif; le stockage applicatif repose exclusivement sur l’API GitHub Contents.
