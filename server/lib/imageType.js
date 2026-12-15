// Reconnaît une image à ses premiers octets (sa « signature »), pas au type
// annoncé par le navigateur : le client choisit librement ce Content-Type,
// donc il ne prouve rien sur le contenu réel du fichier.
const SIGNATURES = [
  {
    mime: "image/jpeg",
    ext: ".jpg",
    matches: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: "image/png",
    ext: ".png",
    matches: (b) =>
      b.length >= 8 &&
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    mime: "image/webp",
    ext: ".webp",
    // « RIFF » + 4 octets de taille + « WEBP »
    matches: (b) =>
      b.length >= 12 &&
      b.toString("latin1", 0, 4) === "RIFF" &&
      b.toString("latin1", 8, 12) === "WEBP",
  },
];

// Renvoie { mime, ext } si le contenu est un JPEG, PNG ou WebP, sinon null
export const detectImageType = (buffer) => {
  if (!Buffer.isBuffer(buffer)) return null;
  const found = SIGNATURES.find((signature) => signature.matches(buffer));
  return found ? { mime: found.mime, ext: found.ext } : null;
};

// Extensions qu'on accepte de servir depuis /uploads
export const IMAGE_EXTENSIONS = SIGNATURES.map((signature) => signature.ext);
