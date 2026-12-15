import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { apiEnabled, ids, initializeApiTest } from "../../test-support/api-setup.js";

describe("API des messages de groupe", () => {
  let app;
  let pool;
  let server;
  let baseUrl;

  before(async () => {
    if (!apiEnabled) return;
    ({ app, pool } = await initializeApiTest());
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) await pool.end();
  });

  const tokenFor = (name) =>
    jwt.sign({ id: ids[name] }, process.env.JWT_KEY, { expiresIn: process.env.JWT_EXPIRES_IN });

  const request = (url, { user, ...options } = {}) =>
    fetch(`${baseUrl}${url}`, {
      ...options,
      headers: {
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...(user ? { authorization: `Bearer ${tokenFor(user)}` } : {}),
        ...options.headers,
      },
    });

  const json = (method, body) => ({ method, body: JSON.stringify(body) });
  const apiTest = (name, fn) => it(name, { skip: !apiEnabled }, fn);
  const messagesUrl = (groupId = 1) => `/api/groups/${groupId}/messages`;
  const createMessage = async (body = "Message de test", user = "member", groupId = 1) => {
    const response = await request(messagesUrl(groupId), {
      user,
      ...json("POST", { body }),
    });
    assert.equal(response.status, 201);
    return (await response.json()).message;
  };

  apiTest("un membre lit, écrit, modifie et supprime ses messages", async () => {
    const created = await createMessage("  Bonjour le groupe  ");
    assert.deepEqual(Object.keys(created), [
      "id",
      "group_id",
      "author",
      "body",
      "created_at",
      "edited_at",
      "deleted",
      "can_delete",
      "attachments",
    ]);
    assert.equal(created.group_id, 1);
    assert.deepEqual(created.author, { id: ids.member, name: "member", avatar_url: null });
    assert.equal(created.body, "Bonjour le groupe");
    assert.equal(created.deleted, false);
    assert.equal(created.can_delete, true);

    const listed = await request(messagesUrl(), { user: "member" });
    assert.equal(listed.status, 200);
    assert.ok((await listed.json()).messages.some((message) => message.id === created.id));

    const updated = await request(`${messagesUrl()}/${created.id}`, {
      user: "member",
      ...json("PUT", { body: "Message modifié" }),
    });
    assert.equal(updated.status, 200);
    const updatedMessage = (await updated.json()).message;
    assert.equal(updatedMessage.body, "Message modifié");
    assert.ok(updatedMessage.edited_at);

    const deleted = await request(`${messagesUrl()}/${created.id}`, {
      user: "member",
      method: "DELETE",
    });
    assert.equal(deleted.status, 200);
    assert.deepEqual(
      (({ deleted, body }) => ({ deleted, body }))((await deleted.json()).message),
      { deleted: true, body: "" }
    );
  });

  apiTest("les droits de lecture, d'écriture et de suppression suivent les rôles", async () => {
    for (const user of ["otherGroup", "noGroup"]) {
      assert.equal((await request(messagesUrl(), { user })).status, 403, `${user} lecture`);
      assert.equal(
        (await request(messagesUrl(), { user, ...json("POST", { body: "Interdit" }) })).status,
        403,
        `${user} écriture`
      );
    }

    for (const user of ["modo", "admin"]) {
      assert.equal((await request(messagesUrl(), { user })).status, 200, `${user} lecture`);
      assert.equal(
        (await request(messagesUrl(), { user, ...json("POST", { body: "Interdit" }) })).status,
        403,
        `${user} écriture`
      );
      const message = await createMessage(`À supprimer par ${user}`);
      const response = await request(`${messagesUrl()}/${message.id}`, { user, method: "DELETE" });
      assert.equal(response.status, 200, `${user} suppression`);
    }

    const memberMessage = await createMessage("À supprimer par l'owner");
    const ownerDelete = await request(`${messagesUrl()}/${memberMessage.id}`, {
      user: "owner",
      method: "DELETE",
    });
    assert.equal(ownerDelete.status, 200);
  });

  apiTest("refuse les messages vides ou de plus de 2000 caractères", async () => {
    for (const body of ["", "   ", "a".repeat(2001)]) {
      const response = await request(messagesUrl(), {
        user: "member",
        ...json("POST", { body }),
      });
      assert.equal(response.status, 400);
    }
  });

  apiTest("masque les messages supprimés et conserve le texte HTML sans interprétation serveur", async () => {
    const script = "<script>alert(1)</script>";
    const message = await createMessage(script);
    const [[stored]] = await pool.query("SELECT body FROM group_messages WHERE id = ?", [message.id]);
    assert.equal(stored.body, script);
    const activeResponse = await request(messagesUrl(), { user: "member" });
    const activeMessage = (await activeResponse.json()).messages.find((item) => item.id === message.id);
    assert.equal(activeMessage.body, script);

    const deleted = await request(`${messagesUrl()}/${message.id}`, {
      user: "member",
      method: "DELETE",
    });
    assert.equal(deleted.status, 200);

    const response = await request(messagesUrl(), { user: "member" });
    const listed = (await response.json()).messages.find((item) => item.id === message.id);
    assert.equal(listed.deleted, true);
    assert.equal(listed.body, "");
  });

  apiTest("refuse la modification après quinze minutes", async () => {
    const message = await createMessage();
    await pool.query(
      "UPDATE group_messages SET created_at = DATE_SUB(NOW(), INTERVAL 16 MINUTE) WHERE id = ?",
      [message.id]
    );
    const response = await request(`${messagesUrl()}/${message.id}`, {
      user: "member",
      ...json("PUT", { body: "Trop tard" }),
    });
    assert.equal(response.status, 403);
  });

  apiTest("renvoie les pages dans l'ordre et signale correctement les messages précédents", async () => {
    await pool.query("DELETE FROM group_messages");
    const values = Array.from({ length: 60 }, (_, index) => [1, ids.member, `Page ${index + 1}`]);
    const placeholders = values.map(() => "(?, ?, ?)").join(", ");
    const [inserted] = await pool.query(
      `INSERT INTO group_messages (group_id, author_id, body) VALUES ${placeholders}`,
      values.flat()
    );
    const firstId = inserted.insertId;

    const firstPageResponse = await request(`${messagesUrl()}?limit=50`, { user: "member" });
    assert.equal(firstPageResponse.status, 200);
    const firstPage = await firstPageResponse.json();
    assert.equal(firstPage.messages.length, 50);
    assert.equal(firstPage.has_more, true);
    assert.deepEqual(
      firstPage.messages.map((message) => message.id),
      Array.from({ length: 50 }, (_, index) => firstId + index + 10)
    );

    const secondPageResponse = await request(
      `${messagesUrl()}?before=${firstPage.messages[0].id}&limit=50`,
      { user: "member" }
    );
    const secondPage = await secondPageResponse.json();
    assert.equal(secondPage.messages.length, 10);
    assert.equal(secondPage.has_more, false);
    assert.deepEqual(
      secondPage.messages.map((message) => message.id),
      Array.from({ length: 10 }, (_, index) => firstId + index)
    );
  });

  apiTest("renvoie 404 pour un groupe ou message inexistant ou hors du groupe demandé", async () => {
    assert.equal((await request(messagesUrl(999), { user: "admin" })).status, 404);
    const message = await createMessage();
    assert.equal(
      (await request(`${messagesUrl()}/999999`, { user: "member", method: "DELETE" })).status,
      404
    );
    assert.equal(
      (await request(`${messagesUrl(2)}/${message.id}`, { user: "admin", method: "DELETE" })).status,
      404
    );
  });
});
