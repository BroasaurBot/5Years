# 5 Years

A five-row ladder — **Five years → This year → This month → This week → Today** — where
every card can feed into one card in a higher row, so a thing done this week visibly
reaches something that is only possible in five years. Each card shows how much of what
sits under it is done.

## Run it

```bash
npm install
npm run dev        # http://localhost:8787
npm test           # 37 tests, no network needed
npm run db:local   # apply migrations/0001_init.sql to the local D1 database
```

Local data lives in `.wrangler/` and survives restarts.

## Deploy

```bash
npm run db:remote   # schema to the remote database (first deploy only)
npm run deploy      # worker + assets
```

Live at <https://5years.example.workers.dev>, backed by the D1 database `5years`
(`00000000-0000-0000-0000-000000000000`). To keep it private, enable Cloudflare Access
on it in the dashboard: **Workers & Pages → 5years → Settings → Domains & Routes →
Enable Cloudflare Access**, then set the only allowed email.

## How it is built

`src/rules.js` holds every rule as a pure function (links, progress, moves, refusals);
`src/store.js` is the only file with SQL; `src/app.js` turns HTTP into calls on those
two; `public/` is the browser app with no build step. Every write answers with the whole
list, computed server-side, so the page never works out progress itself.

Dragging works with a mouse or pen. On a phone the card's own **＋ Make child** is the
path to a linked step, because a horizontal row has to stay scrollable.
