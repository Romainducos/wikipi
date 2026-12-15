import multer from "multer";

export const MAX_MESSAGE_FILE_SIZE = 10 * 1024 * 1024;
export const MAX_MESSAGE_FILES = 5;

// Les fichiers restent en mémoire (5 × 10 Mo au plus) : le contrôleur vérifie
// leur contenu avant d'écrire quoi que ce soit sur le disque.
const upload = multer({
  storage: multer.memoryStorage(),
  // Noms de fichiers envoyés en UTF-8 par les navigateurs (« compte-rendu é.pdf »)
  defParamCharset: "utf8",
  limits: {
    fileSize: MAX_MESSAGE_FILE_SIZE,
    files: MAX_MESSAGE_FILES,
    fields: 1, // le texte du message, champ « body »
    fieldSize: 16 * 1024,
    parts: MAX_MESSAGE_FILES + 1,
  },
}).array("files", MAX_MESSAGE_FILES);

const TOO_MANY_FILES = { message: `${MAX_MESSAGE_FILES} fichiers maximum par message` };

// Lit un envoi multipart/form-data (champ « body » + champ « files ») et
// renvoie des erreurs 400 lisibles. Une requête JSON passe sans changement :
// l'envoi d'un message texte comme avant continue de marcher.
export const uploadMessageFiles = (req, res, next) => {
  if (!req.is("multipart/form-data")) return next();

  upload(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: "Fichier trop lourd (10 Mo maximum)" });
    }
    if (err?.code === "LIMIT_FILE_COUNT" || err?.code === "LIMIT_PART_COUNT") {
      return res.status(400).json(TOO_MANY_FILES);
    }
    // .array() lève aussi cette erreur au-delà de maxCount sur le champ « files »
    if (err?.code === "LIMIT_UNEXPECTED_FILE") {
      return res
        .status(400)
        .json(err.field === "files" ? TOO_MANY_FILES : { message: "Envoyez les fichiers dans le champ « files »" });
    }
    // Autres limites multer ou formulaire mal formé (coupé, sans boundary…) :
    // en mémoire, une erreur ne peut venir que de la requête elle-même
    if (err) {
      return res.status(400).json({ message: "Envoi invalide : un texte « body » et des fichiers « files »" });
    }
    req.body ??= {};
    next();
  });
};
