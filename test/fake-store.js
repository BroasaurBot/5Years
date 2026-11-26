import { rank } from '../src/rules.js';

export function createFakeStore(seed = [], users = []) {
  let rows = seed.map((row) => ({ ...row }));
  const people = users.map((user) => ({ ...user }));
  const find = (id, userId) => rows.find((row) => row.id === id && row.user_id === userId);

  const place = (ids, userId) => {
    ids.forEach((id, position) => {
      const row = find(id, userId);
      if (row) row.position = position;
    });
  };

  return {
    get users() {
      return people;
    },

    async findUser(email) {
      return people.find((user) => user.email === email) ?? null;
    },

    async markIntroSeen(userId) {
      const user = people.find((row) => row.id === userId);
      if (user) user.seen_intro = 1;
    },

    async createUser(user) {
      if (people.some((row) => row.email === user.email)) throw new Error('exists');
      people.push({ ...user });
    },

    async list(userId) {
      return rows
        .filter((row) => row.user_id === userId)
        .map((row) => ({ ...row }))
        .sort((a, b) => rank(a.tier) - rank(b.tier) || a.position - b.position);
    },

    async insert(userId, item) {
      if (rows.some((row) => row.id === item.id)) throw new Error('exists');
      rows.push({ ...item, user_id: userId });
    },

    async update(userId, id, fields) {
      const row = find(id, userId);
      if (!row) throw new Error('not-found');
      Object.assign(row, fields);
    },

    async remove(userId, id) {
      const row = find(id, userId);
      if (!row) throw new Error('not-found');
      for (const child of rows) {
        if (child.parent_id === id && child.user_id === userId) child.parent_id = null;
      }
      rows = rows.filter((entry) => entry.id !== id);
    },

    async move(userId, id, tier, from, to, clearedParent) {
      const row = find(id, userId);
      if (!row) throw new Error('not-found');
      row.tier = tier;
      if (clearedParent) row.parent_id = null;
      place(to, userId);
      place(from, userId);
    },

    async link(userId, id, parentId) {
      const row = find(id, userId);
      if (!row) throw new Error('not-found');
      row.parent_id = parentId;
    },
  };
}
