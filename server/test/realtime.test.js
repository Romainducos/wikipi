import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import jwt from "jsonwebtoken";
import { io as connectClient } from "socket.io-client";
import { apiEnabled, ids, initializeApiTest } from "../test-support/api-setup.js";

describe("Temps réel de la messagerie de groupe", () => {
  let pool;
  let server;
  let realtime;
  let baseUrl;
  const clients = [];

  before(async () => {
    if (!apiEnabled) return;
    let app;
    ({ app, pool } = await initializeApiTest());
    // Import après la préparation de la base : db.js lit l'environnement au chargement
    const { attachRealtime } = await import("../lib/realtime.js");
    server = createServer(app);
    realtime = attachRealtime(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    for (const client of clients) client.disconnect();
    if (realtime) await new Promise((resolve) => realtime.close(resolve));
    else if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) await pool.end();
  });

  const tokenFor = (name) =>
    jwt.sign({ id: ids[name] }, process.env.JWT_KEY, { expiresIn: process.env.JWT_EXPIRES_IN });

  const request = (url, { user, method = "GET", body } = {}) =>
    fetch(`${baseUrl}${url}`, {
      method,
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        authorization: `Bearer ${tokenFor(user)}`,
      },
    });

  // Connexion : résout avec le socket, ou rejette avec l'erreur du serveur
  const connect = (auth) =>
    new Promise((resolve, reject) => {
      const socket = connectClient(baseUrl, { auth, transports: ["websocket"], reconnection: false });
      clients.push(socket);
      socket.once("connect", () => resolve(socket));
      socket.once("connect_error", reject);
    });

  const connectAs = (name) => connect({ token: tokenFor(name) });

  // Attend un événement, échoue après `ms`
  const nextEvent = (socket, event, ms = 2000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${event} non reçu`)), ms);
      socket.once(event, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  // Vérifie qu'aucun événement n'arrive pendant `ms`
  const noEvent = (socket, event, ms = 300) =>
    new Promise((resolve, reject) => {
      const onEvent = (payload) => reject(new Error(`${event} reçu à tort : ${JSON.stringify(payload)}`));
      socket.on(event, onEvent);
      setTimeout(() => {
        socket.off(event, onEvent);
        resolve();
      }, ms);
    });

  const postMessage = async (user, body, groupId = 1) => {
    const response = await request(`/api/groups/${groupId}/messages`, {
      user,
      method: "POST",
      body: { body },
    });
    assert.equal(response.status, 201);
    return (await response.json()).message;
  };

  const apiTest = (name, fn) => it(name, { skip: !apiEnabled }, fn);

  apiTest("connexion refusée sans token ou avec un token invalide", async () => {
    await assert.rejects(connect({}), /Token manquant/);
    await assert.rejects(connect({ token: "pas-un-jwt" }), /Token invalide/);
    const forged = jwt.sign({ id: ids.member }, "mauvaise-cle");
    await assert.rejects(connect({ token: forged }), /Token invalide/);
  });

  apiTest("un message posté ou supprimé arrive chez les autres membres du groupe", async () => {
    const owner = await connectAs("owner");
    const member = await connectAs("member");
    const outsider = await connectAs("otherGroup");
    const outsiderSilent = noEvent(outsider, "message:new", 600);

    const received = nextEvent(owner, "message:new");
    const created = await postMessage("member", "Bonjour en direct");
    const message = await received;
    assert.equal(message.id, created.id);
    assert.equal(message.group_id, 1);
    assert.equal(message.body, "Bonjour en direct");
    assert.deepEqual(message.author, { id: ids.member, name: "member", avatar_url: null });
    // can_delete calculé pour le destinataire : l'owner peut supprimer
    assert.equal(message.can_delete, true);
    await outsiderSilent;

    const deleted = nextEvent(owner, "message:deleted");
    const outsiderNoDelete = noEvent(outsider, "message:deleted");
    const response = await request(`/api/groups/1/messages/${created.id}`, {
      user: "member",
      method: "DELETE",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await deleted, { id: created.id, group_id: 1 });
    await outsiderNoDelete;

    // L'auteur reçoit aussi ses propres événements (le client dédoublonne par id)
    member.disconnect();
    outsider.disconnect();
    owner.disconnect();
  });

  apiTest("can_delete dépend du destinataire et message:updated est diffusé", async () => {
    const owner = await connectAs("owner");
    const member = await connectAs("member");

    const toMember = nextEvent(member, "message:new");
    const created = await postMessage("owner", "Message de l'owner");
    // Un simple membre ne peut pas supprimer le message de l'owner
    assert.equal((await toMember).can_delete, false);

    const updated = nextEvent(member, "message:updated");
    const response = await request(`/api/groups/1/messages/${created.id}`, {
      user: "owner",
      method: "PUT",
      body: { body: "Message corrigé" },
    });
    assert.equal(response.status, 200);
    const message = await updated;
    assert.equal(message.body, "Message corrigé");
    assert.ok(message.edited_at);
    assert.equal(message.can_delete, false);

    owner.disconnect();
    member.disconnect();
  });

  apiTest("un membre retiré reçoit group:left puis ne reçoit plus les messages", async () => {
    const owner = await connectAs("owner");
    const member = await connectAs("member");

    const left = nextEvent(member, "group:left");
    const response = await request(`/api/groups/1/members/${ids.member}`, {
      user: "owner",
      method: "DELETE",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await left, { group_id: 1 });

    const memberSilent = noEvent(member, "message:new", 600);
    const toOwner = nextEvent(owner, "message:new");
    await postMessage("owner", "Après le départ");
    await toOwner;
    await memberSilent;

    owner.disconnect();
    member.disconnect();
  });
});
