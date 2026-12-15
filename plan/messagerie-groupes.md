# Plan : messagerie de groupe

Objectif : chaque groupe a un fil de discussion dans WikiPi, pour que les échanges du projet restent à côté des docs et sur les serveurs de l'école.

Équipe : 3 ou 4 devs. Durée visée : environ une semaine calendaire pour V1 + V2.

- **V1** : historique et envoi par REST, rafraîchissement toutes les 5 s. Suffit pour une démo.
- **V2** : temps réel avec Socket.io, messages non lus, badge dans la barre de navigation.

Les routes REST de la V1 restent en V2 : le temps réel s'ajoute dessus, on ne jette rien.

---

## 0. Décisions à faire valider par les profs (avant le contrat)

| # | Question | Proposition |
|---|---|---|
| 1 | Les modos et les admins peuvent-ils **lire** les discussions de groupe ? | Oui, pour la modération, et c'est **affiché** en haut du fil (« Les modérateurs peuvent lire cette discussion »). Sinon, ils ne voient que les messages signalés. |
| 2 | Pièces jointes ? | Non en V1. Plus tard, on reprendra la sécurisation des uploads (`fix/securite-uploads`). |
| 3 | Messages privés entre deux personnes ? | Hors périmètre. |
| 4 | Durée de conservation, et que deviennent les messages d'un compte supprimé ? | Conservés tant que le groupe existe. Ceux d'un compte supprimé sont anonymisés (« Utilisateur supprimé »). |
| 5 | Modifier un message après envoi ? | Oui, pendant 15 min, avec la mention « modifié ». Sinon, seulement supprimer. |

Tant que ces points ne sont pas tranchés, on code avec les propositions ci-dessus. Le point 1 change seulement `canReadGroupMessages`.

---

## 1. Contrat (à merger en premier)

Il fige la forme des données pour que le back et le front avancent en parallèle. On ne le modifie que par une PR relue par tout le monde.

### Base de données : `server/db/migrations/006_group_messages.sql`

```sql
CREATE TABLE `group_messages` (
  `id` int NOT NULL AUTO_INCREMENT,
  `group_id` int NOT NULL,
  `author_id` int NULL,              -- NULL = compte supprimé (anonymisé)
  `body` varchar(2000) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `edited_at` timestamp NULL DEFAULT NULL,
  `deleted_at` timestamp NULL DEFAULT NULL,
  `deleted_by` int NULL,
  PRIMARY KEY (`id`),
  -- pagination : derniers messages d'un groupe
  KEY `group_id_id` (`group_id`, `id`),
  CONSTRAINT `group_messages_group_fk` FOREIGN KEY (`group_id`) REFERENCES `user_groups` (`id`) ON DELETE CASCADE,
  CONSTRAINT `group_messages_author_fk` FOREIGN KEY (`author_id`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `group_messages_deleted_by_fk` FOREIGN KEY (`deleted_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

- **Suppression logique** (`deleted_at`) : la modération garde une trace, et le fil affiche « Message supprimé » au lieu d'un trou.
- `utf8mb4` : obligatoire pour les emojis.
- Ne pas toucher à `server/db/schema.sql` : c'est la base de départ (3 tables), `db/migrate.js` le joue sur une base vide puis applique toutes les migrations. Y ajouter la table ferait planter une base neuve (la clé étrangère vers `user_groups`, créée par la migration 002, n'existe pas encore).

V2 seulement, dans une migration `007_group_message_reads.sql` :

```sql
CREATE TABLE `group_message_reads` (
  `user_id` int NOT NULL,
  `group_id` int NOT NULL,
  `last_read_message_id` int NOT NULL,
  PRIMARY KEY (`user_id`, `group_id`),
  CONSTRAINT `gmr_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `gmr_group_fk` FOREIGN KEY (`group_id`) REFERENCES `user_groups` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### Format d'un message (JSON)

```json
{
  "id": 42,
  "group_id": 3,
  "author": { "id": 7, "name": "RomainDucos", "avatar_url": "/uploads/avatars/7-....jpg" },
  "body": "On se répartit la doc d'install ?",
  "created_at": "2026-12-15T16:20:00.000Z",
  "edited_at": null,
  "deleted": false,
  "can_delete": true
}
```

- Compte supprimé : `"author": null`, affiché « Utilisateur supprimé ».
- Message supprimé : `"deleted": true` et `"body": ""`. Le texte n'est jamais renvoyé au front, même aux modos (ils le voient dans la page Modération si besoin).
- `can_delete` est calculé par le serveur avec `access.js`. Le front ne recalcule pas les droits, il affiche ou masque le bouton.

### Routes REST (sous `/api/groups`, après `verifyToken`)

| Méthode | Route | Rôle | Réponses |
|---|---|---|---|
| `GET` | `/:id/messages?before=<messageId>&limit=50` | Les 50 messages avant `before` (ou les derniers), du plus ancien au plus récent. | `200 { messages, has_more }`, `403`, `404` |
| `POST` | `/:id/messages` | Corps `{ body }`. | `201 { message }`, `400` (vide ou > 2000), `403`, `429` |
| `PUT` | `/:id/messages/:messageId` | Corps `{ body }`, auteur seulement, dans les 15 min. | `200 { message }`, `400`, `403`, `404` |
| `DELETE` | `/:id/messages/:messageId` | Suppression logique. | `200 { message }`, `403`, `404` |

- `limit` borné à 1–100 côté serveur.
- `:messageId` validé comme `:id` (`router.param("messageId", validateIdParam)`).
- Erreurs au format habituel : `{ message: "..." }`.

### Événements Socket.io (V2)

| Sens | Événement | Contenu |
|---|---|---|
| serveur → client | `message:new` | le message (format ci-dessus, `can_delete` calculé pour chaque destinataire) |
| serveur → client | `message:updated` | le message modifié |
| serveur → client | `message:deleted` | `{ id, group_id }` |
| serveur → client | `group:left` | `{ group_id }` : on vient d'être retiré du groupe, le front ferme le fil |

Les clients n'**envoient** pas de messages par le socket : l'envoi passe toujours par `POST` (validation, droits et limite de débit au même endroit). Le socket ne sert qu'à diffuser.

---

## 2. Règles d'accès : `server/lib/access.js`

`user` contient déjà `group_id` et `group_role` (chargés par `verifyToken`).

- **`canReadGroupMessages(user, groupId)`** : membre de ce groupe ; admins et modos selon la décision 1.
- **`canPostGroupMessage(user, groupId)`** : membre de ce groupe **uniquement**. Un admin ou un modo qui n'est pas dans le groupe lit mais n'écrit pas.
- **`canEditGroupMessage(user, message)`** : auteur, s'il est toujours dans le groupe, message non supprimé et envoyé il y a moins de 15 min.
- **`canDeleteGroupMessage(user, message)`** : auteur toujours dans le groupe, owner du groupe, modos, admins.

Tests dans `access.test.js`, avec les utilisateurs types déjà définis (`owner`, `membre`, `autreGroupe`, `sansGroupe`, `modo`, `admin`, `superadmin`), plus deux cas :
- auteur qui a quitté le groupe : ne lit plus, ne modifie plus, ne supprime plus ;
- message de plus de 15 min : modification refusée.

---

## 3. Backend REST (V1)

- `server/controllers/groupMessageController.js` : `listMessages`, `postMessage`, `updateMessage`, `deleteMessage`.
  - Une fonction `toMessageJson(row, user)` produit le format du contrat et calcule `can_delete`.
  - Pagination : `WHERE group_id = ? AND id < ? ORDER BY id DESC LIMIT ?+1`, puis on inverse. Le `+1` sert à savoir s'il en reste (`has_more`).
- `server/validators/groupMessageValidators.js` : `body` obligatoire, `trim`, 1 à 2000 caractères.
- Limite de débit par utilisateur (comme `avatarLimiter`) : 30 messages par minute, réglable avec `MESSAGE_RATE_LIMIT`.
- Routes ajoutées dans `server/routes/groupRoutes.js`.
- Tests d'API sur une mini-app (même méthode que `middleware/uploadAvatar.test.js`), ou sur la base de test `wikipi_claude_test` si elle est prête :
  - un membre lit et écrit ;
  - un utilisateur d'un autre groupe reçoit un 403 ;
  - un message vide ou de plus de 2000 caractères reçoit un 400 ;
  - la suppression masque le texte ;
  - la pagination renvoie les bons messages avec le bon `has_more`.

## 4. Frontend (V1)

- Onglet « Discussion » dans `frontend/src/routes/Group.jsx`, composant `components/Groups/GroupChat.jsx`.
  - Liste des messages : avatar, nom, heure, « modifié », « Message supprimé ».
  - Zone de saisie : Entrée envoie, Maj+Entrée fait un saut de ligne, compteur à partir de 1800 caractères.
  - « Charger les messages précédents » en haut (`before` = id du plus ancien affiché).
  - Bouton supprimer si `can_delete`, modifier si auteur et moins de 15 min.
  - Rafraîchissement toutes les 5 s quand l'onglet est visible (`document.visibilityState`), arrêté sinon.
- **Affichage sûr** : le `body` est affiché comme du **texte** (`{message.body}` dans le JSX, avec `whitespace-pre-wrap`), jamais avec `dangerouslySetInnerHTML`. Si on veut du Markdown plus tard : `react-markdown` sans `rehype-raw`.
- Le dev front peut commencer tout de suite avec des messages en dur au format du contrat, puis brancher l'API quand elle est mergée.

## 5. Temps réel et non lus (V2)

- `socket.io` côté serveur, `socket.io-client` côté front.
- **Authentification à la connexion** : le token JWT est passé dans `auth: { token }`, vérifié avec la même logique que `verifyToken`. Connexion refusée sinon.
- À la connexion, le socket rejoint le canal `group:<group_id>` si `canReadGroupMessages`.
- Après un `POST`, `PUT` ou `DELETE` réussi, le contrôleur émet l'événement dans le canal du groupe.
- **Retrait du groupe** (`removeMember`, l'utilisateur quitte, groupe supprimé) : le serveur sort les sockets de l'utilisateur du canal et émet `group:left`. Sinon, un ancien membre continue de recevoir les messages.
- CORS du socket : mêmes origines que l'API (`frontendUrls`).
- Non lus : `GET /api/groups/me/messages/unread-count` et `PUT /api/groups/:id/messages/read { last_read_message_id }`. Badge dans `NavigationBar.jsx`, sur le même modèle que `countMyInvitations`.
- Déploiement : le reverse proxy doit transmettre les en-têtes `Upgrade` et `Connection` sur `/socket.io/`. Avec un seul serveur Node, aucun adaptateur Redis n'est nécessaire.

## 6. Modération

- Un message supprimé par un modo ou un admin apparaît dans l'onglet Activité de la page Modération (qui, quand, quel groupe).
- Plus tard, si besoin : un bouton « Signaler » qui envoie le message dans la page Modération.

---

## Répartition et branches

| Qui | Branche (depuis `develop`) | Contenu | Dépend de |
|---|---|---|---|
| Romain | `feature/messages-contrat` | Migration 006, règles `access.js` + tests, ce plan à jour | décisions 0 |
| Dev 2 | `feature/messages-api` | Section 3 | contrat mergé |
| Dev 3 | `feature/messages-ui` | Section 4 (données en dur, puis API) | contrat mergé (pas l'API pour commencer) |
| Dev 4 | `feature/messages-realtime` | Section 5 | API mergée |

- PR vers `develop`. La CI (`Tests`) doit être verte, plus une relecture par quelqu'un d'autre que l'auteur. Romain relit les droits.
- Activer la protection de branche sur `develop` avec le check « Tests » obligatoire.
- Si personne n'est à l'aise avec Socket.io, la V1 suffit pour la démo et la V2 passe en bonus.

## Vérification

- `npm test` dans `server/` : tout passe, dont les nouvelles règles et les tests d'API.
- À la main, avec 3 comptes (membre du groupe A, membre du groupe B, modo) :
  - A lit et écrit dans son groupe ; B reçoit un 403 sur le groupe A, même en appelant l'API à la main ;
  - un message `<script>alert(1)</script>` s'affiche en texte, sans s'exécuter ;
  - 31 messages en une minute : le 31ᵉ reçoit un 429 ;
  - V2 : deux navigateurs sur le même groupe, le message apparaît sans recharger ; un membre retiré du groupe ne reçoit plus rien.
