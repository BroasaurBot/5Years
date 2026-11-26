import { planCreate, planPatch, planLink, planMove, progressOf } from './rules.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });

const shaped = async (items, user, sealer) => ({
  items: await Promise.all(items.map((item) => toClient(item, items, user, sealer))),
});

const UNREADABLE = 'This card could not be opened';

// A row that will not decrypt must not take the whole response with it: a write
// has already been committed by the time this runs, and a 500 would make the
// client report failure for work that happened.
const toClient = async (item, items, user, sealer) => {
  const { user_id: owner, ...row } = item;
  const aad = (field) => `${user.id}:${item.id}:${field}`;
  const title = await sealer.open(item.title, aad('title')).catch(() => null);
  const note = item.note === '' ? '' : await sealer.open(item.note, aad('note')).catch(() => null);
  return {
    ...row,
    title: title ?? UNREADABLE,
    note: note ?? '',
    unreadable: title === null || note === null,
    progress: progressOf(item.id, items),
  };
};

const failure = (result) =>
  result.reason === 'not-found'
    ? json({ error: 'not-found' }, 404)
    : json(result.blockedBy ? { error: result.reason, blockedBy: result.blockedBy } : { error: result.reason }, 422);

async function readJson(request) {
  // A cross-site form can post text/plain without a preflight; only a body that
  // claims to be JSON is a body this API will act on.
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    throw new Error('bad-json');
  }
  let body;
  try {
    body = await request.json();
  } catch {
    throw new Error('bad-json');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('bad-json');
  return body;
}

const UNSAFE = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

function crossOrigin(request, url) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host !== url.host || parsed.protocol !== url.protocol;
  } catch {
    return true;
  }
}

export function createApp(store, { sealer, identity } = {}) {
  // The row id in the additional data stops a ciphertext being moved to another
  // card on the same board.
  const sealTitle = (title, user, id) => sealer.seal(title, `${user.id}:${id}:title`);
  const sealNote = (note, user, id) => (note === '' ? '' : sealer.seal(note, `${user.id}:${id}:note`));

  async function signedInUser(who) {
    // Emails differ only by case on most providers, so one person must not end
    // up with two boards.
    const email = who.email.trim().toLowerCase();
    const found = await store.findUser(email);
    if (found) return found;
    const user = {
      id: crypto.randomUUID(),
      email,
      name: who.name,
      created_at: new Date().toISOString(),
    };
    try {
      await store.createUser(user);
      return user;
    } catch (error) {
      // Two first requests can race on the unique email; the row now exists.
      if (!/UNIQUE/i.test(String(error?.message))) throw error;
      const raced = await store.findUser(email);
      if (raced) return raced;
      // The row was not written and is not there: do not invent a board for it.
      throw new Error('no-user');
    }
  }

  return {
    async handle(request) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/api/')) return null;

      try {
        const who = await identity.identify(request);
        if (!who) return json({ error: 'unauthenticated' }, 401);
        if (!sealer) return json({ error: 'no-key' }, 500);
        if (UNSAFE.has(request.method) && crossOrigin(request, url)) {
          return json({ error: 'bad-origin' }, 403);
        }

        const user = await signedInUser(who);
        const prefix = '/api/items/';
        const id = url.pathname.startsWith(prefix)
          ? decodeURIComponent(url.pathname.slice(prefix.length))
          : null;

        if (url.pathname === '/api/me' && request.method === 'GET') {
          return json({ email: user.email, name: user.name, seen_intro: Boolean(user.seen_intro) });
        }

        if (url.pathname === '/api/me/seen' && request.method === 'POST') {
          await store.markIntroSeen(user.id);
          return json({ seen_intro: true });
        }

        if (url.pathname === '/api/items') {
          if (request.method === 'GET') return json(await shaped(await store.list(user.id), user, sealer));
          if (request.method === 'POST') {
            const result = planCreate(await readJson(request), await store.list(user.id));
            if (!result.ok) return failure(result);
            await store.insert(user.id, {
              ...result.item,
              title: await sealTitle(result.item.title, user, result.item.id),
              note: await sealNote(result.item.note, user, result.item.id),
            });
            const items = await store.list(user.id);
            // result.item is already plaintext: it is the shape the client gets,
            // not the sealed row that was just inserted.
            return json(
              { ...(await shaped(items, user, sealer)), item: { ...result.item, progress: progressOf(result.item.id, items) } },
              201,
            );
          }
        }

        if (id !== null && request.method === 'PATCH') {
          const result = planPatch(id, await readJson(request), await store.list(user.id));
          if (!result.ok) return failure(result);
          const fields = { ...result.fields };
          if ('title' in fields) fields.title = await sealTitle(fields.title, user, id);
          if ('note' in fields) fields.note = await sealNote(fields.note, user, id);
          await store.update(user.id, id, fields);
          return json(await shaped(await store.list(user.id), user, sealer));
        }

        if (id !== null && request.method === 'DELETE') {
          const items = await store.list(user.id);
          if (!items.some((item) => item.id === id)) return json({ error: 'not-found' }, 404);
          await store.remove(user.id, id);
          return json(await shaped(await store.list(user.id), user, sealer));
        }

        if (url.pathname === '/api/link' && request.method === 'POST') {
          const body = await readJson(request);
          const items = await store.list(user.id);
          const result = planLink(body.a, body.b, items);
          if (!result.ok) return failure(result);
          await store.link(user.id, result.childId, result.parentId);
          // Slide the child under the parent's column so a fresh link starts
          // lined up; the owner can drag it anywhere afterwards.
          const parent = items.find((row) => row.id === result.parentId);
          const child = items.find((row) => row.id === result.childId);
          const column = items
            .filter((row) => row.tier === parent.tier)
            .sort((a, b) => a.position - b.position)
            .findIndex((row) => row.id === parent.id);
          const placed = planMove(child.id, child.tier, Math.max(0, column), items);
          if (placed.ok) {
            await store.move(user.id, child.id, placed.tier, placed.from, placed.to, placed.clearedParent);
          }
          return json(await shaped(await store.list(user.id), user, sealer));
        }

        if (url.pathname === '/api/move' && request.method === 'POST') {
          const body = await readJson(request);
          const result = planMove(body.id, body.tier, body.index, await store.list(user.id));
          if (!result.ok) return failure(result);
          await store.move(user.id, body.id, result.tier, result.from, result.to, result.clearedParent);
          return json(await shaped(await store.list(user.id), user, sealer));
        }

        return json({ error: 'not-found' }, 404);
      } catch (error) {
        if (error instanceof URIError) return json({ error: 'not-found' }, 404);
        if (error?.message === 'not-found') return json({ error: 'not-found' }, 404);
        if (error?.message === 'bad-json') return json({ error: 'bad-json' }, 400);
        if (error?.message === 'no-user') return json({ error: 'unavailable' }, 503);
        throw error;
      }
    },
  };
}
