import { pool } from "../lib/db.js";
import { canReadGroupMessages } from "../lib/access.js";
import { readMessageFile } from "../lib/messageStorage.js";

const serverError = (res, label, error) => {
  console.error(label, error);
  res.status(500).json({ message: "Erreur serveur" });
};

// Limite lue dans la requête, ramenée entre 1 et `max`
const readLimit = (raw, fallback, max) => {
  const parsed = raw == null ? fallback : Number(raw);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(1, Math.floor(parsed))) : fallback;
};

// Mêmes vérifications que la lecture des messages : groupe existant (404),
// puis droit de lecture (403). Renvoie false si une réponse est déjà partie.
const checkReadAccess = async (req, res, groupId) => {
  const [[group]] = await pool.query("SELECT id FROM user_groups WHERE id = ?", [groupId]);
  if (!group) {
    res.status(404).json({ message: "Groupe introuvable" });
    return false;
  }
  if (!canReadGroupMessages(req.user, groupId)) {
    res.status(403).json({ message: "Vous ne pouvez pas lire cette discussion" });
    return false;
  }
  return true;
};

const toAuthor = (row) => (row.author_id == null ? null : { id: row.author_id, name: row.author_name });

// filename*=UTF-8''… (RFC 5987) : encodeURIComponent laisse passer ' ( ) *
const encodeFilename = (name) =>
  encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// GET /:id/attachments/:attachmentId : le fichier lui-même
export const downloadAttachment = async (req, res) => {
  const groupId = Number(req.params.id);
  const attachmentId = Number(req.params.attachmentId);
  try {
    if (!(await checkReadAccess(req, res, groupId))) return;

    // Fichier inconnu, d'un autre groupe ou d'un message supprimé : 404
    const [[attachment]] = await pool.query(
      `SELECT a.*
       FROM group_message_attachments a
       JOIN group_messages gm ON gm.id = a.message_id
       WHERE a.id = ? AND a.group_id = ? AND gm.deleted_at IS NULL`,
      [attachmentId, groupId]
    );
    const content = attachment ? await readMessageFile(attachment.stored_name) : null;
    if (!content) {
      return res.status(404).json({ message: "Fichier introuvable" });
    }

    // Le navigateur respecte le type détecté (nosniff) et, même ouvert
    // directement, le fichier ne peut lancer aucun script (CSP sandbox).
    // Seules les images s'affichent : le reste est toujours téléchargé.
    res.set({
      "Content-Type": attachment.mime,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition":
        attachment.kind === "image"
          ? "inline"
          : `attachment; filename*=UTF-8''${encodeFilename(attachment.original_name)}`,
      "Cache-Control": "private, no-store",
    });
    res.status(200).send(content);
  } catch (error) {
    serverError(res, "Erreur téléchargement du fichier:", error);
  }
};

// GET /:id/files?before=<attachmentId>&limit=50 : panneau « Fichiers »
export const listFiles = async (req, res) => {
  const groupId = Number(req.params.id);
  const before = req.query.before == null ? null : Number(req.query.before);
  const limit = readLimit(req.query.limit, 50, 100);

  if (before != null && (!Number.isInteger(before) || before < 1)) {
    return res.status(400).json({ message: "Identifiant de fichier invalide" });
  }

  try {
    if (!(await checkReadAccess(req, res, groupId))) return;

    const [rows] = await pool.query(
      `SELECT a.id, a.message_id, a.original_name, a.mime, a.size, a.kind, a.created_at,
              gm.author_id, u.name AS author_name
       FROM group_message_attachments a
       JOIN group_messages gm ON gm.id = a.message_id
       LEFT JOIN users u ON u.id = gm.author_id
       WHERE a.group_id = ? AND gm.deleted_at IS NULL${before == null ? "" : " AND a.id < ?"}
       ORDER BY a.id DESC
       LIMIT ?`,
      before == null ? [groupId, limit + 1] : [groupId, before, limit + 1]
    );
    const files = rows.slice(0, limit).map((row) => ({
      id: row.id,
      message_id: row.message_id,
      name: row.original_name,
      mime: row.mime,
      size: row.size,
      kind: row.kind,
      created_at: row.created_at,
      author: toAuthor(row),
    }));
    res.status(200).json({ files, has_more: rows.length > limit });
  } catch (error) {
    serverError(res, "Erreur chargement des fichiers:", error);
  }
};

// Liens http(s) d'un texte, sans la ponctuation qui les suit dans une phrase
// (« voir https://exemple.fr. »). Une parenthèse fermante n'est gardée que si
// elle en ferme une ouverte dans le lien (pages Wikipédia).
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

export const extractLinks = (text) => {
  const links = [];
  for (const [match] of String(text ?? "").matchAll(URL_PATTERN)) {
    let url = match;
    for (;;) {
      const last = url.at(-1);
      if (/[.,;:!?\]}]/.test(last)) {
        url = url.slice(0, -1);
      } else if (last === ")" && url.split(")").length > url.split("(").length) {
        url = url.slice(0, -1);
      } else {
        break;
      }
    }
    try {
      const parsed = new URL(url);
      if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) {
        links.push(url);
      }
    } catch {
      // pas une URL valide : on l'ignore
    }
  }
  return [...new Set(links)];
};

const LINK_SCAN_BATCH = 200;

// GET /:id/links?limit=100 : panneau « Liens »
export const listLinks = async (req, res) => {
  const groupId = Number(req.params.id);
  const limit = readLimit(req.query.limit, 100, 200);

  try {
    if (!(await checkReadAccess(req, res, groupId))) return;

    // Parcourt les messages du plus récent au plus ancien, par paquets, et
    // s'arrête dès qu'on a assez de liens. Le LIKE (insensible à la casse avec
    // la collation de la table) écarte d'avance les messages sans lien.
    const links = [];
    let beforeId = null;
    while (links.length < limit) {
      const [rows] = await pool.query(
        `SELECT gm.id, gm.body, gm.created_at, gm.author_id, u.name AS author_name
         FROM group_messages gm
         LEFT JOIN users u ON u.id = gm.author_id
         WHERE gm.group_id = ? AND gm.deleted_at IS NULL
           AND (gm.body LIKE '%http://%' OR gm.body LIKE '%https://%')
           ${beforeId == null ? "" : "AND gm.id < ?"}
         ORDER BY gm.id DESC
         LIMIT ?`,
        beforeId == null ? [groupId, LINK_SCAN_BATCH] : [groupId, beforeId, LINK_SCAN_BATCH]
      );
      for (const row of rows) {
        for (const url of extractLinks(row.body)) {
          links.push({ url, message_id: row.id, created_at: row.created_at, author: toAuthor(row) });
        }
      }
      if (rows.length < LINK_SCAN_BATCH) break;
      beforeId = rows.at(-1).id;
    }
    res.status(200).json({ links: links.slice(0, limit) });
  } catch (error) {
    serverError(res, "Erreur chargement des liens:", error);
  }
};
