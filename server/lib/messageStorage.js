// Stockage des fichiers joints aux messages de groupe.
// Le dossier est hors de /uploads : rien n'y est servi en statique, un fichier
// ne sort que par l'API de téléchargement, après vérification des droits.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";

export const MESSAGES_STORAGE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "storage",
  "messages"
);
mkdirSync(MESSAGES_STORAGE_DIR, { recursive: true });

// Forme des noms générés par saveMessageFile : 32 caractères hexadécimaux
// puis l'extension détectée (« .pdf », « .docx »…)
const STORED_NAME = /^[0-9a-f]{32}\.[a-z]{2,5}$/;

// Chemin absolu d'un fichier stocké, ou null si le nom n'a pas la forme
// attendue ou sortirait du dossier (« ../ », chemin absolu…)
export const storedFilePath = (storedName) => {
  if (typeof storedName !== "string" || !STORED_NAME.test(storedName)) return null;
  const filePath = path.resolve(MESSAGES_STORAGE_DIR, storedName);
  if (path.dirname(filePath) !== MESSAGES_STORAGE_DIR) return null;
  return filePath;
};

// Écrit le fichier sous un nom choisi par le serveur (jamais celui du client)
// et renvoie ce nom. `ext` vient de detectFileType, donc du contenu réel.
export const saveMessageFile = async (buffer, ext) => {
  const storedName = `${randomBytes(16).toString("hex")}${ext}`;
  const filePath = storedFilePath(storedName);
  if (!filePath) throw new Error(`Extension de stockage invalide : ${ext}`);
  // "wx" : échoue plutôt que d'écraser un fichier existant
  await writeFile(filePath, buffer, { flag: "wx" });
  return storedName;
};

// Contenu d'un fichier stocké, ou null s'il n'existe pas (ou nom invalide)
export const readMessageFile = async (storedName) => {
  const filePath = storedFilePath(storedName);
  if (!filePath) return null;
  try {
    return await readFile(filePath);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

// Retire un fichier stocké (annulation d'un envoi qui a échoué)
export const removeMessageFile = async (storedName) => {
  const filePath = storedFilePath(storedName);
  if (!filePath) return;
  await unlink(filePath).catch(() => {});
};
