import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createSealer } from '../src/seal.js';
import { createFakeStore } from './fake-store.js';

const sealer = createSealer(btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));

const alice = { id: 'u1', email: 'a@example.com', name: 'A', created_at: '2026-01-01T00:00:00.000Z' };
const bob = { id: 'u2', email: 'b@example.com', name: 'B', created_at: '2026-01-01T00:00:00.000Z' };

const card = (id, tier, extra = {}) => ({
  id, user_id: 'u1', title: id, note: '', tier, position: 0,
  parent_id: null, done_at: null, created_at: '2026-01-01T00:00:00.000Z', ...extra,
});

// Seeds are sealed the way the API would store them, so a test can assert on
// what the response says rather than on the stored token.
const fake = async (rows = []) => {
  const sealed = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      title: await sealer.seal(row.title, `${row.user_id}:${row.id}:title`),
      note: row.note ? await sealer.seal(row.note, `${row.user_id}:${row.id}:note`) : '',
    })),
  );
  return createFakeStore(sealed, [alice, bob]);
};
const who = (user) => ({ identify: async () => ({ email: user.email, name: user.name }) });
const call = (store, path, init = {}, user = alice) =>
  createApp(store, { sealer, identity: who(user) }).handle(new Request(`http://x${path}`, init));

const send = (method, body) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('GET /api/items returns each card\'s progress', async () => {
  const store = await fake([
    card('g', 'five'),
    card('m', 'month', { parent_id: 'g', done_at: '2026-01-02T00:00:00.000Z' }),
  ]);
  const body = await (await call(store, '/api/items')).json();
  const five = body.items.find((item) => item.id === 'g');
  assert.deepEqual(five.progress, { done: 1, total: 1 });
});

test('POST /api/items returns 201 and the whole list', async () => {
  const store = await fake();
  const response = await call(store, '/api/items', send('POST', { title: 'Apply', tier: 'today' }));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.items.length, 1);
  assert.match(body.items[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(body.item.id, body.items[0].id);
  assert.deepEqual(body.item.progress, null);
});

test('POST /api/items with broken JSON returns 400 bad-json', async () => {
  const store = await fake();
  const response = await call(store, '/api/items', send('POST', '{"title":'));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'bad-json' });
});

test('a body that is not sent as JSON is refused', async () => {
  const store = await fake();
  const response = await call(store, '/api/items', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({ title: 'x', tier: 'today' }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'bad-json' });
  assert.equal((await store.list()).length, 0);
});

test('API responses are not cacheable', async () => {
  const store = await fake();
  const response = await call(store, '/api/items');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('a malformed percent-escape is a 404, not a crash', async () => {
  const store = await fake();
  const response = await call(store, '/api/items/%E0%A4%A');
  assert.equal(response.status, 404);
});

test('POST /api/items with a same-row parent returns 422 parent-not-higher', async () => {
  const store = await fake([card('m', 'month')]);
  const response = await call(store, '/api/items', send('POST', { title: 'x', tier: 'month', parent_id: 'm' }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'parent-not-higher' });
});

test('PATCH an unknown id returns 404 not-found', async () => {
  const store = await fake();
  const response = await call(store, '/api/items/nope', send('PATCH', { title: 'x' }));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'not-found' });
});

test('PATCH that would break the ladder returns 422 blocked-by-steps with blockedBy', async () => {
  const store = await fake([
    card('y', 'year'),
    card('m1', 'month', { parent_id: 'y' }),
    card('m2', 'month', { parent_id: 'y' }),
  ]);
  const response = await call(store, '/api/items/y', send('PATCH', { tier: 'week' }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'blocked-by-steps', blockedBy: 2 });
});

test('marking a done card done again is a no-op', async () => {
  const store = await fake([card('a', 'today')]);
  const done = '2026-01-02T00:00:00.000Z';
  const first = await call(store, '/api/items/a', send('PATCH', { done_at: done }));
  const second = await call(store, '/api/items/a', send('PATCH', { done_at: done }));
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const body = await second.json();
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].done_at, done);
});

test('DELETE keeps the children and unlinks them', async () => {
  const store = await fake([card('y', 'year'), card('m', 'month', { parent_id: 'y' })]);
  const response = await call(store, '/api/items/y', { method: 'DELETE' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items.map((item) => item.id), ['m']);
  assert.equal(body.items[0].parent_id, null);
});

test('POST /api/move beyond the row clamps to the end', async () => {
  const store = await fake([card('a', 'today'), card('b', 'today', { position: 1 })]);
  const response = await call(store, '/api/move', send('POST', { id: 'a', tier: 'today', index: 99 }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items.map((item) => item.id), ['b', 'a']);
});

test('POST /api/move into an unknown tier returns 422 unknown-tier', async () => {
  const store = await fake([card('a', 'today')]);
  const response = await call(store, '/api/move', send('POST', { id: 'a', tier: 'decade', index: 0 }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'unknown-tier' });
});

test('a write recomputes the parents progress', async () => {
  const store = await fake([card('y', 'year'), card('m', 'month', { parent_id: 'y' })]);
  const response = await call(store, '/api/items/m', send('PATCH', { done_at: '2026-01-02T00:00:00.000Z' }));
  const body = await response.json();
  const year = body.items.find((item) => item.id === 'y');
  assert.equal(year.progress.done, 1);

});

test('a non-api path returns null', async () => {
  assert.equal(await call(await fake(), '/'), null);
});

test('POST /api/move above the parent unlinks the card', async () => {
  const store = await fake([card('h', 'five'), card('w', 'week', { parent_id: 'h' })]);
  const response = await call(store, '/api/move', send('POST', { id: 'w', tier: 'five', index: 1 }));
  const body = await response.json();
  assert.equal(body.items.find((item) => item.id === 'w').parent_id, null);
});

test('POST /api/link makes the tighter card the child', async () => {
  const store = await fake([card('t', 'today'), card('f', 'five')]);
  const res = await call(store, '/api/link', send('POST', { a: 'f', b: 't' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.items.find((item) => item.id === 't').parent_id, 'f');
  assert.deepEqual(body.items.find((item) => item.id === 'f').progress, { done: 0, total: 1 });
});

test('linking places the child in its parent column', async () => {
  const store = await fake([
    card('f0', 'five', { position: 0 }),
    card('f1', 'five', { position: 1 }),
    card('f2', 'five', { position: 2 }),
    card('a', 'today', { position: 0 }),
    card('b', 'today', { position: 1 }),
    card('c', 'today', { position: 2 }),
  ]);
  const body = await (await call(store, '/api/link', send('POST', { a: 'c', b: 'f1' }))).json();
  assert.deepEqual(
    body.items.filter((item) => item.tier === 'today').map((item) => item.id),
    ['a', 'c', 'b'],
  );
  assert.equal(body.items.find((item) => item.id === 'c').parent_id, 'f1');
});

test('a parent past the end of the child row puts the child last', async () => {
  const store = await fake([
    card('f0', 'five', { position: 0 }),
    card('f1', 'five', { position: 1 }),
    card('f2', 'five', { position: 2 }),
    card('a', 'today', { position: 0 }),
    card('b', 'today', { position: 1 }),
  ]);
  const body = await (await call(store, '/api/link', send('POST', { a: 'a', b: 'f2' }))).json();
  assert.deepEqual(
    body.items.filter((item) => item.tier === 'today').map((item) => item.id),
    ['b', 'a'],
  );
});

test('POST /api/link replaces the link a card already had', async () => {
  const store = await fake([card('t', 'today', { parent_id: 'm' }), card('m', 'month'), card('y', 'year')]);
  await call(store, '/api/link', send('POST', { a: 'y', b: 't' }));
  assert.equal((await store.list('u1')).find((item) => item.id === 't').parent_id, 'y');
});

test('POST /api/link refuses two cards in the same timeframe', async () => {
  const store = await fake([card('a', 'today'), card('b', 'today')]);
  const res = await call(store, '/api/link', send('POST', { a: 'a', b: 'b' }));
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, 'same-tier');
});

test('GET /api/me names the signed-in user and creates them once', async () => {
  const store = await fake();
  const first = await (await call(store, '/api/me')).json();
  assert.deepEqual(first, { email: 'a@example.com', name: 'A', seen_intro: false });
  await call(store, '/api/me');
  assert.equal(store.users.filter((user) => user.email === 'a@example.com').length, 1);
});

test('a request without an identity is refused', async () => {
  const store = await fake([card('a', 'today')]);
  const app = createApp(store, { sealer, identity: { identify: async () => null } });
  const response = await app.handle(new Request('http://x/api/items'));
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'unauthenticated' });
});

test('without a data key the API fails closed', async () => {
  const store = await fake([card('a', 'today')]);
  const app = createApp(store, { sealer: null, identity: who(alice) });
  const response = await app.handle(new Request('http://x/api/items'));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'no-key' });
});

test('a write from another origin is refused', async () => {
  const store = await fake([card('a', 'today')]);
  const response = await call(store, '/api/items/a', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ title: 'pwned' }),
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'bad-origin' });
  const [stored] = await store.list('u1');
  assert.equal(await sealer.open(stored.title, `u1:${stored.id}:title`), 'a');
});

test('card text is stored as ciphertext and returned as words', async () => {
  const store = await fake();
  const response = await call(store, '/api/items', send('POST', { title: 'Draft the email', tier: 'today' }));
  const body = await response.json();
  assert.equal(body.items[0].title, 'Draft the email');
  const stored = (await store.list('u1'))[0];
  assert.match(stored.title, /^v1\.[\w-]+\.[\w-]+$/);
  assert.equal(stored.title.includes('Draft'), false);
});

test('one board is invisible to another user', async () => {
  const store = await fake([
    card('a', 'month'),
    card('b', 'today', { parent_id: 'a' }),
    { ...card('x', 'month'), user_id: 'u2' },
  ]);
  const list = await (await call(store, '/api/items', {}, bob)).json();
  assert.deepEqual(list.items.map((item) => item.id), ['x']);

  const reads = await Promise.all([
    call(store, '/api/items/a', send('PATCH', { title: 'mine now' }), bob),
    call(store, '/api/items/a', { method: 'DELETE' }, bob),
    call(store, '/api/move', send('POST', { id: 'a', tier: 'five', index: 0 }), bob),
    call(store, '/api/link', send('POST', { a: 'x', b: 'b' }), bob),
  ]);
  assert.deepEqual(reads.map((response) => response.status), [404, 404, 404, 404]);
  const rows = await store.list('u1');
  assert.equal(await sealer.open(rows.find((row) => row.id === 'a').title, 'u1:a:title'), 'a');
  assert.equal(rows.find((row) => row.id === 'b').parent_id, 'a');
});

test('a parent cannot be taken from another board', async () => {
  const store = await fake([{ ...card('x', 'year'), user_id: 'u2' }]);
  const response = await call(store, '/api/items', send('POST', { title: 'mine', tier: 'today', parent_id: 'x' }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'parent-missing' });
});

test('a row that will not decrypt does not turn a committed write into a 500', async () => {
  const store = createFakeStore(
    [{ ...card('broken', 'today'), title: 'v1.AAAA.BBBB', note: '' }],
    [alice],
  );
  const response = await call(store, '/api/items', send('POST', { title: 'Still saves', tier: 'today' }));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal((await store.list('u1')).length, 2);
  assert.equal(body.item.title, 'Still saves');
  const broken = body.items.find((item) => item.id === 'broken');
  assert.equal(broken.unreadable, true);
  assert.equal(broken.title, 'This card could not be opened');
  assert.equal('user_id' in broken, false);
});

test('a note past the limit is refused instead of crashing the sealer', async () => {
  const store = await fake();
  const response = await call(store, '/api/items', send('POST', { title: 'x', tier: 'today', note: 'a'.repeat(200001) }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'too-long' });
  assert.equal((await store.list('u1')).length, 0);
});

test('a create from another origin is refused', async () => {
  const store = await fake();
  const response = await call(store, '/api/items', {
    ...send('POST', { title: 'x', tier: 'today' }),
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
  });
  assert.equal(response.status, 403);
  assert.equal((await store.list('u1')).length, 0);
});

test('/api/me answers each person with their own name', async () => {
  const store = await fake();
  assert.deepEqual(await (await call(store, '/api/me')).json(), { email: 'a@example.com', name: 'A', seen_intro: false });
  assert.deepEqual(await (await call(store, '/api/me', {}, bob)).json(), { email: 'b@example.com', name: 'B', seen_intro: false });
});

test('the welcome is marked seen for that person only', async () => {
  const store = await fake();
  await call(store, '/api/me');
  const seen = await call(store, '/api/me/seen', send('POST', {}));
  assert.equal(seen.status, 200);
  assert.deepEqual(await seen.json(), { seen_intro: true });
  assert.equal((await (await call(store, '/api/me')).json()).seen_intro, true);
  assert.equal((await (await call(store, '/api/me', {}, bob)).json()).seen_intro, false);
  assert.equal((await call(store, '/api/me/seen', { method: 'GET' })).status, 404);
});

test('an email in another case is the same person', async () => {
  const store = await fake();
  const shouty = { identify: async () => ({ email: 'A@Example.com', name: 'A' }) };
  await createApp(store, { sealer, identity: shouty }).handle(new Request('http://x/api/me'));
  assert.equal(store.users.length, 2);
});
