# Life Ladder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-user life-planning app: five rows of cards (Today → 5 Years) where a card links to the bigger card it serves, and parents show how much of them is really moving.

**Architecture:** One Cloudflare Worker serves `/api/*` as JSON and hands everything else to static assets. Pure ladder rules live in `src/rules.js` and are unit-tested with `node:test`; `src/store.js` is the only file that knows SQL; `src/app.js` routes HTTP around them. The client is three plain ES modules with no build step.

**Tech Stack:** Cloudflare Workers + static assets, D1 (SQLite), vanilla HTML/CSS/JS, `node:test`, Wrangler 4 as a devDependency. Cloudflare Access in front (deploy only).

**Spec:** `docs/superpowers/specs/2026-11-25-life-ladder-design.md` — read it before Task 1. Where this plan and the spec disagree, the spec wins and you should stop and say so.

## Global Constraints

- Ladder order, tightest first: `['today', 'week', 'month', 'year', 'five']`. `five` is the highest row. A card's parent must be in a **strictly higher** row.
- Every write responds with the **complete item list**: `{ items: Item[] }`, status 200 (201 for create). No client-side refetch is needed after a write.
- `Item` as sent to the client: `{ id, title, note, tier, position, parent_id, done_at, created_at, progress, ready }` where `progress` is `{done: number, total: number} | null` (all descendants) and `ready` is `boolean`.
- Failure reasons are exact strings, mapped to copy in the client: `unknown-tier`, `title-empty`, `parent-missing`, `parent-done`, `parent-not-higher`, `blocked-by-steps`, `not-found`, `bad-json`.
- HTTP codes: 400 malformed body, 404 unknown id or unknown path, 422 a reason above, 201 create.
- No runtime dependencies. No build step. Browser code is ES modules loaded with `<script type="module">`.
- Tests are `node:test` + `node:assert/strict`, run with `npm test`. No DOM test harness exists — frontend tasks are verified by the manual checks written into them.
- Wrangler is a devDependency; every command goes through `npm run …` or `npx wrangler …` inside the project.
- Touch targets ≥ 44×44 px. A drag only begins after 6 px of pointer movement. Sheets are `<dialog>` elements opened with `showModal()` (free Esc, focus trap, backdrop).
- Colour: `--warm: hsl(18 85% 52%)`. A card's tint is `color-mix(in oklab, var(--warm) calc(var(--p) * 18%), var(--surface))` where `--p` is the progress ratio 0–1.
- Card title clamps to 2 lines, note to 2 lines. Phone breakpoint: `640px`.

## Review Focus

- **A card with a 120-character title or note** must clamp and must not stretch its row or push the `✓` off the card. (Task 6 manual check.)
- **Tapping `✓` twice quickly** must not 422 or duplicate: marking a done card done again is a no-op. (Task 4 test.)
- **A title of only spaces / emoji / RTL** must be rejected as `title-empty` when blank and stored verbatim otherwise. (Task 2 test + Task 6 manual check.)
- **A write that fails (offline, 422)** must revert the optimistic change and say why, not leave the card in a state the server doesn't have. (Task 8 manual check.)
- **A 5-year goal fed through a year goal into months** must count every descendant, and its bar must never shrink when a child completes. (Task 2 test.)
- **A card deleted in another tab, then saved here** must 404 once, close the sheet, and reload the list — without wedging the UI. (Task 4 test + Task 8 manual check.)

---

### Task 1: Repository, schema, and a local database that enforces the ladder

**Files:**
- Create: `package.json`, `.gitignore`, `wrangler.jsonc`, `migrations/0001_init.sql`

**Interfaces:**
- Consumes: nothing.
- Produces: `items` table with columns `id TEXT PK, title TEXT, note TEXT, tier TEXT, position INTEGER, parent_id TEXT, done_at TEXT, created_at TEXT`; D1 binding named `DB`, database named `5years`; npm scripts `dev`, `deploy`, `test`, `db:local`, `db:remote`.

- [ ] **Step 1: Confirm the repo exists**

The repo was initialised when the design was written. Confirm with `git rev-parse --git-dir`; only run `git init -b main` if it fails.

- [ ] **Step 2: Write `.gitignore`**

```
node_modules/
.wrangler/
.dev.vars
*.log
.DS_Store
```

- [ ] **Step 3: Write `package.json`**

```json
{
  "name": "5years",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy",
    "test": "node --test test/",
    "db:local": "wrangler d1 execute 5years --local --file=migrations/0001_init.sql",
    "db:remote": "wrangler d1 execute 5years --remote --file=migrations/0001_init.sql"
  },
  "devDependencies": { "wrangler": "^4" }
}
```

Then `npm install` and confirm `npx wrangler --version` prints 4.x.

- [ ] **Step 4: Write `migrations/0001_init.sql`**

```sql
CREATE TABLE items (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  tier        TEXT NOT NULL CHECK (tier IN ('today','week','month','year','five')),
  position    INTEGER NOT NULL,
  parent_id   TEXT REFERENCES items(id) ON DELETE SET NULL,
  done_at     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX items_tier ON items(tier, position);
```

- [ ] **Step 5: Create the D1 database and record its id**

Run `npx wrangler d1 create 5years`. It prints a `database_id`; put it in `wrangler.jsonc` in the next step.

- [ ] **Step 6: Write `wrangler.jsonc`**

```jsonc
{
  "name": "5years",
  "main": "src/index.js",
  "compatibility_date": "2026-11-01",
  "assets": { "directory": "./public" },
  "d1_databases": [
    { "binding": "DB", "database_name": "5years", "database_id": "<paste from step 5>", "migrations_dir": "migrations" }
  ]
}
```

If Wrangler rejects `compatibility_date` as being in the future, use today's date instead.

- [ ] **Step 7: Apply the migration locally and prove the schema**

```bash
npm run db:local
npx wrangler d1 execute 5years --local --command "SELECT sql FROM sqlite_master WHERE name='items'"
```
Expected: the CREATE TABLE text with the `tier` CHECK constraint and `ON DELETE SET NULL`.

- [ ] **Step 8: Prove the delete rule and the tier check**

```bash
npx wrangler d1 execute 5years --local --command "INSERT INTO items (id,title,tier,position,created_at) VALUES ('p','Parent','five',0,'2026-01-01'),('c','Child','month',0,'2026-01-01'); UPDATE items SET parent_id='p' WHERE id='c'; DELETE FROM items WHERE id='p'; SELECT id, parent_id FROM items"
npx wrangler d1 execute 5years --local --command "INSERT INTO items (id,title,tier,position,created_at) VALUES ('x','Bad','decade',0,'2026-01-01')"
```
Expected: the first prints `c|` (parent nulled, child still there). The second fails on `CHECK constraint failed`.

- [ ] **Step 9: Commit**

```bash
git add .gitignore package.json package-lock.json wrangler.jsonc migrations
git commit -m "Add Worker scaffold and the items schema"
```

---

### Task 2: Ladder rules, as pure functions

**Files:**
- Create: `src/rules.js`
- Test: `test/rules.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces, all from `src/rules.js`:
  - `TIERS: string[]`
  - `rank(tier: string): number` — index in `TIERS`, `-1` if unknown
  - `descendants(id: string, items: Item[]): Item[]` — every card transitively feeding `id`, never `id` itself
  - `progressOf(id: string, items: Item[]): {done: number, total: number} | null` — `null` when there are no descendants
  - `isReady(id: string, items: Item[]): boolean`
  - `planCreate(input: {title, note?, tier, parent_id?}, items: Item[]): {ok: true, item: Item} | {ok: false, reason: string}`
  - `planPatch(id: string, patch: {title?, note?, tier?, parent_id?, done_at?}, items: Item[]): {ok: true, fields: object, clearedParent: boolean} | {ok: false, reason: string, blockedBy?: number}`
  - `planMove(id: string, tier: string, index: number, items: Item[]): {ok: true, tier: string, from: string[], to: string[]} | {ok: false, reason: string, blockedBy?: number}`
  - `Item` is the plain row shape; `progress`, `ready`, `position` are never written by these functions.

Behaviour that is not obvious from the signatures:

- `planCreate` trims `title`, rejects an empty result with `title-empty`, and sets `position` to `max(position) + 1` within the tier (0 for an empty row). It generates `id` with `crypto.randomUUID()` and `created_at` with `new Date().toISOString()`.
- `planCreate`/`planPatch` reject a parent that does not exist (`parent-missing`), is done (`parent-done`), or does not rank strictly higher (`parent-not-higher`).
- `planPatch` clears `parent_id` and sets `clearedParent: true` when the new tier would put the card at or above its current parent. That is not an error.
- `planPatch` refuses with `blocked-by-steps` and a `blockedBy` count when the new tier would put the card at or below any of its descendants.
- `planPatch` with `done_at` already set to the same value returns `ok` unchanged — repeated completion is a no-op, not an error.
- `planPatch` that clears `done_at` (a reopen) also sends the card to the end of its row: `fields.position` is that row's `max(position) + 1`.
- `planMove` clamps `index` to `[0, rowLength]`, removes the card from its old row, inserts at `index` in the target row, and returns both rows as id arrays with the gaps closed. When `tier` is the card's current tier, `from === to`.

- [ ] **Step 1: Write the failing tests**

`test/rules.test.js`, with this fixture helper at the top:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';

const card = (id, tier, extra = {}) => ({
  id, title: id, note: '', tier, position: 0,
  parent_id: null, done_at: null, created_at: '2026-01-01T00:00:00.000Z', ...extra,
});
```

Tests and their assertions:

1. `TIERS is the ladder, tightest first` — `deepEqual(TIERS, ['today','week','month','year','five'])`.
2. `rank counts from today and rejects nonsense` — `rank('five') === 4`, `rank('decade') === -1`.
3. `planCreate rejects an unknown tier` — `deepEqual(planCreate({title:'x', tier:'decade'}, []), {ok:false, reason:'unknown-tier'})`.
4. `planCreate rejects a whitespace-only title` — `planCreate({title:'   ', tier:'today'}, []).reason === 'title-empty'`.
5. `planCreate allows a card with no parent` — `ok: true`, `item.parent_id === null`.
6. `planCreate appends to the end of its row` — items at positions 0 and 3 in `today`; new card has `position === 4`.
7. `planCreate rejects a missing parent` — `reason === 'parent-missing'`.
8. `planCreate rejects a parent in the same row` — month card feeding a month card: `reason === 'parent-not-higher'`.
9. `planPatch clears the parent when a card moves above it` — month card with a year parent, patched to `five`: `ok`, `clearedParent === true`, `fields.parent_id === null`.
10. `planPatch refuses to demote past its own steps` — year card with two month children, patched to `week`: `deepEqual(result, {ok:false, reason:'blocked-by-steps', blockedBy:2})`.
11. `planPatch rejects linking to a done parent` — `reason === 'parent-done'`.
12. `planPatch leaves a repeated completion alone` — card with `done_at: '2026-01-02T00:00:00.000Z'`, patched with the same value: `ok`, `fields.done_at` that same string.
13. `descendants reach two rows down and never include the card` — five→year→two months: `descendants('g', items)` has 3 ids, no `'g'`.
14. `progressOf counts every descendant` — same fixture: `deepEqual(progressOf('g', items), {done: 1, total: 3})`.
15. `progressOf keeps completed descendants counted` — completing the year child leaves `total: 3` and raises `done`.
16. `progressOf is null for a leaf` — `progressOf('leaf', items) === null`.
17. `isReady needs descendants, all done` — leaf `false`; five with all three done `true`; one open `false`.
18. `planMove inserts at the index and closes the gap` — four cards in `today`, move the last to index 1: `to` equals the expected four ids, `from === to`, `tier` unchanged.
19. `planMove across rows renumbers both` — move a `today` card into `week` at index 1: `tier === 'week'`, `from` is the remaining `today` ids, `to` has the card at index 1.
20. `planPatch appends to the end of the row on reopen` — a done card at position 0 in a row of three; patched with `{done_at: null}`: `fields.position === 3`.
21. `planMove clamps an index past the end` — `index: 99` lands last.

- [ ] **Step 2: Run them and watch them fail**

```bash
npm test
```
Expected: every test fails with `Cannot find module '../src/rules.js'` or `planCreate is not a function`.

- [ ] **Step 3: Implement `src/rules.js`**

Export the list of names in the Interfaces block. `descendants` walks `parent_id` upward from each item, so one pass per item over the array is enough — no recursion over an index. `planPatch` and `planMove` compute the proposed tier first, then compare against `descendants` ranks; they never mutate `items`.

- [ ] **Step 4: Run them and see them pass**

```bash
npm test
```
Expected: 21 passing, 0 failing.

- [ ] **Step 5: Commit**

```bash
git add src/rules.js test/rules.test.js
git commit -m "Add the ladder rules: linking, moves, progress"
```

---

### Task 3: The D1 storage layer

**Files:**
- Create: `src/store.js`, `test/fake-store.js`

**Interfaces:**
- Consumes: a D1 database object (`env.DB`) and `Item` rows from Task 2.
- Produces:
  - `createStore(db): Store` where `Store` is
    - `list(): Promise<Item[]>`
    - `insert(item: Item): Promise<void>`
    - `update(id: string, fields: object): Promise<void>`
    - `remove(id: string): Promise<void>` — nulls `parent_id` on children first, then deletes, in one `db.batch()`
    - `move(id: string, tier: string, from: string[], to: string[]): Promise<void>` — one `db.batch()`; when `from === to`, renumber once
  - `test/fake-store.js` exporting `createFakeStore(seed = []): Store` — same five methods over an array, so Task 4 can test routing without SQL. It throws `not-found` on unknown ids.

- [ ] **Step 1: Write `test/fake-store.js`**

Array-backed, no DB. `list` returns copies. `insert` throws if the id exists. `update` throws `new Error('not-found')` for an unknown id. `remove` also nulls children. `move` rewrites positions from `from`/`to` and sets the card's tier.

- [ ] **Step 2: Write `src/store.js` against real D1**

`list` is `SELECT * FROM items ORDER BY tier, position`. `update` builds `SET` from the keys present, so callers pass only what changed. `move` runs one `db.batch()` of `UPDATE items SET tier=?, position=? WHERE id=?` statements. No validation here — Task 2 already decided.

- [ ] **Step 3: Prove the SQL against the local D1 by hand**

With `npx wrangler dev` running later in Task 5 this becomes redundant, but do it now with the CLI so a broken statement is caught before there's a server:

```bash
npx wrangler d1 execute 5years --local --command "INSERT INTO items (id,title,tier,position,created_at) VALUES ('a','A','today',0,'2026-01-01'),('b','B','today',1,'2026-01-01'); UPDATE items SET position=1 WHERE id='a'; UPDATE items SET position=0 WHERE id='b'; SELECT id, position FROM items ORDER BY position"
```
Expected: `b|0` then `a|1`. Then clear the table (`DELETE FROM items`) so Task 5 starts empty.

- [ ] **Step 4: Commit**

```bash
git add src/store.js test/fake-store.js
git commit -m "Add the D1 store and an in-memory double for tests"
```

---

### Task 4: HTTP routing and the JSON contract

**Files:**
- Create: `src/app.js`
- Test: `test/app.test.js`

**Interfaces:**
- Consumes: `createFakeStore` (Task 3), every `plan*` function and `progressOf`/`isReady` (Task 2).
- Produces: `createApp(store): { handle(request: Request): Promise<Response | null> }`. Returns `null` for any path not starting `/api/`, which is how `src/index.js` knows to fall through to assets.

Routes, all JSON, all bodies parsed with `await request.json()` guarded so malformed input is a `400 {error:'bad-json'}`:

| method | path | body | success |
|---|---|---|---|
| GET | `/api/items` | — | `200 {items}` |
| POST | `/api/items` | `{title, note?, tier, parent_id?}` | `201 {items}` |
| PATCH | `/api/items/:id` | any of `{title, note, tier, parent_id, done_at}` | `200 {items}` |
| DELETE | `/api/items/:id` | — | `200 {items}` |
| POST | `/api/move` | `{id, tier, index}` | `200 {items}` |

Shaping happens in one place: `toClient(item, items)` adds `progress: progressOf(item.id, items)` and `ready: isReady(item.id, items)`.

- [ ] **Step 1: Write the failing tests**

`test/app.test.js` uses `createFakeStore` and calls `createApp(store).handle(new Request(url, init))`.

1. `GET /api/items returns progress and ready` — seed a five card with a done month child; `items[0].progress` is `{done:1,total:1}`, `ready === true`.
2. `POST /api/items returns 201 and the whole list` — body `{title:'Apply', tier:'today'}`; status 201, `items.length === 1`, `items[0].id` is a uuid.
3. `POST /api/items with broken JSON returns 400 bad-json`.
4. `POST /api/items with a same-row parent returns 422 parent-not-higher`.
5. `PATCH an unknown id returns 404 not-found`.
6. `PATCH that would break the ladder returns 422 blocked-by-steps with blockedBy` — seed year with two month children, patch the year card to `week`; assert `body.blockedBy === 2`.
7. `marking a done card done again is a no-op` — two identical PATCHes both 200; the second body still has one item with that `done_at`.
8. `DELETE keeps the children and unlinks them` — after delete, the child is present with `parent_id === null`.
9. `POST /api/move beyond the row clamps to the end` — `index: 99` on a one-card row; 200, card is last.
10. `POST /api/move into an unknown tier returns 422 unknown-tier`.
11. `a write recomputes the parents' progress` — mark the only child done via PATCH, then assert the parent in the returned body has `progress.done === 1` and `ready === true`.
12. `a non-api path returns null` — `handle(new Request('http://x/'))` is `null`.

- [ ] **Step 2: Run and watch them fail**

```bash
npm test
```
Expected: `Cannot find module '../src/app.js'`.

- [ ] **Step 3: Implement `src/app.js`**

Routing is a small `if` chain on `url.pathname` and `request.method`. Each handler: load `store.list()`, call the matching `plan*`, write on success, re-list, respond with `{items: rows.map(r => toClient(r, rows))}`. On `{ok:false}` respond `422 {error: reason, blockedBy}`. Catch `Error('not-found')` from the store as `404`.

- [ ] **Step 4: Run and see them pass**

```bash
npm test
```
Expected: 33 passing (21 from Task 2, 12 here), 0 failing.

- [ ] **Step 5: Commit**

```bash
git add src/app.js test/app.test.js
git commit -m "Add the JSON API and its contract tests"
```

---

### Task 5: Wire the Worker and prove it end to end

**Files:**
- Create: `src/index.js`, `public/index.html` (placeholder only, replaced in Task 6)

**Interfaces:**
- Consumes: `createApp` (Task 4), `createStore` (Task 3).
- Produces: `export default { fetch(request, env, ctx) }` — `/api/*` goes to the app, everything else to `env.ASSETS.fetch(request)`.

- [ ] **Step 1: Write `src/index.js`**

```js
export default {
  async fetch(request, env) {
    const response = await createApp(createStore(env.DB)).handle(request);
    return response ?? env.ASSETS.fetch(request);
  },
};
```

- [ ] **Step 2: Write a placeholder `public/index.html`**

```html
<!doctype html><meta charset="utf-8"><title>5 Years</title><p>Ladder loading…</p>
```

- [ ] **Step 3: Smoke the real thing**

```bash
npm run db:local
npx wrangler dev --port 8787
```
In another shell, against the real Worker and real local D1:

```bash
curl -s localhost:8787/api/items
curl -s -X POST localhost:8787/api/items -H 'content-type: application/json' -d '{"title":"Apply to a research job","tier":"month"}'
curl -s -X POST localhost:8787/api/items -H 'content-type: application/json' -d '{"title":"Email the lab","tier":"week","parent_id":"<id from above>"}'
curl -s localhost:8787/api/items
curl -s -X PATCH localhost:8787/api/items/<month id> -H 'content-type: application/json' -d '{"tier":"week"}'
curl -s localhost:8787/
```

Expected, in order: `{"items":[]}`; a card with a uuid; the week card; an `items` array of two where the month card has `progress:{done:0,total:1}` and the week card has `progress:null, ready:false`; a `422 blocked-by-steps` (the month card cannot drop below its own step); the placeholder HTML.

- [ ] **Step 4: Commit**

```bash
git add src/index.js public/index.html
git commit -m "Serve the API and static assets from one Worker"
```

---

### Task 6: The ladder, rendered

**Files:**
- Create: `public/index.html` (rewrite), `public/style.css`, `public/main.js`

**Interfaces:**
- Consumes: `GET /api/items` from Task 5.
- Produces, all global on `window` for the later tasks to use from `sheet.js` and `drag.js`: `state.items`, `load()`, `render()`, `request(path, init)` which throws `{reason}` on 422/404, and the card markup contract `li.card[data-id]`. `request`'s `init.body` is a **plain object**; `request` stringifies it and sets the JSON content type.
- `main.js` declares its own `const TIERS = ['today','week','month','year','five']` and the labels `['Today','This Week','This Month','This Year','5 Years']`. The browser cannot import from `src/`, so this list is deliberately duplicated; keep it identical.

Markup, exactly this structure (Tasks 7–9 extend it, so keep the hooks):

```html
<header>
  <h1>5 Years</h1>
  <div class="views"><button data-view="ladder" aria-pressed="true">Ladder</button><button data-view="done" aria-pressed="false">Done</button></div>
</header>
<main id="rows"></main>
<button id="fab" aria-label="Add a card">＋</button>
<div id="toast" role="status" aria-live="polite"></div>
```

Each row, built by `render()`:

```html
<section class="row" data-tier="week">
  <h2>This Week <button class="add" data-add="week" aria-label="Add to This Week">＋</button></h2>
  <ol class="cards" data-tier="week"></ol>
</section>
```

Each card:

```html
<li class="card" data-id="{{id}}">
  <div class="body">
    <button class="title">{{title}}</button>
    <p class="note">{{note}}</p>
    <div class="meta">
      <div class="bar" aria-hidden="true"><i style="width:57%"></i></div>
      <span class="chip">↳ This Year: get a research role</span>
    </div>
  </div>
  <button class="check" aria-label="Mark done">✓</button>
  <button class="edit" aria-label="Edit card">✎</button>
  <button class="add-step">＋ Add a step</button>
</li>
```

`.add-step` is not rendered on `today` cards — there is no row below them.

Row labels: Today, This Week, This Month, This Year, 5 Years. Empty rows still render, with a muted "nothing here yet" line.

- [ ] **Step 1: Write `public/index.html`**

Doctype, `<meta name="viewport" content="width=device-width,initial-scale=1">`, the header/main/fab/toast above, `<link rel="stylesheet" href="/style.css">`, `<script type="module" src="/main.js">`. No inline styles.

- [ ] **Step 2: Write `public/style.css`**

Light and quiet: `--page:#f7f5f2`, `--surface:#ffffff`, `--ink:#1b1a18`, `--muted:#6d6862`, `--line:#e8e4de`, `--warm:hsl(20 78% 50%)`, `--danger:#b3261e`. Those are the only colours — the warm accent carries progress, `--danger` appears on Delete and nowhere else, everything else is ink on white. Page padding `clamp(1rem, 4vw, 1.75rem)`, row gap `clamp(1.25rem, 3vw, 2rem)`, card padding `1rem 1.125rem`, and every interactive control is at least 44×44 with 8px between neighbours. Cards are 268px wide on phones and 304px above `640px`, in a horizontally scrolling `.cards` row with `scroll-snap-type: x proximity` and `scroll-padding-inline` equal to the page padding. Cards: radius 14px, `border:1px solid var(--line)`, `box-shadow:0 1px 2px hsl(30 20% 20% / .06)`. `.title` and `.note` use `display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden`. `.card` sets `background: color-mix(in oklab, var(--warm) calc(var(--p, 0) * 14%), var(--surface))` and warms its border with it at half strength, so progress reads as warmth rather than a highlight — that tint is the only colour on the page. `.card` is a two-column grid — `1fr 44px` — with `.body` in the first column and `.check`/`.edit` stacked at 44×44 in the second, `.check` ringed in `--line`. `.add-step` spans both columns along the bottom at 44px tall in `--muted`, warming on hover. Done cards fade to `opacity:.72` rather than changing hue. Focus is `outline:2px solid var(--warm); outline-offset:2px`. Base type 16px/1.5, titles `clamp(1.35rem, 2vw, 1.6rem)`, and `prefers-reduced-motion: reduce` drops the transitions.

- [ ] **Step 3: Write `public/main.js`**

`load()` fetches `/api/items`, sets `state.items`, calls `render()`. `render()` builds the five rows in `TIERS` order, filters `state.items` by tier and sorts by `position`, sets `--p` on cards with progress, and hides `.bar`/`.chip` when absent. `request(path, init)` sends JSON, and on a non-2xx throws `{reason: body.error}` after `showToast`. `showToast(text)` writes to `#toast` and clears it after 4 s.

- [ ] **Step 4: Verify by hand**

```bash
npm run db:local && npx wrangler dev --port 8787
```
Seed with `curl` (three cards: a five card, a month card parented to it, a today card with a 120-character title). Open `localhost:8787` and check: five rows in order; the month card shows a `↳ 5 Years: …` chip; the five card shows a thin bar; the long title clamps to two lines and does not push the `✓` off the card; at 375px wide in devtools the rows scroll sideways and the header stays put.

- [ ] **Step 5: Commit**

```bash
git add public/index.html public/style.css public/main.js
git commit -m "Render the five rows and their cards"
```

---

### Task 7: Dragging a card, within a row and across rows

**Files:**
- Create: `public/drag.js`
- Modify: `public/index.html` (script tag), `public/main.js` (call `initDrag()` after the first render)

**Interfaces:**
- Consumes: `state.items`, `request`, `render`, `showToast` from Task 6, and `POST /api/move` from Task 4.
- Produces: `initDrag()` — one delegated pointerdown listener on `#rows`, installed once.

- [ ] **Step 1: Implement `initDrag()`**

On `pointerdown` over `.card` but not over `.check`/`.edit`/`.title`/`.add-step`: record start x/y, the card element, the source row, and call `setPointerCapture`. On `pointermove`, do nothing until the distance exceeds **6 px**; then add `.dragging` (opacity .45), and position a `position:fixed` ghost clone under the pointer with `pointer-events:none`. On `pointerup`: remove the ghost, find the drop target with `document.elementFromPoint`, climb to the nearest `.cards` (fall back to "no move"), compute the insert index by comparing the pointer x against each card's `getBoundingClientRect()` midpoint, and — only if tier or index changed — `await request('/api/move', {method:'POST', body: {id, tier, index}})`, then `render()`. A no-op drop re-renders nothing. On a 422, `showToast` the reason and `render()` to snap back.

Cancel on `pointercancel` and on Escape. Set `touch-action: none` on `.card` in CSS so a horizontal drag doesn't fight the row's scroll; the row keeps `touch-action: pan-x`.

- [ ] **Step 2: Verify by hand**

```bash
npx wrangler dev --port 8787
```
With a few cards per row: drag the third card of Today to the front — order changes and survives a reload. Drag a Today card onto the This Week row — it moves and keeps its parent link. Drag a parent card onto a row at or below one of its own steps — a toast says steps are in the way and the card snaps back. On a 375px viewport, tap-scroll the Today row — it scrolls and no card is picked up; a long press then move does drag it.

- [ ] **Step 3: Commit**

```bash
git add public/drag.js public/index.html public/main.js
git commit -m "Drag cards within and between rows"
```

---

### Task 8: The card sheet — create, edit, complete, link, delete

**Files:**
- Create: `public/sheet.js`
- Modify: `public/index.html` (the two dialogs), `public/main.js` (wire `✓`, `.title`/`.edit`, `＋` on rows, `#fab`)

**Interfaces:**
- Consumes: `request`, `render`, `state`, `showToast` from Task 6; `GET` items already in memory; `POST/PATCH/DELETE` from Task 4.
- Produces: `openSheet({mode: 'create' | 'edit', item?, tier?, parentId?})`.

One `<dialog id="sheet">` with two panes, one `<dialog id="confirm">` for the two confirmations. Pane order is fixed: title, note, **Mark done**, Timeframe, Feeds into, Delete.

- [ ] **Step 1: Write the sheet markup**

`<dialog id="sheet">` containing `.pane-main` and `.pane-parent`, toggled by a `.back` button in the parent pane. `.pane-main` holds `<input class="f-title">`, `<textarea class="f-note">`, `<button class="f-done">Mark done</button>`, `<div class="f-tier">` with five `<button aria-pressed>` labels Today/This Week/This Month/This Year/5 Years, `<button class="f-parent">Feeds into · <span>Nothing yet</span></button>`, `<button class="f-child">＋ Make child</button>`, and `<button class="f-delete">Delete card</button>`. `.pane-parent` holds a `.f-search` input and a `<ul>` of candidates, with `Nothing` pinned first.

`<dialog id="confirm">` holds `.c-title`, `.c-body`, `<button class="c-cancel">Cancel</button>`, `<button class="c-ok">…</button>`; its text is set per use.

- [ ] **Step 2: Implement `openSheet`**

`mode:'create'` hides `.f-delete`, focuses the title, and hides `.f-tier` when a `tier` was passed in (row `＋` and card `＋`); it shows `.f-tier` when opened by `#fab`. `mode:'edit'` prefills everything.

- Autosave: `change`/`blur` on title and note PATCH only the changed field. A blank title reverts to the previous value and toasts "A card needs a title".
- Tier buttons select locally; the PATCH is sent in the dialog's `close` handler, so the card never jumps rows behind the sheet.
- `.f-done` sends `{done_at: new Date().toISOString()}`; on a done card it reads `Reopen` and sends `{done_at: null}`. If the card has open descendants, `confirm` first: title "3 steps still open", body "Mark it done anyway? They stay open and show it's closed.", ok "Mark done". When the card is done, show `3 steps still open` in the confirm only once — no second warning later.
- `.f-delete` → `confirm`: title `Delete “{{title}}”?`, body `.f-parent`-aware: with steps, "Its 3 steps stay, they just stop feeding into it."; without, "This can't be undone."; ok "Delete". Then `DELETE`.
- `.f-child` is shown only in `mode:'edit'` and only when the card's tier is not `today`: it reopens the same dialog with `openSheet({mode:'create', tier: TIERS[TIERS.indexOf(item.tier) + 1], parentId: item.id})`, so the new card is blank except *Feeds into*.
- `.f-parent` switches to `.pane-parent` and lists every card with `rank(tier) > rank(card.tier)` and no `done_at`, from `state.items`, with the local `rank` order copied from `src/rules.js`'s tier order. Typing filters by title. `Nothing` sends `{parent_id: null}`.
- Every successful write replaces `state.items` from the response and calls `render()`. A `404` closes the sheet and reloads. A `422` shows its reason and reloads so the sheet matches the server.

- [ ] **Step 3: Wire the entry points in `public/main.js`**

`.check` → the same done path as `.f-done` (no confirm when there are no open descendants). `.title`, `.edit` and the card body → `openSheet({mode:'edit', item})`. Row `.add` → `openSheet({mode:'create', tier})`. `#fab` → `openSheet({mode:'create'})`. `.add-step` → `openSheet({mode:'create', tier: TIERS[TIERS.indexOf(card.tier) + 1], parentId: card.id})`. Clicking anywhere on `.card` that is not `.check`/`.edit`/`.title`/`.add-step` also opens the sheet.

On a card whose parent is done, replace the chip with `↳ done: {{parent.title}}` in a muted style.

- [ ] **Step 4: Verify by hand**

`npx wrangler dev --port 8787`, then: create a card with only a title from a row `＋` (no Timeframe field shown, card lands in that row, no Delete button). Create from `#fab` and pick 5 Years. Open a This Month card and press `＋ Make child` — the sheet is blank, *Feeds into* already names that card, no Timeframe field, and saving puts the new card in This Week showing its chip; a Today card shows no `＋ Make child`. Open an existing card, rename it, close by clicking the backdrop — the new name is there after a reload. Change a card's timeframe to one above its children, close — a toast says steps are in the way and the card is where it was. Mark a leaf done with `✓` — it leaves the Ladder. Mark a card with two open steps done — one confirm, then it leaves and its steps show `↳ done: …`. Reopen it from Done. Delete a card with steps — the steps survive, unlinked. Turn the network off in devtools and rename a card — the old name comes back and a toast explains. Open a card in two tabs, delete it in one, rename in the other — that tab's sheet closes and the list refreshes.

- [ ] **Step 5: Commit**

```bash
git add public/sheet.js public/index.html public/main.js
git commit -m "Add the card sheet: create, edit, complete, link, delete"
```

---

### Task 9: The Done view

**Files:**
- Modify: `public/main.js`, `public/style.css`

**Interfaces:**
- Consumes: `state.items` (which includes done cards — `GET /api/items` never filters) and `openSheet`.
- Produces: nothing other tasks use.

- [ ] **Step 1: Implement the view switch**

`state.view` is `'ladder'` or `'done'`, held in memory only. `render()` branches: Ladder filters `done_at === null`; Done keeps only `done_at !== null` and sorts each row by `done_at` descending. In Done, `.check` becomes a `↻` with `aria-label="Reopen"`, cards are not draggable (`initDrag` ignores `.done` rows), and there are no `＋` buttons or `#fab`. Both buttons keep `aria-pressed` in sync. Empty Done view: "Nothing closed yet."

- [ ] **Step 2: Verify by hand**

`npx wrangler dev --port 8787`: close three cards across different rows, switch to Done — grouped by row, newest first, no drag, no add buttons. Click `↻` on the oldest — it returns to the end of its row on the Ladder, still linked to its parent, and the parent's bar shows the new count. Reload on Done — the app opens on the Ladder.

- [ ] **Step 3: Commit**

```bash
git add public/main.js public/style.css
git commit -m "Add the Done view with reopen"
```

---

### Task 10: Deploy behind Cloudflare Access

**Files:**
- Modify: `wrangler.jsonc`, `README.md` (new)

**Interfaces:**
- Consumes: everything.
- Produces: a public hostname that only the owner can open.

Needs three inputs from the owner before the first sub-step that touches Cloudflare: the **zone** the app will live in, the **hostname** (e.g. `ladder.example.com`), and the **email** allowed through Access. The team domain is known: `your-team.cloudflareaccess.com`. Do not guess any of the three.

- [ ] **Step 1: Commit what exists before touching production**

```bash
git status
git add -A
git commit -m "Prepare for deploy"
```
Only if something is uncommitted.

- [ ] **Step 2: Apply the schema to the real database**

```bash
npm run db:remote
npx wrangler d1 execute 5years --remote --command "SELECT count(*) FROM items"
```
Expected: `0`.

- [ ] **Step 3: Add the custom domain and deploy**

Add to `wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "<hostname>", "custom_domain": true }]
```

Then `npm run deploy`. Expected: it prints the Worker URL and the custom domain, and `curl -s https://<hostname>/api/items` returns `{"items":[]}`.

- [ ] **Step 4: Put Access in front of it**

In the Cloudflare dashboard, on the `example-team` account: **Zero Trust → Access → Applications → Add an application → Self-hosted**.
- Application name `Life Ladder`, session duration `1 month`.
- Public hostname: the `<hostname>` from Step 3.
- Add a policy: name `Only me`, action **Allow**, include **Emails** = `<email>`.
- In the application's **Authentication** settings, ensure **One-time PIN** is enabled as a login method.

- [ ] **Step 5: Prove the lockdown**

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<hostname>/api/items
```
Expected: `302` (redirect to the Access login). In a browser, the hostname shows the Cloudflare Access screen, the PIN arrives by email, and after it the ladder loads. On a phone, the same hostname does the same.

- [ ] **Step 6: Write `README.md`**

Four lines: what the app is, `npm run dev` for local, `npm run db:local` to apply the schema locally, `npm run deploy` plus the Access app name for production.

- [ ] **Step 7: Commit**

```bash
git add wrangler.jsonc README.md
git commit -m "Deploy behind Cloudflare Access"
```

**How it went on 25 November 2026.** The owner kept the `workers.dev` hostname, so Step 3's
custom domain was skipped: there is no route, and the worker answers on
<https://5years.example.workers.dev>. The remote database was created with
`npx wrangler d1 create 5years` (`00000000-0000-0000-0000-000000000000`) and Step 2's
migration applied; create, done, delete and a static asset were exercised against it.
Step 4 moved to the workers.dev switch instead of a self-hosted app: **Workers & Pages →
5years → Settings → Domains & Routes → Enable Cloudflare Access**, because Access cannot
name a hostname that is not in the owner's zone. That needs the owner's click — the
wrangler login on this machine carries no Access scope.
