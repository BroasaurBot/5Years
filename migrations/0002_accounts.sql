-- Multi-user boards. The owner chose to start empty, so the single-user
-- table is dropped rather than migrated: there is no plaintext carry-over.
DROP INDEX IF EXISTS items_tier;
DROP TABLE IF EXISTS items;
-- Also dropped so a half-applied run can be replayed; this migration is the
-- reset that the owner agreed to.
DROP TABLE IF EXISTS users;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL CHECK (tier IN ('today', 'week', 'month', 'year', 'five')),
  position INTEGER NOT NULL DEFAULT 0,
  parent_id TEXT REFERENCES items(id) ON DELETE SET NULL,
  done_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX items_owner ON items(user_id, tier, position);

-- The API validates the parent against the signed-in user's own cards; this
-- keeps a future code path from crossing the boundary as well.
CREATE TRIGGER items_parent_same_owner_insert BEFORE INSERT ON items
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'parent-not-owned') FROM items p
  WHERE p.id = NEW.parent_id AND p.user_id <> NEW.user_id;
END;

-- A row cannot change hands: the parent check below only covers parent_id, so
-- an ownership change could otherwise leave a child pointing at the board it left.
CREATE TRIGGER items_owner_immutable BEFORE UPDATE OF user_id ON items
WHEN NEW.user_id <> OLD.user_id
BEGIN
  SELECT RAISE(ABORT, 'owner-immutable');
END;
CREATE TRIGGER items_parent_same_owner_update BEFORE UPDATE OF parent_id ON items
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'parent-not-owned') FROM items p
  WHERE p.id = NEW.parent_id AND p.user_id <> NEW.user_id;
END;
