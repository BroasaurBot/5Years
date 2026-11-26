# 5 Years

A private board for a five-year plan. Five rows — **Today → This week → This month →
This year → Five years** — and every card works towards one card further down, so a thing
done today visibly reaches something that is only possible in five years. A card warms
faintly as the steps under it are finished.

One board per person, behind Cloudflare Access, with the card text encrypted before it is
stored. No build step, no framework, one Worker and one D1 database.

![The board at 1280](docs/screenshots/ladder-1280.png)

## What it does

- **Five rows, five columns.** Each row scrolls sideways; cards are ordered by hand.
- **One parent, always upwards.** A card feeds at most one card in a longer timeframe.
  Linking works from either end: pick a longer goal and this card feeds it, pick a tighter
  card and that card becomes a step under this one.
- **Warmth from finished steps.** The card's colour is mixed from the accent by the share
  of its steps that are done, never merely from having steps: the card with the
  most finished work is the yardstick — it warms steadily to ten done steps and
  then holds at 18%, and every other card is measured against it (at most 18%,
  and only once something is done). Having
  children does not warm it.
- **Progress counts every step below.** Completing a card asks first if steps are still
  open; they stay where they are and keep the parent's name. A finished parent is marked
  on its children's chips with its completion date.
- **Refusals are spoken.** A card cannot be moved above its own steps ("3 steps are in
  the way"), a parent must sit in a longer timeframe, a title cannot be empty. Nothing is
  unlinked behind your back.
- **Link by picking.** The chain button highlights that card, then you press the card it
  should join; a moment later they are linked. A new link also slides the child into the
  parent's column, and every card that moves glides into place rather than jumping.
- **Threads.** A faint dotted line joins each card to the card it feeds. It is drawn
  behind the cards, so it disappears under them, and darker through its middle, so a line
  passing behind a card cannot be mistaken for one that ends there.
- **Edges say what is hidden.** When a row runs past the screen, the titles of the nearest
  hidden cards sit at that edge — five of them on a desktop, two on a phone.
- **A first-run walkthrough** explains the ladder in five lines with a picture of a filled
  board; the `?` beside the layout button reopens it at any time.
- **Done view** holds finished cards, newest first, with a reopen button.
- **Two layouts.** Rows by default, or columns (Today on the left) with a button beside the
  add button. The choice is remembered on that device.
- **Dragging** works with a mouse or pen. On a phone the sheet's **＋ Make child** is the
  path to a linked step, because a horizontal row has to stay scrollable.

## Run it

```bash
npm install
cp .dev.vars.example .dev.vars          # then fill in both values
cp wrangler.jsonc wrangler.local.jsonc  # then fill in the database id and team domain
npm run db:local                        # apply migrations to the local D1 database
npm run dev                             # http://localhost:8787
npm test                                # 94 tests, no network needed
```

`wrangler.local.jsonc` is gitignored; the tracked `wrangler.jsonc` is the template the
scripts would otherwise use. Local dev needs neither value — it signs in as `LOCAL_USER`.

`.dev.vars` (gitignored) does two jobs on your machine only:

```dotenv
LOCAL_USER=you@example.com
DATA_KEY=<32 random bytes, base64>
```

Generate a key with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
`LOCAL_USER` is honoured only for requests to `localhost` — a deployed Worker cannot be
talked into it.

Local data lives in `.wrangler/` and survives restarts. `npm run db:local` is
`wrangler d1 migrations apply 5years --local`, so migrations are applied once and tracked.

## Deploy

```bash
npx wrangler secret put DATA_KEY   --config wrangler.local.jsonc  # 32 bytes, base64 — keep a copy
npx wrangler secret put POLICY_AUD --config wrangler.local.jsonc  # the Access application's audience tag
npm run db:remote                    # applies migrations, tracked in d1_migrations
npm run deploy                       # Worker + assets
```

`TEAM_DOMAIN` sits in your `wrangler.local.jsonc`; point it at your own Zero Trust team.
Without `POLICY_AUD` the Worker trusts nobody and answers `401`; it will not fall back to
accepting any token from the team.

Access is the front door: **Workers & Pages → 5years → Settings → Domains & Routes →
Cloudflare Access → Enable**. Add each person's email to the policy. Their first visit
creates an empty board for them; there is no invitation flow inside the app.

Take a backup before a migration that drops tables:

```bash
npx wrangler d1 execute 5years --remote --command "SELECT * FROM items" > items-backup.json
```

`items-backup.json` holds ciphertext, not words, but it is still data — keep it out of git.

## How it is built

| Path | What lives there |
| --- | --- |
| `src/rules.js` | Every ladder rule as a pure function: create, patch, link, move, progress. No I/O. |
| `src/store.js` | The only file with SQL. Every query carries `user_id`. |
| `src/access.js` | Verifies the Access JWT against the team's signing keys, returns `{email, name}`. |
| `src/seal.js` | AES-256-GCM for `title` and `note`. |
| `src/app.js` | HTTP → rules → store. Identity, ownership, sealing, error codes. |
| `src/index.js` | Worker entry: builds the sealer and identity, falls back to static assets. |
| `public/` | The browser app: `main.js` (board), `sheet.js` (card editor), `drag.js`. ES modules, no build. |
| `migrations/` | `0001_init.sql` (first schema), `0002_accounts.sql` (users, ownership, triggers). |
| `test/` | `node:test` suites: rules, API, seal, access, migration. `fake-store.js` keeps the API tests free of D1. |

Every write responds with the whole board, computed server-side, so the page never
calculates progress itself. The client only ever renders what the API returned.

## Rules the server enforces

- Tiers are `today < week < month < year < five`; a parent must rank strictly higher.
- A parent may not be a finished card, and may not be on another person's board (also
  enforced by a SQLite trigger).
- A card's parent is optional. Moving a card above its own parent unlinks it; moving it
  below its own steps is refused (`blocked-by-steps`, with a count).
- Completion is idempotent; reopening appends the card to the end of its row.
- Deleting a card unlinks its children and deletes nothing else.
- A new link drops the child into the parent's column (clamped to the end of its row),
  so a track of goals starts lined up; dragging afterwards is free-form.
- A card that will not decrypt reads "This card could not be opened" rather than taking
  the whole board down.

## API

All routes are under `/api`, need a verified Access identity, and answer JSON. Writes must
be `application/json`, and a cross-origin `Origin` is refused.

| Method and path | What it does |
| --- | --- |
| `GET /api/me` | `{email, name}` for the signed-in person; creates their board on first sight. |
| `GET /api/items` | The whole board, with `progress` per card. |
| `POST /api/items` | Create. Answers `201` with the new card as `item` plus the board. |
| `PATCH /api/items/:id` | Change `title`, `note`, `tier`, `parent_id`, or `done_at`. |
| `DELETE /api/items/:id` | Delete; children are unlinked. |
| `POST /api/link` | `{a, b}` — the longer timeframe becomes the parent, whichever card you started from; the child is also moved to the parent's column. |
| `POST /api/move` | `{id, tier, index}` — reorder within a row or drag across rows. |

Errors: `400 bad-json`, `401 unauthenticated`, `403 bad-origin`, `404 not-found`,
`422` with a reason (`unknown-tier`, `title-empty`, `too-long`, `parent-missing`,
`parent-done`, `parent-not-higher`, `blocked-by-steps` + `blockedBy`, `bad-date`,
`same-card`, `same-tier`), `500 no-key`, `503 unavailable`.

An id on someone else's board answers exactly like an id that does not exist, so the API
cannot be used to discover other boards.

## What is in this repository

Nothing tracked here is a credential or a key.

- `DATA_KEY` and `POLICY_AUD` are Worker **secrets** (`wrangler secret put`): write-only,
  not readable back, and absent from `wrangler.jsonc`.
- `.dev.vars` holds the local stand-ins — your own email and a throwaway key — and is
  gitignored from the first commit. `.dev.vars.example` carries placeholders.
- `wrangler.jsonc` is tracked with placeholders only. The real `database_id` and
  `TEAM_DOMAIN` live in `wrangler.local.jsonc`, which is gitignored, so an account's
  identifiers never enter the repository or its history.
- The history was searched for key-shaped strings (`git log -p --all`); the only hits are
  npm integrity hashes in `package-lock.json`. It was also rewritten once before
  publication to strip the account identifiers that earlier commits had carried.

If you fork this, replace `TEAM_DOMAIN`, create your own D1 database and set your own
`DATA_KEY` — the id in `wrangler.jsonc` will not resolve for you.

## Who can see what

Every card belongs to the email that signed in. Titles and notes are sealed with AES-GCM
under `DATA_KEY` before they reach the database, with the user id, card id and field name
as additional data — a ciphertext cannot be moved to another person, another card, or
another field. Timeframe, position, parent and dates stay in clear because the ladder
rules need them.

So the words are unreadable in the dashboard and in `wrangler d1 execute`:

```bash
npx wrangler d1 execute 5years --remote --command "SELECT title FROM items LIMIT 3"
# v1.…
```

`DATA_KEY` is a Worker secret and exists nowhere else; the value cannot be read back. The
deployment owner can decrypt — that is the trade for having no passphrase to lose.

## Tests

```bash
npm test              # all suites
node --test test/rules.test.js
```

`test/migration.test.js` loads the real migrations into `node:sqlite` and asserts the
ownership triggers, because the JavaScript fake cannot prove what SQL enforces.

The UI is checked in Chrome by hand: 390/768/1280, no target under 44px, nothing
overflowing, keyboard still on the card it was on after a write.

## Troubleshooting

| What you see | Likely cause |
| --- | --- |
| Everything `401`s after sign-in | `POLICY_AUD` does not match this Access application, or `TEAM_DOMAIN` differs from the token's issuer. |
| `/api/*` → `500 {"error":"no-key"}` | `DATA_KEY` is missing or not 32 bytes of base64. |
| `500 {"error":"internal"}` | Check `wrangler tail`; the Worker boundary now answers JSON instead of a stack page. |
| A card says "This card could not be opened" | Its text was sealed with a different key. Rewrite the card, or restore the old `DATA_KEY`. |
| `no such table: users` | Migrations were never applied: `npm run db:local` / `npm run db:remote`. |
| Empty board after signing in | Correct: each email gets its own board. Check you signed in with the address on the Access policy. |

## Known limits

- No key rotation: changing `DATA_KEY` makes every existing card unreadable.
- No invitation flow, no account deletion, no sharing a board with someone else.
- No rate limiting; the board is sized for a handful of people.
- Access is the outer gate. Whoever controls the Access policy and `DATA_KEY` can let
  people in and read their words.
