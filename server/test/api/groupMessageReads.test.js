import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { apiEnabled, ids, initializeApiTest } from "../../test-support/api-setup.js";

describe("API des messages non lus de groupe", () => {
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

  const resetMessages = async () => {
    await pool.query("DELETE FROM group_message_reads");
    await pool.query("DELETE FROM group_messages");
  };

  apiTest("renvoie zéro sans groupe", async () => {
    const response = await request("/api/groups/me/messages/unread-count", { user: "noGroup" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { count: 0 });
  });

  apiTest("compte les messages non supprimés des autres auteurs seulement", async () => {
    await resetMessages();
    await pool.query(
      `INSERT INTO group_messages (group_id, author_id, body, deleted_at) VALUES
       (1, ?, 'Autre 1', NULL),
       (1, ?, 'Autre 2', NULL),
       (1, ?, 'Autre 3', NULL),
       (1, ?, 'Mon message', NULL),
       (1, ?, 'Message supprimé', NOW())`,
      [ids.owner, ids.owner, ids.owner, ids.member, ids.owner]
    );

    const response = await request("/api/groups/me/messages/unread-count", { user: "member" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { count: 3 });
  });

  apiTest("marque lu jusqu'à un id et ne fait pas reculer le marqueur", async () => {
    await resetMessages();
    const [inserted] = await pool.query(
      `INSERT INTO group_messages (group_id, author_id, body) VALUES
       (1, ?, 'Premier'),
       (1, ?, 'Deuxième'),
       (1, ?, 'Troisième')`,
      [ids.owner, ids.owner, ids.owner]
    );
    const secondMessageId = inserted.insertId + 1;

    const markResponse = await request("/api/groups/1/messages/read", {
      user: "member",
      ...json("PUT", { last_read_message_id: secondMessageId }),
    });
    assert.equal(markResponse.status, 204);

    const countResponse = await request("/api/groups/me/messages/unread-count", { user: "member" });
    assert.deepEqual(await countResponse.json(), { count: 1 });

    const earlierMarkResponse = await request("/api/groups/1/messages/read", {
      user: "member",
      ...json("PUT", { last_read_message_id: inserted.insertId }),
    });
    assert.equal(earlierMarkResponse.status, 204);
    const countAfterEarlierMark = await request("/api/groups/me/messages/unread-count", {
      user: "member",
    });
    assert.deepEqual(await countAfterEarlierMark.json(), { count: 1 });
  });

  apiTest("refuse le marqueur d'un autre groupe et les identifiants invalides", async () => {
    const forbidden = await request("/api/groups/2/messages/read", {
      user: "member",
      ...json("PUT", { last_read_message_id: 1 }),
    });
    assert.equal(forbidden.status, 403);

    for (const last_read_message_id of [0, -1, 1.5, "1"]) {
      const invalid = await request("/api/groups/1/messages/read", {
        user: "member",
        ...json("PUT", { last_read_message_id }),
      });
      assert.equal(invalid.status, 400);
    }
  });
});
