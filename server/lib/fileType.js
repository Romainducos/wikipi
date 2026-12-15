// Reconnaît un fichier joint à un message par son contenu, comme
// lib/imageType.js pour les images : ni l'extension ni le type annoncé par le
// navigateur ne prouvent ce qu'il y a vraiment dans le fichier.
//
// Types acceptés :
// - images JPEG, PNG, WebP (signature, via detectImageType) ;
// - PDF : commence par « %PDF- » ;
// - Word, Excel, PowerPoint (.docx, .xlsx, .pptx) : archive ZIP qui contient
//   [Content_Types].xml et le dossier propre au logiciel (word/, xl/, ppt/),
//   avec l'extension qui va avec ;
// - texte (.txt, .md) : UTF-8 valide, sans octet nul.
import path from "node:path";
import { detectImageType } from "./imageType.js";

const OFFICE_TYPES = {
  ".docx": {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    folder: "word/",
  },
  ".xlsx": {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    folder: "xl/",
  },
  ".pptx": {
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    folder: "ppt/",
  },
};

const TEXT_TYPES = {
  ".txt": "text/plain",
  ".md": "text/markdown",
};

const ZIP_LOCAL_HEADER = 0x04034b50; // « PK\x03\x04 »
const ZIP_CENTRAL_HEADER = 0x02014b50; // « PK\x01\x02 »
const ZIP_END_OF_CENTRAL_DIR = 0x06054b50; // « PK\x05\x06 »
const ZIP_MAX_ENTRIES = 10000;

const isPdf = (b) => b.length >= 5 && b.toString("latin1", 0, 5) === "%PDF-";

// Lit les noms des fichiers d'une archive ZIP depuis son répertoire central
// (à la fin de l'archive). Renvoie null si la structure n'est pas cohérente :
// on ne décompresse rien, on lit seulement la table des matières.
export const listZipEntries = (b) => {
  if (b.length < 22 || b.readUInt32LE(0) !== ZIP_LOCAL_HEADER) return null;

  // L'enregistrement de fin fait 22 octets, suivis d'un commentaire de
  // 65535 octets au plus : on le cherche en partant de la fin
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === ZIP_END_OF_CENTRAL_DIR) {
      end = i;
      break;
    }
  }
  if (end === -1) return null;

  const count = b.readUInt16LE(end + 10);
  const dirSize = b.readUInt32LE(end + 12);
  const dirOffset = b.readUInt32LE(end + 16);
  if (count > ZIP_MAX_ENTRIES || dirOffset + dirSize > end) return null;

  const names = [];
  let offset = dirOffset;
  for (let n = 0; n < count; n++) {
    if (offset + 46 > end || b.readUInt32LE(offset) !== ZIP_CENTRAL_HEADER) return null;
    const nameLength = b.readUInt16LE(offset + 28);
    const extraLength = b.readUInt16LE(offset + 30);
    const commentLength = b.readUInt16LE(offset + 32);
    const nameEnd = offset + 46 + nameLength;
    if (nameEnd > end) return null;
    names.push(b.toString("utf8", offset + 46, nameEnd));
    offset = nameEnd + extraLength + commentLength;
  }
  return names;
};

const detectOfficeType = (b, ext) => {
  const office = OFFICE_TYPES[ext];
  if (!office) return null;
  const names = listZipEntries(b);
  if (!names?.includes("[Content_Types].xml")) return null;
  if (!names.some((name) => name.startsWith(office.folder))) return null;
  return { mime: office.mime, ext, kind: "file" };
};

const utf8 = new TextDecoder("utf-8", { fatal: true });

const isUtf8Text = (b) => {
  if (b.includes(0)) return false;
  try {
    utf8.decode(b);
    return true;
  } catch {
    return false;
  }
};

// Renvoie { mime, ext, kind } si le fichier est d'un type accepté, sinon null.
// `ext` est l'extension à utiliser sur le disque, déduite du contenu ;
// `kind` vaut "image" (affichable dans le fil) ou "file".
export const detectFileType = (buffer, originalName = "") => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
  const ext = path.extname(String(originalName)).toLowerCase();

  const image = detectImageType(buffer);
  if (image) return { ...image, kind: "image" };

  if (isPdf(buffer)) return { mime: "application/pdf", ext: ".pdf", kind: "file" };

  if (buffer.length >= 4 && buffer.readUInt32LE(0) === ZIP_LOCAL_HEADER) return detectOfficeType(buffer, ext);

  if (TEXT_TYPES[ext] && isUtf8Text(buffer)) {
    return { mime: TEXT_TYPES[ext], ext, kind: "file" };
  }
  return null;
};
