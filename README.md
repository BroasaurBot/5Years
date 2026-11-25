# 5 Years

A five-row ladder — **Today → This week → This month → This year → Five years**, top to
bottom — where every card works towards one card further down, so a thing done today
visibly reaches something that is only possible in five years. A card warms faintly as
the steps under it are finished.

## Run it

```bash
npm install
npm run dev        # http://localhost:8787
npm test           # 52 tests, no network needed
npm run db:local   # apply migrations/0001_init.sql to the local D1 database
```

Local data lives in `.wrangler/` and survives restarts.

## Deploy

```bash
npm run db:remote   # schema to the remote database (first deploy only)
npm run deploy      # worker + assets
```

Live at <https://5years.example.workers.dev>, backed by the D1 database `5years`
(`00000000-0000-0000-0000-000000000000`).

**Access is the only lock.** The app has no accounts and no auth code: Cloudflare Access
sits in front of the Worker and admits one email by one-time PIN. It is configured under
**Workers & Pages → 5years → Settings → Domains & Routes → Cloudflare Access**. If that
policy is ever removed, every card and every write is open to anyone who knows the URL.

## How it is built

`src/rules.js` holds every rule as a pure function (links, progress, moves, refusals);
`src/store.js` is the only file with SQL; `src/app.js` turns HTTP into calls on those
two; `public/` is the browser app with no build step. Every write answers with the whole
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
