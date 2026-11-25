export function createStore(db) {
  return {
    async list() {
      // Ladder order, so the response means the same order the board shows.
      const { results } = await db
        .prepare(
          `SELECT * FROM items ORDER BY
             CASE tier WHEN 'today' THEN 0 WHEN 'week' THEN 1 WHEN 'month' THEN 2 WHEN 'year' THEN 3 ELSE 4 END,
             position`,
        )
        .all();
      return results;
    },

    async insert(item) {
      await db
        .prepare(
          `INSERT INTO items (id, title, note, tier, position, parent_id, done_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(item.id, item.title, item.note, item.tier, item.position, item.parent_id, item.done_at, item.created_at)
        .run();
    },

    async update(id, fields) {
      const keys = Object.keys(fields);
      if (keys.length === 0) return;
      const assignments = keys.map((key) => `${key} = ?`).join(', ');
      await db
        .prepare(`UPDATE items SET ${assignments} WHERE id = ?`)
        .bind(...keys.map((key) => fields[key]), id)
        .run();
    },

    async link(id, parentId) {
      await db.prepare('UPDATE items SET parent_id = ? WHERE id = ?').bind(parentId, id).run();
    },

    async remove(id) {
      await db.batch([
        db.prepare('UPDATE items SET parent_id = NULL WHERE parent_id = ?').bind(id),
        db.prepare('DELETE FROM items WHERE id = ?').bind(id),
      ]);
    },

    async move(id, tier, from, to, clearedParent) {
      const batch = [
        clearedParent
          ? db.prepare('UPDATE items SET tier = ?, parent_id = NULL WHERE id = ?').bind(tier, id)
          : db.prepare('UPDATE items SET tier = ? WHERE id = ?').bind(tier, id),
      ];
      const placed = new Set();
      for (const [position, cardId] of to.entries()) {
        batch.push(db.prepare('UPDATE items SET position = ? WHERE id = ?').bind(position, cardId));
        placed.add(cardId);
      }
      for (const [position, cardId] of from.entries()) {
        if (placed.has(cardId)) continue;
        batch.push(db.prepare('UPDATE items SET position = ? WHERE id = ?').bind(position, cardId));
      }
      await db.batch(batch);
    },
  };
}
