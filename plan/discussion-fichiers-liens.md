# Plan : fichiers et liens dans la discussion

Demande de Romain (2026-12-15) : pouvoir envoyer des fichiers dans la discussion du groupe, et un panneau à droite de la page `/discussion` qui liste les fichiers envoyés et les liens partagés.

Suite de `messagerie-groupes.md` (décision 2 « pièces jointes : non en V1 » : on les ajoute maintenant).

## Choix par défaut (à changer si besoin)

- Types acceptés, reconnus **par le contenu** (pas l'extension ni le type annoncé) :
  - images : JPEG, PNG, WebP (`lib/imageType.js`) ;
  - PDF : commence par `%PDF-` ;
  - Word, Excel, PowerPoint (`.docx`, `.xlsx`, `.pptx`) : archive ZIP (`PK\x03\x04`) qui contient `[Content_Types].xml`, et extension cohérente ;
  - texte (`.txt`, `.md`) : UTF-8 valide, sans octet nul.
- 10 Mo par fichier, 5 fichiers par message.
- **Fichiers privés au groupe** : rangés dans `server/storage/messages/` (hors de `/uploads`, jamais servi en statique, ignoré par git), téléchargeables seulement par l'API, avec `canReadGroupMessages`.
- Message supprimé : ses fichiers disparaissent des listes et ne sont plus téléchargeables (fichiers gardés sur le disque pour la modération).

## Contrat

### Base : `server/db/migrations/008_group_message_attachments.sql`

```sql
CREATE TABLE `group_message_attachments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `message_id` int NOT NULL,
  `group_id` int NOT NULL,
  `original_name` varchar(255) NOT NULL,
  `stored_name` varchar(100) NOT NULL,
  `mime` varchar(100) NOT NULL,
  `size` int NOT NULL,
  `kind` enum('image','file') NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `group_id_id` (`group_id`, `id`),
  CONSTRAINT `gma_message_fk` FOREIGN KEY (`message_id`) REFERENCES `group_messages` (`id`) ON DELETE CASCADE,
  CONSTRAINT `gma_group_fk` FOREIGN KEY (`group_id`) REFERENCES `user_groups` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### Format d'un message

Le message du contrat gagne un champ `attachments` (tableau vide si aucun, et vide pour un message supprimé) :

```json
"attachments": [
  { "id": 12, "name": "rapport.pdf", "mime": "application/pdf", "size": 183204, "kind": "file" }
]
```

### Routes (sous `/api/groups`, après `verifyToken`)

| Méthode | Route | Rôle |
|---|---|---|
| `POST` | `/:id/messages` | Accepte toujours du JSON `{ body }`, **et** du `multipart/form-data` : champ `body` (facultatif s'il y a au moins un fichier) et champ `files` (0 à 5). `201 { message }` avec ses `attachments`. 400 : type refusé, trop lourd, trop de fichiers, ni texte ni fichier. |
| `GET` | `/:id/attachments/:attachmentId` | Le fichier. `canReadGroupMessages` sinon 403 ; 404 si inconnu, d'un autre groupe, ou si son message est supprimé. En-têtes : `Content-Type` = type détecté, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition: inline` pour les images, `attachment; filename*=UTF-8''…` pour le reste. |
| `GET` | `/:id/files?before=<attachmentId>&limit=50` | Panneau « Fichiers » : `200 { files, has_more }`, du plus récent au plus ancien. Un fichier : `{ id, message_id, name, mime, size, kind, created_at, author: { id, name } \| null }`. |
| `GET` | `/:id/links?limit=100` | Panneau « Liens » : `200 { links }`, du plus récent au plus ancien. Un lien : `{ url, message_id, created_at, author }`. Seulement `http://` et `https://`, extraits du texte des messages non supprimés, dédoublonnés par message. |

Droits de lecture des 3 routes `GET` : `canReadGroupMessages`. Le temps réel (`message:new`, `message:updated`) transporte le message avec ses `attachments`.

### Front

- Une image ou un fichier se télécharge par `api` (avec le token), en `blob`, puis `URL.createObjectURL` ; libérer l'URL au démontage.
- Les liens dans les bulles deviennent cliquables (`http`/`https` seulement, `target="_blank" rel="noopener noreferrer"`), le reste reste du texte.

## Répartition

| Worker | Agent | Fichiers |
|---|---|---|
| serveur | claude (sécurité des fichiers) | migration 008, `server/lib/fileType.js`, `server/lib/messageStorage.js`, `server/middleware/uploadMessageFiles.js`, `server/controllers/groupMessageController.js`, `server/controllers/groupAttachmentController.js`, `server/routes/groupRoutes.js`, `.gitignore`, `server/test/api/groupAttachments.test.js`, `server/lib/fileType.test.js` |
| front | copilot | `frontend/src/api/groupMessages.js`, `frontend/src/components/Groups/GroupChat.jsx`, `frontend/src/components/Groups/ChatAttachment.jsx`, `frontend/src/components/Groups/ChatSidePanel.jsx`, `frontend/src/components/Groups/linkify.jsx`, `frontend/src/routes/Discussion.jsx` |

## Vérification

- Tests serveur : faux PDF (HTML renommé) refusé ; `.docx` qui n'est pas une archive Office refusé ; 6 fichiers → 400 ; 11 Mo → 400 ; membre d'un autre groupe → 403 au téléchargement ; message supprimé → 404 ; en-têtes de téléchargement présents ; liens extraits (et pas `javascript:`).
- Dans l'appli : envoyer une image et un PDF, les voir dans le fil et dans le panneau, les ouvrir ; coller un lien, le voir cliquable et dans le panneau ; le panneau tient à droite sur grand écran et se replie sur petit écran.
