import { test } from "node:test";
import assert from "node:assert/strict";
import { detectFileType, listZipEntries } from "./fileType.js";
import { JPEG, PNG, WEBP } from "./testImages.js";

// Construit une vraie archive ZIP (fichiers stockés sans compression) : de
// quoi tester la lecture du répertoire central sans dépendance
const buildZip = (names) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of names) {
    const nameBytes = Buffer.from(name, "utf8");
    const content = Buffer.from(`contenu de ${name}`);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, content);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + content.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
};

const office = (folder) => buildZip(["[Content_Types].xml", "_rels/.rels", `${folder}/document.xml`]);

test("detectFileType reconnaît les images par leur signature, quel que soit le nom", () => {
  assert.deepEqual(detectFileType(JPEG, "photo.jpg"), { mime: "image/jpeg", ext: ".jpg", kind: "image" });
  assert.deepEqual(detectFileType(PNG, "capture.PNG"), { mime: "image/png", ext: ".png", kind: "image" });
  // Extension trompeuse : c'est le contenu qui décide, et l'extension stockée suit
  assert.deepEqual(detectFileType(WEBP, "image.txt"), { mime: "image/webp", ext: ".webp", kind: "image" });
});

test("detectFileType accepte un vrai PDF et refuse un faux", () => {
  const pdf = Buffer.from("%PDF-1.7\n1 0 obj << >> endobj\n%%EOF");
  assert.deepEqual(detectFileType(pdf, "rapport.pdf"), {
    mime: "application/pdf",
    ext: ".pdf",
    kind: "file",
  });
  const html = Buffer.from("<html><script>alert(1)</script></html>");
  assert.equal(detectFileType(html, "rapport.pdf"), null);
  assert.equal(detectFileType(Buffer.from("%PDF"), "court.pdf"), null);
});

test("detectFileType accepte docx, xlsx et pptx valides", () => {
  assert.deepEqual(detectFileType(office("word"), "cr.docx"), {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ext: ".docx",
    kind: "file",
  });
  assert.deepEqual(detectFileType(office("xl"), "budget.XLSX"), {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ext: ".xlsx",
    kind: "file",
  });
  assert.deepEqual(detectFileType(office("ppt"), "soutenance.pptx"), {
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ext: ".pptx",
    kind: "file",
  });
});

test("detectFileType refuse un ZIP qui n'est pas le document Office annoncé", () => {
  const zip = buildZip(["readme.txt", "script.js"]);
  assert.deepEqual(listZipEntries(zip), ["readme.txt", "script.js"]);
  // ZIP quelconque renommé
  assert.equal(detectFileType(zip, "faux.docx"), null);
  // Vrai Word, mauvaise extension : l'extension doit être cohérente
  assert.equal(detectFileType(office("word"), "tableau.xlsx"), null);
  // Vrai Word sans extension Office : un .zip n'est pas accepté
  assert.equal(detectFileType(office("word"), "archive.zip"), null);
  // Office avec [Content_Types].xml seul, sans le dossier du logiciel
  assert.equal(detectFileType(buildZip(["[Content_Types].xml"]), "vide.docx"), null);
  // Signature ZIP sans répertoire central (archive tronquée)
  const truncated = office("word").subarray(0, 60);
  assert.equal(detectFileType(truncated, "coupe.docx"), null);
});

test("detectFileType accepte le texte UTF-8 en .txt et .md", () => {
  const text = Buffer.from("Compte rendu : réunion à 14 h ✅\n", "utf8");
  assert.deepEqual(detectFileType(text, "notes.txt"), { mime: "text/plain", ext: ".txt", kind: "file" });
  assert.deepEqual(detectFileType(text, "README.md"), { mime: "text/markdown", ext: ".md", kind: "file" });
});

test("detectFileType refuse le binaire renommé en texte et les autres types", () => {
  const refused = {
    // Octet nul : binaire, pas du texte
    binaireTxt: [Buffer.from([0x41, 0x00, 0x42, 0x43]), "donnees.txt"],
    // Octets invalides en UTF-8
    latin1Txt: [Buffer.from([0x63, 0x61, 0x66, 0xe9]), "cafe.txt"],
    exeTxt: [Buffer.concat([Buffer.from("MZ"), Buffer.alloc(30, 0x90)]), "programme.txt"],
    // Texte valide mais extension non acceptée
    html: [Buffer.from("<html><script>alert(1)</script></html>"), "page.html"],
    svg: [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), "logo.svg"],
    sansExtension: [Buffer.from("texte"), "fichier"],
    vide: [Buffer.alloc(0), "vide.txt"],
    unOctet: [Buffer.from("P"), "p.docx"],
  };
  for (const [name, [buffer, filename]] of Object.entries(refused)) {
    assert.equal(detectFileType(buffer, filename), null, name);
  }
  assert.equal(detectFileType(undefined, "x.txt"), null);
  assert.equal(detectFileType("pas un buffer", "x.txt"), null);
});
