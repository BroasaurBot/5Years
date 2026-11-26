const WRITABLE = new Set(['title', 'note', 'tier', 'position', 'parent_id', 'done_at']);

export function createStore(db) {
  return {
    async findUser(email) {
      return (await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first()) ?? null;
    },

    async markIntroSeen(userId) {
      await db.prepare('UPDATE users SET seen_intro = 1 WHERE id = ?').bind(userId).run();
    },

    async createUser(user) {
      await db
        .prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)')
        .bind(user.id, user.email, user.name, user.created_at)
        .run();
    },

    async list(userId) {
      // Ladder order, so the response means the same order the board shows.
      const { results } = await db
        .prepare(
          `SELECT * FROM items WHERE user_id = ? ORDER BY
             CASE tier WHEN 'today' THEN 0 WHEN 'week' THEN 1 WHEN 'month' THEN 2 WHEN 'year' THEN 3 ELSE 4 END,
             position`,
        )
        .bind(userId)
        .all();
      return results;
    },

    async insert(userId, item) {
      await db
        .prepare(
          `INSERT INTO items (id, user_id, title, note, tier, position, parent_id, done_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          item.id, userId, item.title, item.note, item.tier,
          item.position, item.parent_id, item.done_at, item.created_at,
        )
        .run();
    },

    async update(userId, id, fields) {
      // Only these columns may ever be written by a request. `user_id` and `id`
      // are not among them, so no future caller can move a row between boards.
      const keys = Object.keys(fields).filter((key) => WRITABLE.has(key));
      if (keys.length === 0) return;
      const assignments = keys.map((key) => `${key} = ?`).join(', ');
      await db
        .prepare(`UPDATE items SET ${assignments} WHERE id = ? AND user_id = ?`)
        .bind(...keys.map((key) => fields[key]), id, userId)
        .run();
    },

    async remove(userId, id) {
      await db.batch([
        db.prepare('UPDATE items SET parent_id = NULL WHERE parent_id = ? AND user_id = ?').bind(id, userId),
        db.prepare('DELETE FROM items WHERE id = ? AND user_id = ?').bind(id, userId),
      ]);
    },

    // `from` and `to` are complete orderings for the affected rows, so the
    // renumbering is idempotent even if the batch is retried.
    async move(userId, id, tier, from, to, clearedParent) {
      const statements = [
        clearedParent
          ? db.prepare('UPDATE items SET tier = ?, parent_id = NULL WHERE id = ? AND user_id = ?').bind(tier, id, userId)
          : db.prepare('UPDATE items SET tier = ? WHERE id = ? AND user_id = ?').bind(tier, id, userId),
      ];
      to.forEach((rowId, position) => {
        statements.push(
          db.prepare('UPDATE items SET position = ? WHERE id = ? AND user_id = ?').bind(position, rowId, userId),
        );
      });
      from.forEach((rowId, position) => {
        if (to.includes(rowId)) return;
        statements.push(
          db.prepare('UPDATE items SET position = ? WHERE id = ? AND user_id = ?').bind(position, rowId, userId),
        );
      });
      await db.batch(statements);
    },

    async link(userId, id, parentId) {
      await db
        .prepare('UPDATE items SET parent_id = ? WHERE id = ? AND user_id = ?')
        .bind(parentId, id, userId)
        .run();
    },
  };
}
