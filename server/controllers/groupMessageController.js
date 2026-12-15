import { pool } from "../lib/db.js";
import {
  canDeleteGroupMessage,
  canEditGroupMessage,
  canPostGroupMessage,
  canReadGroupMessages,
} from "../lib/access.js";
import { emitMessageDeleted, emitMessageNew, emitMessageUpdated } from "../lib/realtime.js";

const serverError = (res, label, error) => {
  console.error(label, error);
  res.status(500).json({ message: "Erreur serveur" });
};

// Exportée pour le temps réel : can_delete est recalculé pour chaque destinataire
export const toMessageJson = (row, user) => ({
  id: row.id,
  group_id: row.group_id,
  author:
    row.author_id == null
      ? null
      : { id: row.author_id, name: row.author_name, avatar_url: row.avatar_url },
  body: row.deleted_at == null ? row.body : "",
  created_at: row.created_at,
  edited_at: row.edited_at,
  deleted: row.deleted_at != null,
  can_delete: canDeleteGroupMessage(user, row),
});

const getGroup = async (groupId) => {
  const [[group]] = await pool.query("SELECT id FROM user_groups WHERE id = ?", [groupId]);
  return group;
};

const getMessage = async (groupId, messageId) => {
  const [[message]] = await pool.query(
    `SELECT gm.*, u.name AS author_name, u.avatar_url
     FROM group_messages gm
     LEFT JOIN users u ON u.id = gm.author_id
     WHERE gm.id = ? AND gm.group_id = ?`,
    [messageId, groupId]
  );
  return message;
};

const messageJson = async (groupId, messageId, user) => {
  const message = await getMessage(groupId, messageId);
  return message ? toMessageJson(message, user) : null;
};

export const listMessages = async (req, res) => {
  const groupId = Number(req.params.id);
  const before = req.query.before == null ? null : Number(req.query.before);
  const rawLimit = req.query.limit;
  const parsedLimit = rawLimit == null ? 50 : Number(rawLimit);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(100, Math.max(1, Math.floor(parsedLimit)))
    : 50;

  if (before != null && (!Number.isInteger(before) || before < 1)) {
    return res.status(400).json({ message: "Identifiant de message invalide" });
  }

  try {
    if (!(await getGroup(groupId))) {
      return res.status(404).json({ message: "Groupe introuvable" });
    }
    if (!canReadGroupMessages(req.user, groupId)) {
      return res.status(403).json({ message: "Vous ne pouvez pas lire cette discussion" });
    }

    const [rows] = await pool.query(
      `SELECT gm.*, u.name AS author_name, u.avatar_url
       FROM group_messages gm
       LEFT JOIN users u ON u.id = gm.author_id
       WHERE gm.group_id = ?${before == null ? "" : " AND gm.id < ?"}
       ORDER BY gm.id DESC
       LIMIT ?`,
      before == null ? [groupId, limit + 1] : [groupId, before, limit + 1]
    );
    const hasMore = rows.length > limit;
    const messages = rows
      .slice(0, limit)
      .reverse()
      .map((row) => toMessageJson(row, req.user));
    res.status(200).json({ messages, has_more: hasMore });
  } catch (error) {
    serverError(res, "Erreur chargement des messages:", error);
  }
};

export const postMessage = async (req, res) => {
  const groupId = Number(req.params.id);
  try {
    if (!(await getGroup(groupId))) {
      return res.status(404).json({ message: "Groupe introuvable" });
    }
    if (!canPostGroupMessage(req.user, groupId)) {
      return res.status(403).json({ message: "Vous ne pouvez pas écrire dans cette discussion" });
    }

    const [result] = await pool.query(
      "INSERT INTO group_messages (group_id, author_id, body) VALUES (?, ?, ?)",
      [groupId, req.user.id, req.body.body]
    );
    const row = await getMessage(groupId, result.insertId);
    res.status(201).json({ message: toMessageJson(row, req.user) });
    // Après la réponse : une erreur d'envoi temps réel ne fait pas échouer l'API
    emitMessageNew(groupId, row).catch((error) => console.error("Erreur temps réel:", error));
  } catch (error) {
    serverError(res, "Erreur envoi du message:", error);
  }
};

export const updateMessage = async (req, res) => {
  const groupId = Number(req.params.id);
  const messageId = Number(req.params.messageId);
  try {
    if (!(await getGroup(groupId))) {
      return res.status(404).json({ message: "Groupe introuvable" });
    }

    const message = await getMessage(groupId, messageId);
    if (!message) {
      return res.status(404).json({ message: "Message introuvable" });
    }
    if (!canEditGroupMessage(req.user, message)) {
      return res.status(403).json({ message: "Vous ne pouvez pas modifier ce message" });
    }

    await pool.query(
      "UPDATE group_messages SET body = ?, edited_at = NOW() WHERE id = ? AND group_id = ?",
      [req.body.body, messageId, groupId]
    );
    const row = await getMessage(groupId, messageId);
    res.status(200).json({ message: toMessageJson(row, req.user) });
    emitMessageUpdated(groupId, row).catch((error) => console.error("Erreur temps réel:", error));
  } catch (error) {
    serverError(res, "Erreur modification du message:", error);
  }
};

export const deleteMessage = async (req, res) => {
  const groupId = Number(req.params.id);
  const messageId = Number(req.params.messageId);
  try {
    if (!(await getGroup(groupId))) {
      return res.status(404).json({ message: "Groupe introuvable" });
    }

    const message = await getMessage(groupId, messageId);
    if (!message) {
      return res.status(404).json({ message: "Message introuvable" });
    }
    if (!canDeleteGroupMessage(req.user, message)) {
      return res.status(403).json({ message: "Vous ne pouvez pas supprimer ce message" });
    }

    await pool.query(
      "UPDATE group_messages SET deleted_at = NOW(), deleted_by = ? WHERE id = ? AND group_id = ?",
      [req.user.id, messageId, groupId]
    );
    res.status(200).json({ message: await messageJson(groupId, messageId, req.user) });
    emitMessageDeleted(groupId, messageId);
  } catch (error) {
    serverError(res, "Erreur suppression du message:", error);
  }
};
