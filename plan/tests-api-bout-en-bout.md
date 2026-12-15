# Plan : tests d'API de bout en bout

Suite de `tests-regles-acces.md` (section « Hors périmètre »). Branche : `feature/tests-api`, depuis `develop`.

## Pourquoi

Les tests unitaires vérifient les règles de `access.js`, mais pas que chaque route les appelle. Une route qui oublie `canEditDocumentation` passe aujourd'hui tous les tests. Il faut tester l'API complète (Express + MySQL), avec de vrais tokens.

## 1. Séparer l'app du démarrage

- `server/app.js` (créé) : construit et exporte l'`app` Express (middlewares, routes, `/uploads`), sans `listen`.
- `server/index.js` : garde la vérification des variables d'environnement, importe `app` et appelle `listen`. Le comportement de `npm start` ne change pas.

## 2. Base de test

- Base dédiée : `TEST_DB_NAME` (en local, `wikipi_claude_test`). Les tests refusent de tourner si ce nom ne contient pas `test` ou `ci`, pour ne jamais vider la vraie base `wikipi`.
- Avant chaque fichier de test : tables vidées, schéma et migrations appliqués (même logique que `db/migrate.js`), puis un jeu de données : les utilisateurs types de `access.test.js` (superadmin, admin, modo, owner et membre du groupe 1, membre du groupe 2, sans groupe), deux groupes, des projets publics, privés et de groupe, des docs.
- Helper `loginAs(nom)` qui renvoie un token JWT valide.
- Sans `TEST_DB_NAME`, les tests d'API sont **ignorés** (`skip`), pas en échec : `npm test` reste utilisable sans MySQL.

## 3. Tests (`server/test/api/*.test.js`)

- **Auth** : inscription, connexion, 401 uniforme (email inconnu et mauvais mot de passe), route protégée sans token → 401.
- **Projets** : chaque utilisateur type ne voit que ses projets visibles ; modification et suppression selon `canManageProject`.
- **Documentations** : création et modification selon le groupe (règle du 2026-12-05) ; un utilisateur d'un autre groupe reçoit un 403 même en appelant l'API directement.
- **Propositions** : liste filtrée par `reviewableProposalsCondition`, et `accept` cohérent avec la liste.
- **Rôles** : la matrice de `page-moderation.md` (admin ne touche pas un admin, personne ne nomme de super admin).
- **Avatar** : à travers l'app complète, un faux PNG renvoie un 400 et une vraie image un 200.

## 4. CI

- `.github/workflows/tests.yml` : service `mysql` (image officielle), variables `TEST_DB_*`, création de la base `wikipi_ci`, puis `npm test`. Les tests d'API tournent donc à chaque push.

## Vérification

- `npm test` sans `TEST_DB_NAME` : les tests unitaires passent, les tests d'API sont ignorés.
- `npm test` avec `TEST_DB_NAME=wikipi_claude_test` : tout passe.
- Mutation : retirer l'appel à `canEditDocumentation` dans le contrôleur → au moins un test d'API échoue.
- CI verte avec le service MySQL.
