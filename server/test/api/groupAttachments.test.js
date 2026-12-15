import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import jwt from "jsonwebtoken";
import { apiEnabled, ids, initializeApiTest } from "../../test-support/api-setup.js";
import { PNG } from "../../lib/testImages.js";

// Archive ZIP minimale (fichiers stockés sans compression) : vrai .docx ou
// ZIP quelconque selon les noms donnés
const buildZip = (names) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of names) {
    const nameBytes = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length;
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

const PDF = Buffer.from("%PDF-1.7\n1 0 obj << >> endobj\n%%EOF");
const DOCX = buildZip(["[Content_Types].xml", "word/document.xml"]);
const FAKE_PDF = Buffer.from("<html><script>alert(1)</script></html>");

describe("API des fichiers et liens de la discussion", () => {
  let app;
  let pool;
  let server;
  let baseUrl;
  let MESSAGES_STORAGE_DIR;

  before(async () => {
    if (!apiEnabled) return;
    ({ app, pool } = await initializeApiTest());
    ({ MESSAGES_STORAGE_DIR } = await import("../../lib/messageStorage.js"));
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  // Fichiers écrits sur le disque par ces tests, retirés à la fin
  const writtenFiles = new Set();
  const rememberWrittenFiles = async () => {
    const [rows] = await pool.query("SELECT stored_name FROM group_message_attachments");
    for (const row of rows) writtenFiles.add(row.stored_name);
  };
  // Vide le fil sans perdre la trace des fichiers (la cascade efface leurs lignes)
  const clearMessages = async () => {
    await rememberWrittenFiles();
    await pool.query("DELETE FROM group_messages");
  };

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) {
      await rememberWrittenFiles();
      const { removeMessageFile } = await import("../../lib/messageStorage.js");
      await Promise.all([...writtenFiles].map(removeMessageFile));
      await pool.end();
    }
  });

  const tokenFor = (name) =>
    jwt.sign({ id: ids[name] }, process.env.JWT_KEY, { expiresIn: process.env.JWT_EXPIRES_IN });

  const request = (url, { user, ...options } = {}) =>
    fetch(`${baseUrl}${url}`, {
      ...options,
      headers: {
        ...(typeof options.body === "string" ? { "content-type": "application/json" } : {}),
        ...(user ? { authorization: `Bearer ${tokenFor(user)}` } : {}),
        ...options.headers,
      },
    });

  const apiTest = (name, fn) => it(name, { skip: !apiEnabled }, fn);
  const messagesUrl = (groupId = 1) => `/api/groups/${groupId}/messages`;

  // Envoi multipart : files = [[buffer, nom, type annoncé], ...]
  const postFiles = (files, { body, user = "member", groupId = 1 } = {}) => {
    const form = new FormData();
    if (body != null) form.append("body", body);
    for (const [buffer, name, type = "application/octet-stream"] of files) {
      form.append("files", new Blob([buffer], { type }), name);
    }
    return request(messagesUrl(groupId), { user, method: "POST", body: form });
  };

  const postText = async (body, user = "member") => {
    const response = await request(messagesUrl(), {
      user,
      method: "POST",
      body: JSON.stringify({ body }),
    });
    assert.equal(response.status, 201);
    return (await response.json()).message;
  };

  const counts = async () => {
    const [[{ messages }]] = await pool.query("SELECT COUNT(*) AS messages FROM group_messages");
    const [[{ attachments }]] = await pool.query(
      "SELECT COUNT(*) AS attachments FROM group_message_attachments"
    );
    const stored = (await readdir(MESSAGES_STORAGE_DIR)).length;
    return { messages, attachments, stored };
  };

  const download = (attachmentId, user = "member", groupId = 1) =>
    request(`/api/groups/${groupId}/attachments/${attachmentId}`, { user });

  apiTest("un envoi JSON sans fichier marche toujours, avec attachments vide", async () => {
    const message = await postText("Message sans fichier");
    assert.equal(message.body, "Message sans fichier");
    assert.deepEqual(message.attachments, []);
  });

  apiTest("envoie une image et un PDF sans texte, les liste et les télécharge", async () => {
    const response = await postFiles([
      [PNG, "capture.png", "image/png"],
      [PDF, "compte rendu é.pdf", "application/pdf"],
    ]);
    assert.equal(response.status, 201);
    const { message } = await response.json();
    assert.equal(message.body, "");
    assert.equal(message.attachments.length, 2);
    const [image, pdf] = message.attachments;
    assert.deepEqual(Object.keys(image), ["id", "name", "mime", "size", "kind"]);
    assert.deepEqual(
      { name: image.name, mime: image.mime, size: image.size, kind: image.kind },
      { name: "capture.png", mime: "image/png", size: PNG.length, kind: "image" }
    );
    assert.deepEqual(
      { name: pdf.name, mime: pdf.mime, size: pdf.size, kind: pdf.kind },
      { name: "compte rendu é.pdf", mime: "application/pdf", size: PDF.length, kind: "file" }
    );

    // Le nom sur le disque est choisi par le serveur, jamais celui du client
    const [stored] = await pool.query(
      "SELECT stored_name FROM group_message_attachments WHERE message_id = ? ORDER BY id",
      [message.id]
    );
    assert.match(stored[0].stored_name, /^[0-9a-f]{32}\.png$/);
    assert.match(stored[1].stored_name, /^[0-9a-f]{32}\.pdf$/);

    // La liste des messages porte les mêmes pièces jointes
    const listed = await (await request(messagesUrl(), { user: "owner" })).json();
    const inList = listed.messages.find((item) => item.id === message.id);
    assert.deepEqual(inList.attachments, message.attachments);

    const imageResponse = await download(image.id);
    assert.equal(imageResponse.status, 200);
    assert.equal(imageResponse.headers.get("content-type"), "image/png");
    assert.equal(imageResponse.headers.get("x-content-type-options"), "nosniff");
    assert.equal(imageResponse.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.equal(imageResponse.headers.get("content-disposition"), "inline");
    assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), PNG);

    const pdfResponse = await download(pdf.id, "owner");
    assert.equal(pdfResponse.status, 200);
    assert.equal(pdfResponse.headers.get("content-type"), "application/pdf");
    assert.equal(pdfResponse.headers.get("x-content-type-options"), "nosniff");
    assert.equal(pdfResponse.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.equal(
      pdfResponse.headers.get("content-disposition"),
      "attachment; filename*=UTF-8''compte%20rendu%20%C3%A9.pdf"
    );
    assert.deepEqual(Buffer.from(await pdfResponse.arrayBuffer()), PDF);
  });

  apiTest("garde le texte envoyé avec des fichiers et accepte un vrai .docx", async () => {
    const response = await postFiles([[DOCX, "cr.docx"]], { body: "  Le compte rendu  " });
    assert.equal(response.status, 201);
    const { message } = await response.json();
    assert.equal(message.body, "Le compte rendu");
    assert.equal(message.attachments[0].mime,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  });

  apiTest("refuse les fichiers interdits sans rien enregistrer", async () => {
    const cases = {
      "faux PDF (HTML renommé)": [[FAKE_PDF, "rapport.pdf", "application/pdf"]],
      "docx qui n'est pas une archive Office": [[buildZip(["readme.txt"]), "faux.docx"]],
      "binaire renommé en .txt": [[Buffer.from([0x41, 0, 0x42]), "notes.txt", "text/plain"]],
      // Un seul fichier refusé fait refuser tout l'envoi, même le fichier valide
      "un valide et un refusé": [
        [PNG, "ok.png", "image/png"],
        [FAKE_PDF, "rapport.pdf", "application/pdf"],
      ],
      "6 fichiers": Array.from({ length: 6 }, (_, index) => [PNG, `image${index}.png`, "image/png"]),
      "11 Mo": [[Buffer.concat([PDF, Buffer.alloc(11 * 1024 * 1024)]), "gros.pdf", "application/pdf"]],
    };
    for (const [name, files] of Object.entries(cases)) {
      const before = await counts();
      const response = await postFiles(files, { body: "Avec fichiers" });
      assert.equal(response.status, 400, name);
      assert.ok((await response.json()).message, `${name} : message d'erreur`);
      assert.deepEqual(await counts(), before, `${name} : rien n'est enregistré`);
    }
  });

  apiTest("refuse un envoi multipart sans texte ni fichier", async () => {
    const before = await counts();
    for (const body of [undefined, "", "   "]) {
      const response = await postFiles([], { body });
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    // Avec des fichiers, le texte reste limité à 2000 caractères
    const tooLong = await postFiles([[PNG, "ok.png", "image/png"]], { body: "a".repeat(2001) });
    assert.equal(tooLong.status, 400);
    assert.deepEqual(await counts(), before);
  });

  apiTest("seuls les membres du groupe envoient des fichiers", async () => {
    for (const user of ["otherGroup", "noGroup", "admin"]) {
      const response = await postFiles([[PNG, "x.png", "image/png"]], { user });
      assert.equal(response.status, 403, user);
    }
  });

  apiTest("le téléchargement suit les droits de lecture et le groupe du fichier", async () => {
    const response = await postFiles([[PDF, "prive.pdf", "application/pdf"]]);
    const { attachments: [file] } = (await response.json()).message;

    for (const user of ["otherGroup", "noGroup"]) {
      assert.equal((await download(file.id, user)).status, 403, user);
    }
    for (const user of ["admin", "modo", "owner"]) {
      assert.equal((await download(file.id, user)).status, 200, user);
    }
    // Fichier inconnu, ou demandé par le mauvais groupe
    assert.equal((await download(999999)).status, 404);
    assert.equal((await download(file.id, "admin", 2)).status, 404);
    assert.equal((await download(file.id, "admin", 999)).status, 404);
    assert.equal((await request(`/api/groups/1/attachments/abc`, { user: "member" })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/groups/1/attachments/${file.id}`)).status, 401);
  });

  apiTest("les fichiers d'un message supprimé disparaissent", async () => {
    const response = await postFiles([[PNG, "efface.png", "image/png"]]);
    const { message } = await response.json();
    const [file] = message.attachments;

    const deleted = await request(`${messagesUrl()}/${message.id}`, { user: "member", method: "DELETE" });
    assert.equal(deleted.status, 200);
    assert.deepEqual((await deleted.json()).message.attachments, []);

    assert.equal((await download(file.id)).status, 404);
    const listed = await (await request(messagesUrl(), { user: "member" })).json();
    assert.deepEqual(listed.messages.find((item) => item.id === message.id).attachments, []);
    const files = await (await request("/api/groups/1/files", { user: "member" })).json();
    assert.ok(!files.files.some((item) => item.id === file.id));
  });

  apiTest("liste les fichiers du plus récent au plus ancien, par pages", async () => {
    await clearMessages();
    const sent = [];
    for (let index = 0; index < 3; index++) {
      const response = await postFiles([
        [PNG, `image${index}.png`, "image/png"],
        [PDF, `doc${index}.pdf`, "application/pdf"],
      ]);
      sent.push(...(await response.json()).message.attachments);
    }
    const ids6 = sent.map((file) => file.id).reverse();

    for (const user of ["otherGroup", "noGroup"]) {
      assert.equal((await request("/api/groups/1/files", { user })).status, 403, user);
    }

    const first = await request("/api/groups/1/files?limit=4", { user: "member" });
    assert.equal(first.status, 200);
    const firstPage = await first.json();
    assert.deepEqual(firstPage.files.map((file) => file.id), ids6.slice(0, 4));
    assert.equal(firstPage.has_more, true);
    const [latest] = firstPage.files;
    assert.deepEqual(Object.keys(latest), [
      "id", "message_id", "name", "mime", "size", "kind", "created_at", "author",
    ]);
    assert.deepEqual(latest.author, { id: ids.member, name: "member" });
    assert.equal(latest.name, "doc2.pdf");

    const second = await (
      await request(`/api/groups/1/files?before=${firstPage.files.at(-1).id}&limit=4`, { user: "admin" })
    ).json();
    assert.deepEqual(second.files.map((file) => file.id), ids6.slice(4));
    assert.equal(second.has_more, false);

    assert.equal((await request("/api/groups/1/files?before=abc", { user: "member" })).status, 400);
    const otherGroup = await (await request("/api/groups/2/files", { user: "admin" })).json();
    assert.deepEqual(otherGroup.files, []);
  });

  apiTest("extrait les liens http(s) des messages, sans javascript: ni messages supprimés", async () => {
    await clearMessages();
    const first = await postText("Voir https://exemple.fr/page. et HTTP://ancien.exemple.fr");
    const second = await postText(
      "javascript:alert(1) puis https://exemple.fr/doc?id=1 et encore https://exemple.fr/doc?id=1 " +
        "(lien : https://fr.wikipedia.org/wiki/Test_(informatique))"
    );
    const removed = await postText("Supprimé : https://efface.exemple.fr");
    await postText("Pas de lien ici, ni ftp://serveur.fr ni data:text/html,x");
    await request(`${messagesUrl()}/${removed.id}`, { user: "member", method: "DELETE" });

    for (const user of ["otherGroup", "noGroup"]) {
      assert.equal((await request("/api/groups/1/links", { user })).status, 403, user);
    }

    const response = await request("/api/groups/1/links", { user: "member" });
    assert.equal(response.status, 200);
    const { links } = await response.json();
    assert.deepEqual(
      links.map(({ url, message_id }) => ({ url, message_id })),
      [
        { url: "https://exemple.fr/doc?id=1", message_id: second.id },
        { url: "https://fr.wikipedia.org/wiki/Test_(informatique)", message_id: second.id },
        { url: "https://exemple.fr/page", message_id: first.id },
        { url: "HTTP://ancien.exemple.fr", message_id: first.id },
      ]
    );
    assert.deepEqual(Object.keys(links[0]), ["url", "message_id", "created_at", "author"]);
    assert.deepEqual(links[0].author, { id: ids.member, name: "member" });

    const limited = await (await request("/api/groups/1/links?limit=1", { user: "modo" })).json();
    assert.equal(limited.links.length, 1);
  });
});
