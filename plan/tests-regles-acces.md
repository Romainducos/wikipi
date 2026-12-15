# Plan : tests automatisés des règles d'accès

Branche : `feature/tests-acces`, à partir de `fix/droits-groupe`.

## Pourquoi

Toutes les règles de droits (qui voit, crée, modifie, supprime, valide quoi) sont centralisées dans `server/lib/access.js`, mais elles n'ont été vérifiées qu'à la main, avec `curl` et plusieurs comptes. Chaque nouvelle règle (comme les droits liés au groupe) risque de casser une ancienne sans que personne ne le voie.

`access.js` ne contient que des fonctions pures : elles prennent un `user` et un projet / une doc, et renvoient un booléen ou une condition SQL. On peut donc les tester **sans base de données ni serveur**, en quelques millisecondes.

## Outil

- `node:test` et `node:assert`, intégrés à Node : aucune dépendance à installer.
- `server/package.json` : `"test": "node --test"` (Node trouve tout seul les fichiers `*.test.js`).

## Fichier `server/lib/access.test.js`

Des utilisateurs types, réutilisés dans tous les tests :

| Nom | Rôle | Groupe |
|---|---|---|
| `superadmin` | superadmin | aucun |
| `admin` | admin | aucun |
| `modo` | modo | aucun |
| `owner` | member | owner du groupe 1 |
| `membre` | member | membre du groupe 1 |
| `autreGroupe` | member | membre du groupe 2 |
| `sansGroupe` | member | aucun |

Pour chaque règle, une matrice « qui → attendu » :

1. **`isAdminRole`** : admin et superadmin oui, les autres non.
2. **`visibleProjectsCondition`** : `1 = 1` pour les admins ; sinon, la bonne condition avec l'alias demandé et les paramètres `[id, group_id]` (`null` si pas de groupe).
3. **`canManageProject`** : créateur, owner du groupe du projet, admins ; pas un simple membre, pas l'owner d'un autre groupe.
4. **`canCreateDocumentation`** : admins partout ; membres du groupe du projet ; créateur du projet s'il est dans un groupe ; **pas** les modos hors groupe, **pas** les utilisateurs sans groupe (même créateurs), **pas** un autre groupe.
5. **`canEditDocumentation`** : admins et modos partout ; auteur membre du groupe ; owner du groupe ; créateur du projet dans un groupe ; **pas** un membre du groupe qui n'est pas l'auteur ; **pas** l'auteur s'il a quitté le groupe.
6. **`canDeleteDocumentation`** : ce qui précède, plus ceux qui gèrent le projet.
7. **`canReviewProposal`** : identique à `canEditDocumentation`.
8. **`reviewableProposalsCondition`** : `1 = 1` pour les admins et modos, `1 = 0` sans groupe, la bonne condition pour un owner et pour un membre.
9. **`canManageGroup`** : owner de ce groupe et admins ; pas l'owner d'un autre groupe ni un membre.

## Cohérence SQL / JavaScript

`reviewableProposalsCondition` (filtre SQL de la liste) et `canReviewProposal` (contrôle sur une proposition) doivent dire la même chose, sinon une proposition apparaît dans la liste mais renvoie un 403 au clic, ou l'inverse. Un test évalue la condition SQL sur des lignes factices (petit interpréteur limité aux formes produites par `access.js`) et compare au résultat de `canReviewProposal`.

## Hors périmètre (plus tard)

- Tests d'API de bout en bout (Express + base de test `wikipi_claude_test`) : utiles, mais il faut une base dédiée et un jeu de données. À faire dans un second temps.
- ~~CI GitHub Actions qui lance `npm test` à chaque push.~~ Fait sur `feature/ci` (`.github/workflows/tests.yml`).

## Vérification

- `npm test` dans `server/` : tout passe.
- Casser volontairement une règle (ex. retirer `isModerator` de `canEditDocumentation`) : au moins un test échoue.
