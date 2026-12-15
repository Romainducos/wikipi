import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unlink } from "node:fs/promises";
import { IMAGE_EXTENSIONS } from "./imageType.js";

// Dossier des fichiers envoyés par les utilisateurs, servi sur /uploads
export const UPLOADS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "uploads"
);

// Sert /uploads en ne laissant passer que des images, avec des en-têtes qui
// empêchent le navigateur d'exécuter quoi que ce soit venant de ce dossier :
// - nosniff : le navigateur respecte le Content-Type au lieu de deviner ;
// - CSP sandbox : même ouvert directement, un fichier ne peut lancer aucun
//   script ni charger de ressource.
const staticUploads = express.static(UPLOADS_DIR, {
  index: false,
  dotfiles: "ignore",
  redirect: false,
  setHeaders: (res) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Content-Security-Policy", "default-src 'none'; sandbox");
  },
});

export const serveUploads = (req, res, next) => {
  if (!IMAGE_EXTENSIONS.includes(path.extname(req.path).toLowerCase())) {
    return res.status(404).end();
  }
  staticUploads(req, res, next);
};

// Supprime un fichier à partir de son URL publique (/uploads/...), sans
// jamais sortir du dossier uploads
export const removeUpload = async (publicUrl) => {
  if (!publicUrl?.startsWith("/uploads/")) return;
  const filePath = path.join(UPLOADS_DIR, publicUrl.slice("/uploads/".length));
  if (!filePath.startsWith(UPLOADS_DIR + path.sep)) return;
  await unlink(filePath).catch(() => {});
};
