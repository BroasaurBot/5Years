CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL CHECK (tier IN ('today', 'week', 'month', 'year', 'five')),
  position INTEGER NOT NULL DEFAULT 0,
  parent_id TEXT REFERENCES items (id) ON DELETE SET NULL,
  done_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS items_tier ON items (tier, position);
