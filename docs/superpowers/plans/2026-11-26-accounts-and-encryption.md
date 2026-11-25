# Accounts and encryption — implementation plan

Spec: docs/superpowers/specs/2026-11-26-accounts-and-encryption-design.md
Branch: `feature/accounts-and-encryption`. One commit per task, tests green before each.

## Global constraints

- Node 24, `npm test` (`node --test`), 51 tests passing before this work.
- No new dependencies: WebCrypto only (`crypto.subtle`).
- Every API route is behind identity; `/api/me` is the only route that names the user.
- Never log tokens, emails or plaintext.
- Local dev works with `.dev.vars` (`LOCAL_USER`, `DATA_KEY`); production uses secrets.
- Existing ladder rules and their tests must keep passing unchanged.

## Task 1 — `src/seal.js`

`createSealer(base64Key)` → `{ seal(text, aad), open(payload, aad) }`.

- AES-GCM, 12-byte IV, AAD string, output `v1.<iv>.<ct>` base64url.
- `open` of `''` returns `''`; a payload with the wrong version, a bad AAD, a
  truncated body or a flipped byte throws `Error('sealed')`.
- Tests: round-trip, unicode, empty string, wrong AAD, tampered ciphertext,
  wrong key, malformed version. Six tests.

## Task 2 — `src/access.js`

`createIdentity({ teamDomain, audience, localUser, fetchImpl })` → `{ identify(request) }`
returning `{ email, name }` or `null`.

- Token from `Cf-Access-Jwt-Assertion`, else the `CF_Authorization` cookie.
- Verify RS256 against JWKS (`${teamDomain}/cdn-cgi/access/certs`), `iss`,
  `aud`, `exp`, `nbf`. Cache the JWKS per module for an hour keyed by team
  domain; refetch once on an unknown `kid`.
- `localUser` is used only when no token is present.
- Tests with a locally generated RSA keypair and an injected `fetchImpl`:
  valid token, wrong audience, wrong issuer, expired, bad signature, unknown
  kid triggers one refetch, cookie fallback, no token and no local user → null,
  local fallback, name derived from `riley.jones@example.com` → "Riley".

## Task 3 — migration and user store

`migrations/0002_accounts.sql` exactly as the spec. `src/store.js` gains
`findUser(email)`, `createUser(email, name)` and every item method takes
`userId`; all SQL gains `WHERE user_id = ?` (or the column on insert).

- Verify locally: `npm run db:local -- --file migrations/0002_accounts.sql`
  then a manual insert pair with two users, one item each, and a cross-user
  `parent_id` that the trigger refuses.

## Task 4 — app wiring

- `createApp(store, { sealer, identity })`, called from `src/index.js` with
  `env.DATA_KEY`, `env.TEAM_DOMAIN`, `env.POLICY_AUD`, `env.LOCAL_USER`.
- `GET /api/me` → `{ email, name }` (creating the user on first sight).
- Writes: seal `title`/`note`; reads: open them. `progress`/`ready` computed
  after opening.
- Missing key → `500 {"error":"no-key"}`; no identity → `401`.
- Origin check on POST/PATCH/DELETE.
- `test/fake-store.js` takes `userId` in every method like the real store.
- Tests: two users cannot see, patch, delete, move or link each other's items
  (404 each), the list is scoped, the stored title is ciphertext, `/api/me`
  returns the name, no identity is 401, missing key is 500, cross-origin write
  is 403. Existing 51 tests keep passing with the new signatures.

## Task 5 — local development

- `.dev.vars` (gitignored) with `LOCAL_USER=you@example.com` and a
  `DATA_KEY`; `.dev.vars.example` committed with placeholders.
- `wrangler.jsonc` gains `vars`: `TEAM_DOMAIN`, `POLICY_AUD`.
- Seed script writes as the local user; smoke-test two identities by
  temporarily changing `LOCAL_USER` and checking isolation with curl.

## Task 6 — the welcome

- `/api/me` fetched on boot; `.who` span in the header shows the name
  (`aria-label` "Signed in as <email>"), hidden under 640px if it crowds the
  title.
- A `401` anywhere reloads the page so Access can re-authenticate.
- Manual check at 390/768/1280: the header does not wrap or overflow.

## Task 7 — deploy

- `npx wrangler secret put DATA_KEY` (32 random bytes, base64).
- `npx wrangler d1 execute 5years --remote --file migrations/0002_accounts.sql`.
- `npx wrangler deploy`; add the owner's email (and any other) to the Access
  policy in the dashboard.
- Verify: signed-out visit redirects to Access; signed-in visit returns the
  owner's empty board; a second Access user sees an empty board of their own.

## Task 8 — security review

- Dispatch `reviewer` over the branch diff with the spec's threat model as the
  brief: identity spoofing, cross-tenant reads/writes, ciphertext reuse, error
  oracles, CSRF/origin, secret handling, fail-closed behaviour.
- Fix every Critical and Important finding before merging; record deliberate
  non-fixes and their reasons in the report.
- Merge back to `main` only after the review pass, then deploy again.

## Done means

- 60+ tests green, `git status` clean, one commit per task.
- A live visit by the owner shows the welcome name and an empty board.
- `wrangler d1 execute "SELECT title FROM items" --remote` prints `v1.…`
  ciphertext, not words — this is the proof the owner asked for.
