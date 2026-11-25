import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// The triggers are the only ownership rule that the application cannot bypass,
// so they are exercised against a real SQLite database rather than the fake store.
const schema = () => {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0001_init.sql', '0002_accounts.sql']) {
    db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  db.exec(`
    INSERT INTO users VALUES ('u1','a@example.com','A','2026-01-01'),('u2','b@example.com','B','2026-01-01');
    INSERT INTO items VALUES
      ('m','u1','v1.a.b','','month',0,NULL,NULL,'2026-01-01'),
      ('w','u2','v1.a.b','','week',0,NULL,NULL,'2026-01-01');
  `);
  return db;
};

const insert = (db, id, userId, parentId) =>
  db.prepare("INSERT INTO items VALUES (?, ?, 'v1.a.b', '', 'today', 0, ?, NULL, '2026-01-01')")
    .run(id, userId, parentId);

test('a child cannot point at a parent on another board', () => {
  const db = schema();
  assert.throws(() => insert(db, 'x', 'u2', 'm'), /parent-not-owned/);
  assert.throws(() => db.prepare("UPDATE items SET parent_id = 'm' WHERE id = 'w'").run(), /parent-not-owned/);
  assert.doesNotThrow(() => insert(db, 'y', 'u1', 'm'));
});

test('a row cannot change owner', () => {
  const db = schema();
  assert.throws(() => db.prepare("UPDATE items SET user_id = 'u2' WHERE id = 'm'").run(), /owner-immutable/);
});

test('the ladder still refuses a tier outside the five rows', () => {
  const db = schema();
  assert.throws(
    () => db.prepare("INSERT INTO items VALUES ('z','u1','v1.a.b','','decade',0,NULL,NULL,'2026-01-01')").run(),
    /CHECK/,
  );
});
