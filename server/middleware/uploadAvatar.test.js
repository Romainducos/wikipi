import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import path from "node:path";
import { readdir, unlink, writeFile } from "node:fs/promises";
import { uploadAvatar, AVATARS_DIR, MAX_AVATAR_SIZE } from "./uploadAvatar.js";
import { serveUploads } from "../lib/uploads.js";
import { JPEG, PNG } from "../lib/testImages.js";

// Utilisateur fictif, pour ne pas mélanger les fichiers du test avec les vrais
const TEST_USER_ID = 999999;
const isTestFile = (name) => name.startsWith(`${TEST_USER_ID}-`) || name.startsWith("test-");

// Mini-app : pas de base ni de token, seulement le middleware testé
let server;
let baseUrl;

before(async () => {
  const app = express();
  app.post(
    "/avatar",
    (req, res, next) => {
      req.user = { id: TEST_USER_ID };
      next();
    },
    uploadAvatar,
    (req, res) => res.json({ filename: req.file.filename, mimetype: req.file.mimetype })
  );
  app.use("/uploads", serveUploads);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  for (const name of (await readdir(AVATARS_DIR)).filter(isTestFile)) {
    await unlink(path.join(AVATARS_DIR, name));
  }
});

const send = (content, { type = "image/png", name = "photo.png", extraField } = {}) => {
  const form = new FormData();
  if (extraField) form.append(extraField, "x");
  if (content) form.append("avatar", new Blob([content], { type }), name);
  return fetch(`${baseUrl}/avatar`, { method: "POST", body: form });
};

const avatarFiles = async () => (await readdir(AVATARS_DIR)).filter(isTestFile);

test("une vraie image est enregistrée avec l'extension de son contenu", async () => {
  // Contenu JPEG annoncé comme PNG : on garde le type réel
  const res = await send(JPEG, { type: "image/png", name: "photo.png" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.mimetype, "image/jpeg");
  assert.match(body.filename, new RegExp(`^${TEST_USER_ID}-\\d+-[0-9a-f]{8}\\.jpg$`));
  assert.ok((await avatarFiles()).includes(body.filename));
});

test("un faux PNG (HTML déguisé) est refusé et rien n'est écrit", async () => {
  const before = await avatarFiles();
  const res = await send("<html><script>alert(1)</script></html>", { type: "image/png" });
  assert.equal(res.status, 400);
  assert.deepEqual(await avatarFiles(), before);
});

test("un type annoncé non autorisé est refusé", async () => {
  const res = await send("<svg/>", { type: "image/svg+xml", name: "x.svg" });
  assert.equal(res.status, 400);
});

test("une image trop lourde est refusée", async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(MAX_AVATAR_SIZE)]);
  const res = await send(big);
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /2 Mo/);
});

test("un champ en plus du fichier est refusé", async () => {
  const res = await send(PNG, { extraField: "autre" });
  assert.equal(res.status, 400);
});

test("une requête sans fichier est refusée", async () => {
  const res = await send(null, { extraField: undefined });
  assert.equal(res.status, 400);
});

test("/uploads sert les images avec nosniff et une CSP sandbox", async () => {
  const name = "test-servi.png";
  await writeFile(path.join(AVATARS_DIR, name), PNG);
  const res = await fetch(`${baseUrl}/uploads/avatars/${name}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-security-policy"), /sandbox/);
});

test("/uploads ne sert que des images", async () => {
  const name = "test-page.html";
  await writeFile(path.join(AVATARS_DIR, name), "<script>alert(1)</script>");
  for (const url of [`/uploads/avatars/${name}`, "/uploads/avatars/", "/uploads/avatars"]) {
    const res = await fetch(`${baseUrl}${url}`);
    assert.equal(res.status, 404, url);
  }
});
