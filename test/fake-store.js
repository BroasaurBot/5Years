import { rank } from '../src/rules.js';

export function createFakeStore(seed = []) {
  let rows = seed.map((row) => ({ ...row }));
  const find = (id) => rows.find((row) => row.id === id);

  const place = (ids) => {
    ids.forEach((id, position) => {
      const row = find(id);
      if (row) row.position = position;
    });
  };

  return {
    async list() {
      return rows
        .map((row) => ({ ...row }))
        .sort((a, b) => rank(a.tier) - rank(b.tier) || a.position - b.position);
    },

    async insert(item) {
      if (find(item.id)) throw new Error('exists');
      rows.push({ ...item });
    },

    async update(id, fields) {
      const row = find(id);
      if (!row) throw new Error('not-found');
      Object.assign(row, fields);
    },

    async link(id, parentId) {
      const row = find(id);
      if (!row) throw new Error('not-found');
      row.parent_id = parentId;
    },

    async remove(id) {
      if (!find(id)) throw new Error('not-found');
      rows = rows.filter((row) => row.id !== id).map((row) => (row.parent_id === id ? { ...row, parent_id: null } : row));
    },

    async move(id, tier, from, to, clearedParent) {
      const row = find(id);
      if (!row) throw new Error('not-found');
      row.tier = tier;
      if (clearedParent) row.parent_id = null;
      place(to);
      place(from);
    },
  };
}
