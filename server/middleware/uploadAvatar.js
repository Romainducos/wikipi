import multer from "multer";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { UPLOADS_DIR } from "../lib/uploads.js";
import { detectImageType } from "../lib/imageType.js";

export const AVATARS_DIR = path.join(UPLOADS_DIR, "avatars");
mkdirSync(AVATARS_DIR, { recursive: true });

export const MAX_AVATAR_SIZE = 2 * 1024 * 1024;

const DECLARED_TYPES = ["image/jpeg", "image/png", "image/webp"];

// Le fichier reste en mémoire (2 Mo max) le temps de vérifier son contenu :
// rien n'arrive sur le disque tant qu'on ne sait pas que c'est une vraie image.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_AVATAR_SIZE,
    files: 1, // un seul fichier
    fields: 0, // aucun champ texte à côté
    parts: 1,
  },
  // Premier tri sur le type annoncé, pour refuser tôt ; le vrai contrôle se
  // fait ensuite sur les octets
  fileFilter: (req, file, cb) => {
    if (DECLARED_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new multer.MulterError("LIMIT_UNEXPECTED_FILE", file.fieldname));
    }
  },
}).single("avatar");

const FORMAT_ERROR = { message: "Format accepté : JPG, PNG ou WebP" };

// Enveloppe multer pour renvoyer des erreurs 400 lisibles, puis enregistre
// le fichier sous un nom choisi par le serveur et une extension qui
// correspond à son contenu réel
export const uploadAvatar = (req, res, next) => {
  upload(req, res, async (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: "Image trop lourde (2 Mo maximum)" });
    }
    if (err?.code === "LIMIT_UNEXPECTED_FILE") {
      return res.status(400).json(FORMAT_ERROR);
    }
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ message: "Envoyez une seule image, sans autre champ" });
    }
    if (err) {
      return next(err);
    }
    if (!req.file) {
      return res.status(400).json({ message: "Aucune image envoyée" });
    }

    const type = detectImageType(req.file.buffer);
    if (!type) {
      return res.status(400).json(FORMAT_ERROR);
    }

    const filename = `${req.user.id}-${Date.now()}-${randomBytes(4).toString("hex")}${type.ext}`;
    try {
      // "wx" : échoue plutôt que d'écraser un fichier existant
      await writeFile(path.join(AVATARS_DIR, filename), req.file.buffer, { flag: "wx" });
    } catch (writeError) {
      return next(writeError);
    }

    req.file.filename = filename;
    req.file.mimetype = type.mime;
    req.file.buffer = undefined;
    next();
  });
};

// Limite les envois par utilisateur : chaque envoi écrit sur le disque
export const avatarLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Réglable pour les tests automatisés, 10 envois par défaut
  limit: Number(process.env.AVATAR_RATE_LIMIT) || 10,
  keyGenerator: (req) => `user-${req.user.id}`,
  message: { message: "Trop d'envois de photo, réessayez dans 15 minutes" },
});
