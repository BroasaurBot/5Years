import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createFakeStore } from './fake-store.js';

const card = (id, tier, extra = {}) => ({
  id, title: id, note: '', tier, position: 0,
  parent_id: null, done_at: null, created_at: '2026-01-01T00:00:00.000Z', ...extra,
});

const call = (store, path, init = {}) =>
  createApp(store).handle(new Request(`http://x${path}`, init));

const send = (method, body) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('GET /api/items returns each card\'s progress', async () => {
  const store = createFakeStore([
    card('g', 'five'),
    card('m', 'month', { parent_id: 'g', done_at: '2026-01-02T00:00:00.000Z' }),
  ]);
  const body = await (await call(store, '/api/items')).json();
  const five = body.items.find((item) => item.id === 'g');
  assert.deepEqual(five.progress, { done: 1, total: 1 });
});

test('POST /api/items returns 201 and the whole list', async () => {
  const store = createFakeStore();
  const response = await call(store, '/api/items', send('POST', { title: 'Apply', tier: 'today' }));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.items.length, 1);
  assert.match(body.items[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(body.item.id, body.items[0].id);
  assert.deepEqual(body.item.progress, null);
});

test('POST /api/items with broken JSON returns 400 bad-json', async () => {
  const store = createFakeStore();
  const response = await call(store, '/api/items', send('POST', '{"title":'));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'bad-json' });
});

test('a body that is not sent as JSON is refused', async () => {
  const store = createFakeStore();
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
  const store = createFakeStore();
  const response = await call(store, '/api/items');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('a malformed percent-escape is a 404, not a crash', async () => {
  const store = createFakeStore();
  const response = await call(store, '/api/items/%E0%A4%A');
  assert.equal(response.status, 404);
});

test('POST /api/items with a same-row parent returns 422 parent-not-higher', async () => {
  const store = createFakeStore([card('m', 'month')]);
  const response = await call(store, '/api/items', send('POST', { title: 'x', tier: 'month', parent_id: 'm' }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'parent-not-higher' });
});

test('PATCH an unknown id returns 404 not-found', async () => {
  const store = createFakeStore();
  const response = await call(store, '/api/items/nope', send('PATCH', { title: 'x' }));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'not-found' });
});

test('PATCH that would break the ladder returns 422 blocked-by-steps with blockedBy', async () => {
  const store = createFakeStore([
    card('y', 'year'),
    card('m1', 'month', { parent_id: 'y' }),
    card('m2', 'month', { parent_id: 'y' }),
  ]);
  const response = await call(store, '/api/items/y', send('PATCH', { tier: 'week' }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'blocked-by-steps', blockedBy: 2 });
});

test('marking a done card done again is a no-op', async () => {
  const store = createFakeStore([card('a', 'today')]);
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
  const store = createFakeStore([card('y', 'year'), card('m', 'month', { parent_id: 'y' })]);
  const response = await call(store, '/api/items/y', { method: 'DELETE' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items.map((item) => item.id), ['m']);
  assert.equal(body.items[0].parent_id, null);
});

test('POST /api/move beyond the row clamps to the end', async () => {
  const store = createFakeStore([card('a', 'today'), card('b', 'today', { position: 1 })]);
  const response = await call(store, '/api/move', send('POST', { id: 'a', tier: 'today', index: 99 }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items.map((item) => item.id), ['b', 'a']);
});

test('POST /api/move into an unknown tier returns 422 unknown-tier', async () => {
  const store = createFakeStore([card('a', 'today')]);
  const response = await call(store, '/api/move', send('POST', { id: 'a', tier: 'decade', index: 0 }));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'unknown-tier' });
});

test('a write recomputes the parents progress', async () => {
  const store = createFakeStore([card('y', 'year'), card('m', 'month', { parent_id: 'y' })]);
  const response = await call(store, '/api/items/m', send('PATCH', { done_at: '2026-01-02T00:00:00.000Z' }));
  const body = await response.json();
  const year = body.items.find((item) => item.id === 'y');
  assert.equal(year.progress.done, 1);

});

test('a non-api path returns null', async () => {
  assert.equal(await call(createFakeStore(), '/'), null);
});

test('POST /api/move above the parent unlinks the card', async () => {
  const store = createFakeStore([card('h', 'five'), card('w', 'week', { parent_id: 'h' })]);
  const response = await call(store, '/api/move', send('POST', { id: 'w', tier: 'five', index: 1 }));
  const body = await response.json();
  assert.equal(body.items.find((item) => item.id === 'w').parent_id, null);
});

test('POST /api/link makes the tighter card the child', async () => {
  const store = createFakeStore([card('t', 'today'), card('f', 'five')]);
  const res = await call(store, '/api/link', send('POST', { a: 'f', b: 't' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.items.find((item) => item.id === 't').parent_id, 'f');
  assert.deepEqual(body.items.find((item) => item.id === 'f').progress, { done: 0, total: 1 });
});

test('POST /api/link replaces the link a card already had', async () => {
  const store = createFakeStore([card('t', 'today', { parent_id: 'm' }), card('m', 'month'), card('y', 'year')]);
  await call(store, '/api/link', send('POST', { a: 'y', b: 't' }));
  assert.equal((await store.list()).find((item) => item.id === 't').parent_id, 'y');
});

test('POST /api/link refuses two cards in the same timeframe', async () => {
  const store = createFakeStore([card('a', 'today'), card('b', 'today')]);
  const res = await call(store, '/api/link', send('POST', { a: 'a', b: 'b' }));
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, 'same-tier');
});
