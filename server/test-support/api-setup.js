import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcrypt";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const configuredTestDbName = process.env.TEST_DB_NAME;
dotenv.config({ quiet: true });
if (configuredTestDbName) {
  process.env.TEST_DB_NAME = configuredTestDbName;
} else {
  delete process.env.TEST_DB_NAME;
}
export const apiEnabled = Boolean(configuredTestDbName);

const ids = {
  superadmin: 1,
  admin: 2,
  modo: 3,
  owner: 4,
  member: 5,
  otherGroup: 6,
  noGroup: 7,
  otherOwner: 8,
  adminTwo: 9,
};

const users = [
  ["superadmin", "superadmin", null, null],
  ["admin", "admin", null, null],
  ["modo", "modo", null, null],
  ["owner", "member", 1, "owner"],
  ["member", "member", 1, "member"],
  ["otherGroup", "member", 2, "member"],
  ["noGroup", "member", null, null],
  ["otherOwner", "member", 2, "owner"],
  ["adminTwo", "admin", null, null],
];

const connectOptions = () => ({
  host: process.env.TEST_DB_HOST || process.env.DB_HOST || "127.0.0.1",
  user: process.env.TEST_DB_USER || process.env.DB_USER || "root",
  password: process.env.TEST_DB_PASS ?? process.env.DB_PASS,
  database: process.env.TEST_DB_NAME,
  multipleStatements: true,
});

export const initializeApiTest = async () => {
  if (!apiEnabled) return null;

  const database = configuredTestDbName;
  assert.match(database, /test|ci/i, "TEST_DB_NAME doit contenir « test » ou « ci »");
  process.env.DB_NAME = database;
  process.env.JWT_KEY ||= "cle-jwt-reservee-aux-tests-api";
  process.env.JWT_EXPIRES_IN ||= "1h";
  process.env.AUTH_RATE_LIMIT = "10000";
  process.env.AVATAR_RATE_LIMIT = "10000";
  process.env.MESSAGE_RATE_LIMIT = "10000";

  const connection = await mysql.createConnection(connectOptions());
  try {
    await connection.query("SET FOREIGN_KEY_CHECKS = 0");
    const [tables] = await connection.query("SHOW TABLES");
    for (const row of tables) {
      const table = Object.values(row)[0];
      await connection.query(`DROP TABLE \`${table.replaceAll("`", "``")}\``);
    }
    await connection.query("SET FOREIGN_KEY_CHECKS = 1");

    const here = path.dirname(fileURLToPath(import.meta.url));
    const dbDir = path.resolve(here, "../db");
    await connection.query(await readFile(path.join(dbDir, "schema.sql"), "utf8"));
    await connection.query(`
      CREATE TABLE schema_migrations (
        name varchar(255) NOT NULL PRIMARY KEY,
        applied_at timestamp NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const migrationDir = path.join(dbDir, "migrations");
    const migrations = (await readdir(migrationDir)).filter((file) => file.endsWith(".sql")).sort();
    for (const migration of migrations) {
      await connection.query(await readFile(path.join(migrationDir, migration), "utf8"));
      await connection.query("INSERT INTO schema_migrations (name) VALUES (?)", [migration]);
    }

    const password = await bcrypt.hash("test-password-123", 4);
    for (const [name, role] of users) {
      const id = ids[name];
      await connection.query(
        "INSERT INTO users (id, name, email, password, role) VALUES (?, ?, ?, ?, ?)",
        [id, name, `${name}@example.test`, password, role]
      );
    }
    await connection.query(
      "INSERT INTO user_groups (id, name, created_by) VALUES (1, 'Groupe un', 4), (2, 'Groupe deux', 8)"
    );
    await connection.query(
      `INSERT INTO group_members (group_id, user_id, role) VALUES
       (1, 4, 'owner'), (1, 5, 'member'), (2, 6, 'member'), (2, 8, 'owner')`
    );

    await connection.query(
      `INSERT INTO projects (id, title, created_by, visibility, group_id) VALUES
       (1, 'Projet public', 5, 'public', NULL),
       (2, 'Projet prive membre', 5, 'private', NULL),
       (3, 'Projet groupe un', 5, 'group', 1),
       (4, 'Projet groupe deux', 8, 'group', 2),
       (5, 'Projet public groupe un', 4, 'public', 1),
       (6, 'Projet prive autre groupe', 6, 'private', NULL)`
    );
    await connection.query(
      `INSERT INTO documentations (id, title, content, project_id, created_by, last_modified_by) VALUES
       (1, 'Doc du groupe un', 'Contenu initial', 3, 4, 4),
       (2, 'Doc publique groupe un', 'Contenu public', 5, 4, 4),
       (3, 'Doc publique membre', 'Contenu membre', 1, 5, 5),
       (4, 'Doc prive autre groupe', 'Contenu prive', 6, 6, 6)`
    );
  } finally {
    await connection.end();
  }

  const { default: app } = await import("../app.js");
  const { pool } = await import("../lib/db.js");
  return { app, pool };
};

export { ids };
