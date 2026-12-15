import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { JPEG } from "../../lib/testImages.js";
import { apiEnabled, ids, initializeApiTest } from "../../test-support/api-setup.js";

describe("API de bout en bout", () => {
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
        ...(options.body && !(options.body instanceof FormData)
          ? { "content-type": "application/json" }
          : {}),
        ...(user ? { authorization: `Bearer ${tokenFor(user)}` } : {}),
        ...options.headers,
      },
    });

  const json = (method, body) => ({ method, body: JSON.stringify(body) });

  const apiTest = (name, fn) => it(name, { skip: !apiEnabled }, fn);

  apiTest("inscrit et connecte un utilisateur, avec une réponse 401 uniforme", async () => {
    const registered = await request(
      "/auth/register",
      json("POST", { name: "Nouveau membre", email: "nouveau@example.test", password: "motdepasse" })
    );
    assert.equal(registered.status, 201);

    const login = async (email, password) =>
      request("/auth/login", json("POST", { email, password }));
    const validLogin = await login("nouveau@example.test", "motdepasse");
    assert.equal(validLogin.status, 200);
    assert.ok((await validLogin.json()).token);

    const unknownEmail = await login("inconnu@example.test", "motdepasse");
    const wrongPassword = await login("nouveau@example.test", "incorrect");
    assert.equal(unknownEmail.status, 401);
    assert.equal(wrongPassword.status, 401);
    assert.deepEqual(await unknownEmail.json(), await wrongPassword.json());

    assert.equal((await request("/api/projects")).status, 401);
  });

  apiTest("filtre les projets visibles pour chaque utilisateur type", async () => {
    const expected = {
      superadmin: [1, 2, 3, 4, 5, 6],
      admin: [1, 2, 3, 4, 5, 6],
      modo: [1, 5],
      owner: [1, 3, 5],
      member: [1, 2, 3, 5],
      otherGroup: [1, 4, 5, 6],
      noGroup: [1, 5],
      otherOwner: [1, 4, 5],
      adminTwo: [1, 2, 3, 4, 5, 6],
    };

    for (const [user, projectIds] of Object.entries(expected)) {
      const response = await request("/api/projects", { user });
      assert.equal(response.status, 200, user);
      const { projects } = await response.json();
      assert.deepEqual(
        projects.map((project) => project.id).sort((a, b) => a - b),
        projectIds,
        user
      );
    }
  });

  apiTest("applique canManageProject aux modifications et suppressions", async () => {
    const update = (user, projectId) =>
      request(`/api/projects/${projectId}`, {
        user,
        ...json("PUT", { title: `Modifie ${projectId}`, visibility: "group" }),
      });

    assert.equal((await update("owner", 3)).status, 200);
    assert.equal((await update("member", 3)).status, 200);
    assert.equal((await update("otherGroup", 3)).status, 404);
    assert.equal((await update("noGroup", 1)).status, 403);
    assert.equal((await update("admin", 3)).status, 200);

    const deleteProject = (user, projectId) =>
      request(`/api/projects/${projectId}`, { user, method: "DELETE" });
    assert.equal((await deleteProject("otherGroup", 4)).status, 403);
    assert.equal((await deleteProject("owner", 4)).status, 404);
    assert.equal((await deleteProject("member", 2)).status, 200);
  });

  apiTest("applique les règles de création et de modification des documentations", async () => {
    const createDocumentation = (user, projectId) =>
      request(`/api/documentations/projects/${projectId}/documentations`, {
        user,
        ...json("POST", { title: `Nouvelle doc ${user}`, content: "Contenu" }),
      });

    assert.equal((await createDocumentation("member", 3)).status, 201);
    assert.equal((await createDocumentation("owner", 3)).status, 201);
    assert.equal((await createDocumentation("otherGroup", 3)).status, 404);
    assert.equal((await createDocumentation("noGroup", 1)).status, 403);
    assert.equal((await createDocumentation("admin", 1)).status, 201);

    const updateDocumentation = (user, id) =>
      request(`/api/documentations/${id}`, {
        user,
        ...json("PUT", { title: "Doc modifiee", content: "Contenu modifie" }),
      });
    assert.equal((await updateDocumentation("member", 1)).status, 200);
    assert.equal((await updateDocumentation("owner", 1)).status, 200);
    assert.equal((await updateDocumentation("otherGroup", 2)).status, 403);
    assert.equal((await updateDocumentation("noGroup", 3)).status, 403);
    assert.equal((await updateDocumentation("modo", 3)).status, 200);
  });

  apiTest("filtre les propositions à traiter et accepte seulement celles de la liste", async () => {
    const createProposal = (user, documentationId, title) =>
      request(`/api/documentations/${documentationId}/proposals`, {
        user,
        ...json("POST", { title, content: "Version proposée" }),
      });
    const first = await createProposal("member", 2, "Proposition membre");
    assert.equal(first.status, 201);
    const firstId = (await first.json()).proposal.id;

    const toReview = async (user) => {
      const response = await request("/api/proposals/to-review", { user });
      assert.equal(response.status, 200);
      return (await response.json()).proposals.map((proposal) => proposal.id);
    };
    const expectedReviewable = {
      superadmin: true,
      admin: true,
      modo: true,
      owner: true,
      member: false,
      otherGroup: false,
      noGroup: false,
      otherOwner: false,
      adminTwo: true,
    };
    for (const [user, canReview] of Object.entries(expectedReviewable)) {
      assert.deepEqual(await toReview(user), canReview ? [firstId] : [], user);
    }

    assert.equal(
      (
        await request(`/api/proposals/${firstId}/accept`, {
          user: "member",
          ...json("PUT", {}),
        })
      ).status,
      403
    );

    const second = await createProposal("member", 2, "Proposition acceptée");
    const secondId = (await second.json()).proposal.id;
    assert.equal(
      (
        await request(`/api/proposals/${secondId}/accept`, {
          user: "owner",
          ...json("PUT", {}),
        })
      ).status,
      200
    );
    assert.deepEqual(await toReview("owner"), [firstId]);
  });

  apiTest("respecte la matrice des rôles et ne permet jamais de nommer un super admin", async () => {
    const setRole = (user, id, role) =>
      request(`/api/users/${id}/role`, { user, ...json("PUT", { role }) });

    assert.equal((await setRole("admin", ids.modo, "member")).status, 200);
    assert.equal((await setRole("admin", ids.adminTwo, "modo")).status, 403);
    assert.equal((await setRole("admin", ids.member, "superadmin")).status, 400);
    assert.equal((await setRole("superadmin", ids.admin, "modo")).status, 200);
    assert.equal((await setRole("superadmin", ids.member, "superadmin")).status, 400);
    assert.equal((await setRole("modo", ids.member, "member")).status, 403);
    assert.equal((await setRole("superadmin", ids.superadmin, "admin")).status, 400);
  });

  apiTest("refuse un faux PNG et accepte une vraie image via l'app complète", async () => {
    const upload = (content, filename) => {
      const form = new FormData();
      form.append("avatar", new Blob([content], { type: "image/png" }), filename);
      return request("/api/users/me/avatar", { user: "member", method: "POST", body: form });
    };

    assert.equal((await upload("<html>pas une image</html>", "faux.png")).status, 400);
    const response = await upload(JPEG, "image.png");
    assert.equal(response.status, 200);
    const { user } = await response.json();
    assert.match(user.avatar_url, /^\/uploads\/avatars\/5-\d+-[0-9a-f]{8}\.jpg$/);
    assert.equal((await request("/api/users/me/avatar", { user: "member", method: "DELETE" })).status, 200);
  });
});
