import { planCreate, planPatch, planLink, planMove, progressOf, isReady } from './rules.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const toClient = (item, items) => ({
  ...item,
  progress: progressOf(item.id, items),
  ready: isReady(item.id, items),
});

const shaped = (items) => ({ items: items.map((item) => toClient(item, items)) });

const failure = (result) =>
  result.reason === 'not-found'
    ? json({ error: 'not-found' }, 404)
    : json(result.blockedBy ? { error: result.reason, blockedBy: result.blockedBy } : { error: result.reason }, 422);

async function readJson(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw new Error('bad-json');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('bad-json');
  return body;
}

export function createApp(store) {
  return {
    async handle(request) {
      const url = new URL(request.url);
      const prefix = '/api/items/';
      if (!url.pathname.startsWith('/api/')) return null;

      const id = url.pathname.startsWith(prefix) ? decodeURIComponent(url.pathname.slice(prefix.length)) : null;

      try {
        if (url.pathname === '/api/items') {
          if (request.method === 'GET') return json(shaped(await store.list()));
          if (request.method === 'POST') {
            const result = planCreate(await readJson(request), await store.list());
            if (!result.ok) return failure(result);
            await store.insert(result.item);
            return json(shaped(await store.list()), 201);
          }
        }

        if (id !== null && request.method === 'PATCH') {
          const result = planPatch(id, await readJson(request), await store.list());
          if (!result.ok) return failure(result);
          await store.update(id, result.fields);
          return json(shaped(await store.list()));
        }

        if (id !== null && request.method === 'DELETE') {
          const items = await store.list();
          if (!items.some((item) => item.id === id)) return json({ error: 'not-found' }, 404);
          await store.remove(id);
          return json(shaped(await store.list()));
        }

        if (url.pathname === '/api/link' && request.method === 'POST') {
          const body = await readJson(request);
          const result = planLink(body.a, body.b, await store.list());
          if (!result.ok) return failure(result);
          await store.link(result.childId, result.parentId);
          return json(shaped(await store.list()));
        }

        if (url.pathname === '/api/move' && request.method === 'POST') {
          const body = await readJson(request);
          const result = planMove(body.id, body.tier, body.index, await store.list());
          if (!result.ok) return failure(result);
          await store.move(body.id, result.tier, result.from, result.to, result.clearedParent);
          return json(shaped(await store.list()));
        }

        return json({ error: 'not-found' }, 404);
      } catch (error) {
        if (error?.message === 'not-found') return json({ error: 'not-found' }, 404);
        if (error?.message === 'bad-json') return json({ error: 'bad-json' }, 400);
        throw error;
      }
    },
  };
}
