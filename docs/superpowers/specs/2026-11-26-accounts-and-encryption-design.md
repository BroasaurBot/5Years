# Accounts, isolation and encryption at rest

Date: 2026-11-26
Status: approved by the owner's answers to the four design forks
(the Worker-held key, Access-only identity, card text only, start empty).

## What this adds

The board becomes multi-user. Each person reaches the app through Cloudflare
Access, sees only their own cards, and the card text is unreadable in the
Cloudflare dashboard and in `wrangler d1 execute` output.

## Identity

Cloudflare Access already sits in front of the Worker. Every proxied request
carries a signed `Cf-Access-Jwt-Assertion` header naming the user's email.

- The Worker verifies the RS256 signature against
  `${TEAM_DOMAIN}/cdn-cgi/access/certs`, and checks `iss === TEAM_DOMAIN`,
  `aud` contains `POLICY_AUD`, and `exp`/`nbf` are valid. Without a valid
  token the request is `401 {"error":"unauthenticated"}`.
- The JWKS is cached in module memory for an hour, and refetched when a token
  names an unknown `kid`.
- The first request from a new email creates the user row. The display name is
  derived from the email local part (`riley.jones@…` → "Riley"), so the welcome
  line needs nothing else.
- Local development sets `LOCAL_USER` in `.dev.vars`, which is gitignored and
  never deployed. When it is present an unauthenticated request is treated as
  that user, but only when the request host is `localhost`, `127.0.0.1`, `0.0.0.0`
  or `::1` — a deployed Worker cannot be talked into it even if the variable were
  set by mistake. `DATA_KEY` is a Worker secret, never a `var`.

## Encryption

`DATA_KEY` is 32 random bytes, base64, set with `wrangler secret put`.

- AES-256-GCM, a fresh 12-byte IV per value, additional data
  `${userId}:${itemId}:${field}`. The AAD keeps a ciphertext from being moved to
  another user, another card, or another field.
- Stored as `v1.<base64url iv>.<base64url ciphertext>`.
- `title` and `note` are sealed on the way in and opened on the way out, in
  `src/app.js`. Rules and the store continue to see plaintext, so the ladder
  rules and their tests are unchanged.
- An empty note is stored as `''` rather than as ciphertext for `''`.
- A missing or malformed `DATA_KEY` fails closed: writes and reads return
  `500 {"error":"no-key"}`; nothing is ever stored in plain text.

Not encrypted: `user_id`, `tier`, `position`, `parent_id`, `done_at`,
`created_at`, and the user's `email`/`name`. The rules and ordering need them,
and they reveal structure and timestamps, not words. The owner's email list is
therefore visible in the dashboard; card text is not.

## Isolation

- Every store query carries `user_id = ?`, including the batch movements and
  link writes.
- An id that exists on another board is `404 not-found`, exactly like an id
  that does not exist, so the API cannot be used to discover other boards.
- Parent validation runs against the signed-in user's items only, and a SQLite
  trigger rejects a `parent_id` owned by a different user, so a future code path
  cannot cross the boundary either.
- `/api/me` returns only the signed-in user's own email and name.
- If an `Origin` header is present and its host is not the request's host, the
  write is `403 {"error":"bad-origin"}`. Together with the existing
  JSON-only content-type rule, a cross-site form cannot write.

## Schema (migration 0002)

The owner chose to start empty, so the migration drops the old `items` table.

```sql
DROP INDEX IF EXISTS items_tier;
DROP TABLE IF EXISTS items;
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,             -- ciphertext
  note TEXT NOT NULL DEFAULT '',   -- ciphertext, or '' when empty
  tier TEXT NOT NULL CHECK (tier IN ('today','week','month','year','five')),
  position INTEGER NOT NULL DEFAULT 0,
  parent_id TEXT REFERENCES items(id) ON DELETE SET NULL,
  done_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX items_owner ON items(user_id, tier, position);
CREATE TRIGGER items_parent_same_owner_insert BEFORE INSERT ON items
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'parent-not-owned') FROM items p
  WHERE p.id = NEW.parent_id AND p.user_id <> NEW.user_id;
END;
CREATE TRIGGER items_parent_same_owner_update BEFORE UPDATE OF parent_id ON items
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'parent-not-owned') FROM items p
  WHERE p.id = NEW.parent_id AND p.user_id <> NEW.user_id;
END;
```

## The welcome

`/api/me` returns `{ email, name }`. The header shows the name in a muted span
beside the title, with `title`/`aria-label` "Signed in as <email>". A `401` from
any request reloads the page so Access can run its login again instead of the
app showing a toast that says "That did not save".

## Non-goals

Passwords and app-managed sessions, sharing a board with someone else, key
rotation, password recovery, audit logs, rate limiting, deleting an account.

## Known limits

- The deployment owner can decrypt, by design of the chosen option. Anyone with
  `wrangler` access and the secret can read every board; that is the price of
  having no passphrase and no data loss.
- No key rotation: rotating `DATA_KEY` would need every row re-sealed.
- Emails and display names stay plaintext, so the dashboard shows who uses the
  app, not what they wrote.
- Access is the outer gate. An Access policy allowing an email is the only way
  someone new gets in; the app has no invitation flow of its own.
