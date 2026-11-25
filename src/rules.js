export const TIERS = ['today', 'week', 'month', 'year', 'five'];

// Long enough for a real sentence and a paragraph; short enough that sealing
// stays cheap and the board stays readable.
const LIMITS = { title: 300, note: 20_000 };

const tooLong = (fields) =>
  Object.entries(LIMITS).some(([field, max]) => typeof fields[field] === 'string' && fields[field].length > max);

export const rank = (tier) => TIERS.indexOf(tier);

const byPosition = (a, b) =>
  a.position - b.position || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

export function descendants(id, items) {
  const children = new Map();
  for (const item of items) {
    if (item.parent_id === null || item.parent_id === undefined) continue;
    if (!children.has(item.parent_id)) children.set(item.parent_id, []);
    children.get(item.parent_id).push(item);
  }
  const out = [];
  const seen = new Set([id]);
  const queue = [...(children.get(id) ?? [])];
  while (queue.length) {
    const item = queue.shift();
    // A cycle cannot be written through the API, but a hand-edited row should
    // not make every GET spin to the CPU limit.
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    queue.push(...(children.get(item.id) ?? []));
  }
  return out;
}

export function progressOf(id, items) {
  const all = descendants(id, items);
  if (all.length === 0) return null;
  return { done: all.filter((item) => item.done_at !== null).length, total: all.length };
}

function parentError(parentId, tier, items) {
  if (parentId === null || parentId === undefined) return null;
  const parent = items.find((item) => item.id === parentId);
  if (!parent) return 'parent-missing';
  if (parent.done_at !== null) return 'parent-done';
  if (rank(parent.tier) <= rank(tier)) return 'parent-not-higher';
  return null;
}

const endOfRow = (items, tier, excludeId) =>
  Math.max(-1, ...items.filter((item) => item.tier === tier && item.id !== excludeId).map((item) => item.position)) + 1;

export function planCreate(input, items) {
  const tier = input?.tier;
  if (!TIERS.includes(tier)) return { ok: false, reason: 'unknown-tier' };
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title === '') return { ok: false, reason: 'title-empty' };
  if (tooLong({ title, note: input.note })) return { ok: false, reason: 'too-long' };
  const parent_id = input.parent_id ?? null;
  const reason = parentError(parent_id, tier, items);
  if (reason) return { ok: false, reason };

  return {
    ok: true,
    item: {
      id: crypto.randomUUID(),
      title,
      note: typeof input.note === 'string' ? input.note.trim() : '',
      tier,
      position: endOfRow(items, tier),
      parent_id,
      done_at: null,
      created_at: new Date().toISOString(),
    },
  };
}

export function planPatch(id, patch, items) {
  const item = items.find((row) => row.id === id);
  if (!item) return { ok: false, reason: 'not-found' };

  const fields = {};

  if ('title' in patch) {
    const title = typeof patch.title === 'string' ? patch.title.trim() : '';
    if (title === '') return { ok: false, reason: 'title-empty' };
    if (tooLong({ title })) return { ok: false, reason: 'too-long' };
    fields.title = title;
  }
  if ('note' in patch) {
    const note = typeof patch.note === 'string' ? patch.note.trim() : '';
    if (tooLong({ note })) return { ok: false, reason: 'too-long' };
    fields.note = note;
  }

  const tier = 'tier' in patch ? patch.tier : item.tier;
  if (!TIERS.includes(tier)) return { ok: false, reason: 'unknown-tier' };

  if (tier !== item.tier) {
    const blockedBy = descendants(id, items).filter((row) => rank(row.tier) >= rank(tier)).length;
    if (blockedBy > 0) return { ok: false, reason: 'blocked-by-steps', blockedBy };

    fields.tier = tier;
    // Land at the end of the new row: the old position means nothing there, and
    // a duplicate would leave the row sorted two different ways.
    fields.position = endOfRow(items, tier, id);
    const parent = items.find((row) => row.id === item.parent_id);
    if (item.parent_id !== null && (!parent || rank(parent.tier) <= rank(tier))) {
      fields.parent_id = null;
    }
  }

  if ('parent_id' in patch) {
    const parent_id = patch.parent_id ?? null;
    const reason = parentError(parent_id, tier, items);
    if (reason) return { ok: false, reason };
    fields.parent_id = parent_id;
  }

  if ('done_at' in patch) {
    const done_at = patch.done_at ?? null;
    if (done_at !== null && (typeof done_at !== 'string' || Number.isNaN(Date.parse(done_at)))) {
      return { ok: false, reason: 'bad-date' };
    }
    if (done_at !== null) {
      fields.done_at = done_at;
    } else if (item.done_at !== null) {
      fields.done_at = null;
      fields.position = endOfRow(items, tier, id);
    }
  }

  return { ok: true, fields };
}

// Linking takes no direction from the caller: the strictly longer timeframe
// becomes the parent, so the same pick works whichever card you started from.
// Picking a card that already has a parent re-parents it.
export function planLink(aId, bId, items) {
  const a = items.find((row) => row.id === aId);
  const b = items.find((row) => row.id === bId);
  if (!a || !b) return { ok: false, reason: 'not-found' };
  if (a.id === b.id) return { ok: false, reason: 'same-card' };
  if (rank(a.tier) === rank(b.tier)) return { ok: false, reason: 'same-tier' };

  const parent = rank(a.tier) > rank(b.tier) ? a : b;
  const child = parent === a ? b : a;
  if (parent.done_at) return { ok: false, reason: 'parent-done' };

  return { ok: true, childId: child.id, parentId: parent.id };
}

export function planMove(id, tier, index, items) {
  const item = items.find((row) => row.id === id);
  if (!item) return { ok: false, reason: 'not-found' };
  if (!TIERS.includes(tier)) return { ok: false, reason: 'unknown-tier' };

  if (tier !== item.tier) {
    const blockedBy = descendants(id, items).filter((row) => rank(row.tier) >= rank(tier)).length;
    if (blockedBy > 0) return { ok: false, reason: 'blocked-by-steps', blockedBy };
  }

  const row = items
    .filter((row) => row.tier === tier && row.id !== id)
    .sort(byPosition)
    .map((row) => row.id);
  const at = Math.max(0, Math.min(Number.isInteger(index) ? index : row.length, row.length));
  row.splice(at, 0, id);

  const from =
    tier === item.tier
      ? row
      : items
          .filter((row) => row.tier === item.tier && row.id !== id)
          .sort(byPosition)
          .map((row) => row.id);

  const parent = item.parent_id ? items.find((entry) => entry.id === item.parent_id) : null;
  const clearedParent = Boolean(parent && rank(parent.tier) <= rank(tier));

  return { ok: true, tier, from, to: row, clearedParent };
}
