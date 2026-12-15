import { pool } from "../lib/db.js";
import {
  canDeleteGroupMessage,
  canEditGroupMessage,
  canPostGroupMessage,
  canReadGroupMessages,
} from "../lib/access.js";
import { emitMessageDeleted, emitMessageNew, emitMessageUpdated } from "../lib/realtime.js";
import { detectFileType } from "../lib/fileType.js";
import { removeMessageFile, saveMessageFile } from "../lib/messageStorage.js";

const serverError = (res, label, error) => {
  console.error(label, error);
  res.status(500).json({ message: "Erreur serveur" });
};

const toAttachmentJson = (attachment) => ({
  id: attachment.id,
  name: attachment.original_name,
  mime: attachment.mime,
  size: attachment.size,
  kind: attachment.kind,
});

// Exportée pour le temps réel : can_delete est recalculé pour chaque destinataire.
// Reste synchrone : les pièces jointes doivent déjà être sur la ligne
// (row.attachments, voir withAttachments). Un message supprimé n'en montre aucune.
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
  attachments: row.deleted_at == null ? (row.attachments ?? []).map(toAttachmentJson) : [],
});

// Ajoute à chaque ligne de message ses pièces jointes (row.attachments), en une
// seule requête pour toute la liste plutôt qu'une par message
export const withAttachments = async (rows) => {
  if (rows.length === 0) return rows;
  const [attachments] = await pool.query(
    `SELECT id, message_id, original_name, mime, size, kind
     FROM group_message_attachments
     WHERE message_id IN (?)
     ORDER BY id`,
    [rows.map((row) => row.id)]
  );
  for (const row of rows) {
    row.attachments = attachments.filter((attachment) => attachment.message_id === row.id);
  }
  return rows;
};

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
  if (message) await withAttachments([message]);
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
    const page = await withAttachments(rows.slice(0, limit).reverse());
    const messages = page.map((row) => toMessageJson(row, req.user));
    res.status(200).json({ messages, has_more: hasMore });
  } catch (error) {
    serverError(res, "Erreur chargement des messages:", error);
  }
};

// Nom d'origine gardé pour l'affichage : sans chemin ni caractère de contrôle,
// 255 caractères au plus (taille de la colonne)
const cleanOriginalName = (name, ext) => {
  const base = String(name ?? "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return (base || `fichier${ext}`).slice(0, 255);
};

// Écrit les fichiers puis le message et ses pièces jointes dans une
// transaction : au moindre échec, rien ne reste, ni en base ni sur le disque
const saveMessageWithFiles = async (groupId, userId, body, files) => {
  const storedNames = [];
  const connection = await pool.getConnection();
  try {
    for (const file of files) {
      storedNames.push(await saveMessageFile(file.buffer, file.type.ext));
    }
    await connection.beginTransaction();
    const [result] = await connection.query(
      "INSERT INTO group_messages (group_id, author_id, body) VALUES (?, ?, ?)",
      [groupId, userId, body]
    );
    if (files.length > 0) {
      await connection.query(
        `INSERT INTO group_message_attachments
           (message_id, group_id, original_name, stored_name, mime, size, kind)
         VALUES ?`,
        [
          files.map((file, index) => [
            result.insertId,
            groupId,
            cleanOriginalName(file.originalname, file.type.ext),
            storedNames[index],
            file.type.mime,
            file.size,
            file.type.kind,
          ]),
        ]
      );
    }
    await connection.commit();
    return result.insertId;
  } catch (error) {
    await connection.rollback().catch(() => {});
    await Promise.all(storedNames.map(removeMessageFile));
    throw error;
  } finally {
    connection.release();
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

    // Tous les fichiers sont vérifiés avant d'en écrire un seul : un fichier
    // refusé fait refuser tout le message
    const files = (req.files ?? []).map((file) => ({
      ...file,
      type: detectFileType(file.buffer, file.originalname),
    }));
    const refused = files.find((file) => !file.type);
    if (refused) {
      return res.status(400).json({
        message: `Type de fichier refusé : ${cleanOriginalName(refused.originalname, "")}. Acceptés : images (JPG, PNG, WebP), PDF, Word, Excel, PowerPoint, texte (.txt, .md)`,
      });
    }

    const messageId = await saveMessageWithFiles(groupId, req.user.id, req.body.body ?? "", files);
    const row = await getMessage(groupId, messageId);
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
