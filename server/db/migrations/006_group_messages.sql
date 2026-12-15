-- Messagerie de groupe : un fil de discussion par groupe.
-- Suppression logique (deleted_at) : la modération garde une trace et le fil
-- affiche « Message supprimé » au lieu d'un trou.
-- author_id à NULL = compte supprimé (message anonymisé).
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
