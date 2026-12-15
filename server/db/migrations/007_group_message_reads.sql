-- Messagerie de groupe V2 : dernier message lu par utilisateur et par groupe.
CREATE TABLE `group_message_reads` (
  `user_id` int NOT NULL,
  `group_id` int NOT NULL,
  `last_read_message_id` int NOT NULL,
  PRIMARY KEY (`user_id`, `group_id`),
  CONSTRAINT `gmr_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `gmr_group_fk` FOREIGN KEY (`group_id`) REFERENCES `user_groups` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
