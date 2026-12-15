import { pool } from "../lib/db.js";
import { canPostGroupMessage, canReadGroupMessages } from "../lib/access.js";

const serverError = (res, label, error) => {
  console.error(label, error);
  res.status(500).json({ message: "Erreur serveur" });
};

export const getUnreadCount = async (req, res) => {
  const groupId = req.user.group_id;
  if (groupId == null || !canReadGroupMessages(req.user, groupId)) {
    return res.status(200).json({ count: 0 });
  }

  try {
    const [[row]] = await pool.query(
      `SELECT COUNT(*) AS count
       FROM group_messages gm
       LEFT JOIN group_message_reads gmr
         ON gmr.user_id = ? AND gmr.group_id = gm.group_id
       WHERE gm.group_id = ?
         AND gm.deleted_at IS NULL
         AND (gm.author_id IS NULL OR gm.author_id <> ?)
         AND gm.id > COALESCE(gmr.last_read_message_id, 0)`,
      [req.user.id, groupId, req.user.id]
    );
    res.status(200).json({ count: Number(row.count) });
  } catch (error) {
    serverError(res, "Erreur comptage des messages non lus:", error);
  }
};

export const markAsRead = async (req, res) => {
  const groupId = Number(req.params.id);
  const { last_read_message_id: lastReadMessageId } = req.body;

  if (!Number.isInteger(lastReadMessageId) || lastReadMessageId < 1) {
    return res.status(400).json({ message: "Identifiant de message invalide" });
  }
  if (!canPostGroupMessage(req.user, groupId)) {
    return res.status(403).json({ message: "Vous ne pouvez pas lire cette discussion" });
  }

  try {
    await pool.query(
      `INSERT INTO group_message_reads (user_id, group_id, last_read_message_id)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         last_read_message_id = GREATEST(last_read_message_id, VALUES(last_read_message_id))`,
      [req.user.id, groupId, lastReadMessageId]
    );
    res.status(204).end();
  } catch (error) {
    serverError(res, "Erreur mise à jour des messages lus:", error);
  }
};
