-- Fichiers joints aux messages de groupe. Le fichier lui-même est rangé dans
-- server/storage/messages/ sous stored_name (nom choisi par le serveur) ;
-- original_name ne sert qu'à l'affichage et au téléchargement.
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
