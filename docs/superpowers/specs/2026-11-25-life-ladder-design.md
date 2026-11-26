# Life Ladder — design

## Intent

A paper five-year plan gets lost and can't show you why today matters. This is
the same planning habit as a web app: five stacked rows of cards, where a card
can be linked to the bigger card it serves. The whole point is seeing that this
week's "apply to a research job" reaches a five-year "PhD". Second point: the
five-year goals you're actually feeding stand out from the ones you aren't.

One user. Private. Phone for Today/This Week, desktop for the long view. A card
never needs a parent — most Today and This Week cards will have none.

## The five rows

Top to bottom, tightest horizon first:

| tier   | label      |
|--------|------------|
| today  | Today      |
| week   | This Week  |
| month  | This Month |
| year   | This Year  |
| five   | 5 Years    |

Each row reads left to right, most important first. Cards are a title plus an
optional short note. Every row scrolls horizontally when it overflows.

## Cards and links

- A card lives in one row and links to **at most one parent**, from any
  strictly higher row (This Month → This Year, or → 5 Years). Linking is
  optional and always reversible.
- Stored links go **upward only** (this week's task points at this month's
  goal), which makes cycles impossible and keeps "what is this for?" one column
  away. The *action* is not directional: the link search offers every card in
  every other timeframe, and whichever card sits in the longer timeframe becomes
  the parent — pick a five-year goal from a week card and the week card feeds it;
  pick a today card from a week card and that today card becomes a step under it.
  Picking a card that already had a parent replaces that link. Same-row pairs are
  refused (`same-tier`), as are done cards as parents.
- A parent's **progress** counts **all descendants**, not just direct children,
  so a 5-year goal fed by a year goal fed by months is fed by the months too.
  Completed cards keep counting (in the numerator), so finishing work never
  makes a card go down. There is no bar: the ratio is shown as warmth in the
  card's surface, and only finished steps warm it (adding a step changes
  nothing), so the tint means "work behind this has closed", not "this has
  children". It tops out at 11%, faint enough to keep white the dominant card,
  and the scale is relative: a card's warmth is its finished-step count over
  `max(warmest card's count, 10)`, so the warmest card keeps deepening as it
  gains steps up to ten and then holds, while every other card is read against
  it.
- A card is never completed automatically: finishing every step leaves the
  parent to you. A card with no descendants, or none finished, stays white.
- Completing a card that still has open descendants asks first ("3 steps still
  open"). If you go ahead, the card lands in Done and its open children render a
  muted `↳ done 25 Nov: <parent title>` chip on the card face, so the date a
  thing was achieved is visible from below. The Done view repeats the card's
  own date (`Done 25 Nov`).
- Deleting a parent **unlinks** its children, never deletes them.
- The card face has two corner buttons: **edit** and **link**. Link opens the
  link search for that card directly. Creating a step downwards lives in the
  sheet (`＋ Make child`), which pre-selects the parent and defaults to the row
  above it. Completion is the widest control on the card — a full-width bar at
  its foot. A new card is finished with a primary `Add card` button and is not
  written to the database before it: picking a parent is not a commit.
- **Linking an existing card** goes through a `link` action on the card: a picker
  listing cards from the higher rows, searchable by title, with "no parent" to
  unlink. Same picker appears in the edit sheet, which also carries a row
  selector — the fallback for moving a card without a drag.

## The card

Title, note, a full-width done button, and two corner buttons.

```
┌──────────────────────────────────┬───┐
│ Renew the passport            ✎  │ ⛓ │  ← ✎ edit, ⛓ link, both 44px targets
│ Expires in June                  │   │  ← clamped to two lines, three on a phone
│ ↳ This Year · Sort out the visa  │   │  ← parent chip, only when there is one
├──────────────────────────────────┴───┤
│ ✓ Mark done                          │  ← the widest control: the daily action
└──────────────────────────────────────┘
```

- **`✓ Mark done`** is a bar across the foot of the card, because completing is
  what gets done every day and a strip of small icons made it the smallest thing
  on the card. With open descendants it asks first (`3 steps still open`); on a
  done card it reads `↻ Reopen`.
- **`✎` edit** and the **chain link** icon are 44px circles in the top-right
  corner. Everything else on the card opens the sheet.
- **No progress bar.** The ratio shows as warmth in the surface, and only
  finished steps warm it, to a maximum of 11% and relative to the warmest card.
- **Parent chip** reads `↳ This Week · <title>`, or `↳ done 25 Nov: <title>`
  once the parent is complete. It ellipses before the title does.
- **Drag by the body**: nothing counts as a drag until the pointer moves 6px,
  so a click or tap never turns into a nudge. Touch pointers never drag at all —
  a finger is left to the browser's own scrolling, and the sheet is the touch
  path for moving a card.

## The card sheet

Opened by the card, the `✎`, or a `+` button. Everything about the card is
editable here and nothing is hidden behind another screen:

1. **Title** — big, edited in place.
2. **Note** — optional, can stay empty.
3. **Mark done** — primary button, directly under the note. With open
   descendants it reads `Mark done · 3 steps still open` and asks first. On a
   done card: `Reopen`.
4. **Timeframe** — five-way row selector, centred under a small `Timeframe`
   label and of even width, because it is the one row on the sheet that reads as
   a choice. It sits with *Works towards* and *Make child* in one section behind a
   hairline: what the card is above, where it sits below. The move is applied
   when the sheet closes, so the card doesn't jump rows under your finger.
5. **Works towards** — the link search. Reads `Nothing yet` or the parent's
   title; opens a searchable list of every card in the *other* rows, grouped by
   row from tighter to longer, with `Nothing` at the top to unlink. The pick
   decides the direction by timeframe; a hint above the list says so.
6. **`＋ Make child`** — the fast path for building the ladder downwards, and
   the one that works on a phone: open *This Month* on the train, tap *Make
   child*, and you are in a blank new card already fed into it, one row lower.
   Same sheet as creating from scratch, so there is nothing new to learn; hidden
   on Today cards, which have no row below.
7. **`↓ Delete card`** — bottom, quiet until hovered, its own confirm.

Edits save as you leave each field, and the row change on close, so there's no
Save button and nothing is lost by closing. A **new** card is the exception: it
is not written until `Add card`, so a linked parent or a half-typed title cannot
leave a stray card behind.

**Creating a card** uses the same sheet, opened three ways:

- `+` on a row — timeframe fixed and hidden, card appended to that row.
- `＋ Make child` in the sheet — one row tighter, *Works towards* already set to
  that card; the card is created when you press `Add card`.
- `＋` floating bottom-right — timeframe selector shown, defaults Today.
  Labelled `Add card`.

Either way: **Delete is hidden** (there is no id yet) and **Add card** is
the primary action. *Mark done* is
there from the start, which makes logging something you just did one action.

## Look

White, roomy, and quiet. A near-white page, white cards, and one warm accent
used only for progress: a card glows faintly warmer as its steps close, to a
maximum of 11%. Nothing else is coloured except `Delete`, which is the only red
in the app. Rows are one soft grey tray each — inset from the page edge and
rounded to the card radius — so the five timeframes read as five places rather
than five stripes; the gaps between them stay page-white. Generous padding
throughout so nothing is crammed against an edge on a phone, and no
illustration, no gradient, no second accent, no progress bar.

## Views

1. **Ladder** — all five rows, plus a `+` on each and a floating `＋` for
   adding from anywhere. Two layouts, switched by one `▥`/`▤` button in the
   bottom-left corner: **rows** (Today first, each row a horizontal tray — the
   phone default) and **columns** (Today's column on the left, each column
   scrolling on its own, for a wide screen). The choice lives in localStorage,
   so it is per device: a phone and a laptop can show different layouts. There is
   no separate mobile screen.
2. **Done** — everything with a completion date, grouped by row, newest first,
   with a restore that appends the card to the end of its row and re-links it
   **only if** the old parent still exists, is still in a higher row, and is not
   itself done. Otherwise it comes back unlinked.

Completed cards leave the Ladder. Nothing is ever hard-deleted except by an
explicit delete with a confirm.

## Rules the API enforces

Because a card and its descendants must stay in ascending rows:

- **Promoting a card above its own parent** simply clears the card's
  `parent_id` — nothing below it is affected, and it can be re-linked.
- **Demoting a card below any of its descendants** is refused with a message
  naming how many steps are in the way. Nothing is unlinked behind your back;
  you move those steps up first.
- `parent_id` must exist, be open, and sit in a strictly higher row at write
  time; otherwise the PATCH is rejected with a reason the client shows as a
  toast and the optimistic update is rolled back.
- Deleting or completing a parent never deletes or completes a child.

## Stack

- **One Cloudflare Worker** serving a single-page app from static assets plus a
  small JSON API. Plain HTML/CSS/JS, no framework, no build step: the UI is one
  page, one stylesheet, one script.
- **D1** database, one table.
- **Cloudflare Access** in front of the whole hostname, policy limited to the
  owner's email with a one-time PIN. No authentication code in the app. Team
  domain: `your-team.cloudflareaccess.com`. Still needed before the first
  deploy: the zone, the hostname for the app, and the owner's email.

```sql
CREATE TABLE items (
  id          TEXT PRIMARY KEY,      -- crypto.randomUUID()
  title       TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  tier        TEXT NOT NULL,         -- today|week|month|year|five
  position    INTEGER NOT NULL,      -- order within tier
  parent_id   TEXT REFERENCES items(id) ON DELETE SET NULL,
  done_at     TEXT,                  -- ISO timestamp, null = open
  created_at  TEXT NOT NULL
);
CREATE INDEX items_tier ON items(tier, position);
```

Reordering rewrites `position` for the affected row in one `batch()`.

## API

| method | path               | body                                  |
|--------|--------------------|---------------------------------------|
| GET    | `/api/items`       | all items, one fetch                  |
| POST   | `/api/items`       | `{title, note, tier, parent_id}`      |
| PATCH  | `/api/items/:id`   | any of `{title, note, tier, parent_id, done_at}` |
| DELETE | `/api/items/:id`   | —                                     |
| POST   | `/api/reorder`     | `{tier, ids: [...]}`                  |

Client holds the full list in memory and filters by tier; the dataset is at most
a few hundred rows, so one fetch and optimistic updates are enough. Drag moves
cards **within a row and across rows**; both go through the validation above.
On a phone the sheet's row selector is the normal way to move a card and dragging
is the secondary path; on desktop dragging is primary.

## Non-goals

Reminders, due dates, recurring items, sharing, multiple users, offline support,
full-text search, themes, exports, audit history.

## Anti-goals

- Losing a five-year goal to an accidental delete or an automatic completion.
- A page that's slow or fiddly on a phone.

## Approaches considered

1. **Vanilla JS + static assets on one Worker** (chosen) — no build step, one
   deploy, ~4 files. Drag-and-drop and optimistic reorder are ordinary DOM work
   at this scale.
2. **React + Vite on Workers** — better if this grows into something with many
   views and shared components; costs a toolchain, a build, and more files for
   the same one-page UI today.
3. **Obsidian/Notion template** — no custom links, no progress colour, no phone
   app. Rejected: the link-and-progress visual is the entire point.

## Builder's calls (correctable)

- Progress colour is a single accent that deepens with ratio; no per-tier hues.
- Drag uses pointer events with a long-press on touch, so the phone can scroll
  rows without grabbing cards.
- Days/horizons are labels only — no dates, no resets on Monday. Cards move
  between rows by hand.
