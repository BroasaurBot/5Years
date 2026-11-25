import { planCreate, planPatch, planLink, planMove, progressOf } from './rules.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const shaped = async (items, user, sealer) => ({
  items: await Promise.all(items.map((item) => toClient(item, items, user, sealer))),
});

const toClient = async (item, items, user, sealer) => ({
  ...item,
  title: await sealer.open(item.title, `${user.id}:title`),
  note: item.note === '' ? '' : await sealer.open(item.note, `${user.id}:note`),
  progress: progressOf(item.id, items),
});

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
    return new URL(origin).host !== url.host;
  } catch {
    return true;
  }
}

export function createApp(store, { sealer, identity } = {}) {
  const sealTitle = (title, user) => sealer.seal(title, `${user.id}:title`);
  const sealNote = (note, user) => (note === '' ? '' : sealer.seal(note, `${user.id}:note`));

  async function signedInUser(who) {
    const found = await store.findUser(who.email);
    if (found) return found;
    const user = {
      id: crypto.randomUUID(),
      email: who.email,
      name: who.name,
      created_at: new Date().toISOString(),
    };
    try {
      await store.createUser(user);
      return user;
    } catch {
      // Two first requests can race on the unique email; the row now exists.
      return (await store.findUser(who.email)) ?? user;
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
          return json({ email: user.email, name: user.name });
        }

        if (url.pathname === '/api/items') {
          if (request.method === 'GET') return json(await shaped(await store.list(user.id), user, sealer));
          if (request.method === 'POST') {
            const result = planCreate(await readJson(request), await store.list(user.id));
            if (!result.ok) return failure(result);
            await store.insert(user.id, {
              ...result.item,
              title: await sealTitle(result.item.title, user),
              note: await sealNote(result.item.note, user),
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
          if ('title' in fields) fields.title = await sealTitle(fields.title, user);
          if ('note' in fields) fields.note = await sealNote(fields.note, user);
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
          const result = planLink(body.a, body.b, await store.list(user.id));
          if (!result.ok) return failure(result);
          await store.link(user.id, result.childId, result.parentId);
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
        if (error?.message === 'sealed') return json({ error: 'sealed' }, 500);
        throw error;
      }
    },
  };
}
