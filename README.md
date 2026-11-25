# 5 Years

A five-row ladder — **Today → This week → This month → This year → Five years**, top to
bottom — where every card works towards one card further down, so a thing done today
visibly reaches something that is only possible in five years. A card warms faintly as
the steps under it are finished.

## Run it

```bash
npm install
npm run dev        # http://localhost:8787
npm test           # 91 tests, no network needed
npm run db:local   # apply the migrations to the local D1 database
```

Local data lives in `.wrangler/` and survives restarts. Copy
`.dev.vars.example` to `.dev.vars` first: it names you for local requests
(`LOCAL_USER`) and holds the key that seals card text (`DATA_KEY`).

## Deploy

```bash
npx wrangler secret put DATA_KEY     # once: 32 random bytes, base64
npx wrangler secret put POLICY_AUD   # once: the Access application's audience tag
npx wrangler d1 execute 5years --remote --command "SELECT * FROM items" > items-backup.json
npm run db:remote                    # applies every migration, tracked in d1_migrations
npm run deploy                       # worker + assets
```

Live at <https://5years.example.workers.dev>, backed by the D1 database `5years`
(`00000000-0000-0000-0000-000000000000`).

**Access is the front door, and the Worker checks the token.** Cloudflare Access sits
in front of the Worker and admits the emails on its policy by one-time PIN
(**Workers & Pages → 5years → Settings → Domains & Routes → Cloudflare Access**). The
Worker verifies the Access JWT against the team's signing keys and refuses anything
without one, so removing the policy does not quietly open the app: `/api/*` answers
`401` instead. `TEAM_DOMAIN` is in `wrangler.jsonc`; `POLICY_AUD` is the application's
audience tag from the Access page. Until that secret exists the Worker trusts nobody
and answers `401`, rather than accepting a token minted for another application.

Generate a key with:
`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

Changing `DATA_KEY` makes every stored card unreadable — each one then shows
"This card could not be opened" instead of vanishing — and there is no rotation.

## Who sees what

Every board belongs to the email that signed in. `src/app.js` threads the user id
through every query, and an id from someone else's board answers exactly like a missing
one, so the API cannot be used to look around. Titles and notes are sealed with
AES-GCM before they reach the database, with the user id and field name as additional
data so a ciphertext cannot be moved onto another card or another person; the
timeframe, position and dates stay in clear because the ladder rules need them.

That makes card text unreadable in the D1 console and in `wrangler d1 execute` output:

```bash
npx wrangler d1 execute 5years --remote --command "SELECT title FROM items LIMIT 3"
```

prints `v1.…` tokens, not words. The deployment owner holds `DATA_KEY` and can decrypt —
that is the trade for having no passphrase and no way to lose the board.

## How it is built

`src/rules.js` holds every rule as a pure function (links, progress, moves, refusals);
`src/store.js` is the only file with SQL; `src/access.js` verifies the Access token;
`src/seal.js` encrypts the two fields that hold words; `src/app.js` turns HTTP into calls
on those; `public/` is the browser app with no build step. Every write answers with the whole
list, computed server-side, so the page never works out progress itself.

The link icon on a card opens a search of every card in another timeframe: pick a
longer goal and this card feeds it, pick a tighter card and that card becomes a step
under this one. A card keeps at most one parent, and picking replaces it.

Dragging works with a mouse or pen. On a phone the card's **＋ Make child** in the sheet is
the path to a linked step, because a horizontal row has to stay scrollable.

Under 640px a card shows only its title, its completion bar and ✎ — the note and the link
chip live in the sheet, so several cards fit across a phone.

The round button bottom-left turns the five rows into five columns: Today on the left,
then the week, the month, the year and the five years, each column scrolling on its own.
The choice is kept in `localStorage`, so a phone can sit in columns while the desktop
stays in rows.
