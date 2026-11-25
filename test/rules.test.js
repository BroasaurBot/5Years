import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TIERS, rank, descendants, progressOf, planCreate, planPatch, planLink, planMove,
} from '../src/rules.js';

const card = (id, tier, extra = {}) => ({
  id, title: id, note: '', tier, position: 0,
  parent_id: null, done_at: null, created_at: '2026-01-01T00:00:00.000Z', ...extra,
});

test('TIERS is the ladder, tightest first', () => {
  assert.deepEqual(TIERS, ['today', 'week', 'month', 'year', 'five']);
});

test('rank counts from today and rejects nonsense', () => {
  assert.equal(rank('five'), 4);
  assert.equal(rank('decade'), -1);
});

test('planCreate rejects an unknown tier', () => {
  assert.deepEqual(planCreate({ title: 'x', tier: 'decade' }, []), { ok: false, reason: 'unknown-tier' });
});

test('planCreate rejects a whitespace-only title', () => {
  assert.equal(planCreate({ title: '   ', tier: 'today' }, []).reason, 'title-empty');
});

test('planCreate allows a card with no parent', () => {
  const result = planCreate({ title: 'Apply', tier: 'today' }, []);
  assert.equal(result.ok, true);
  assert.equal(result.item.parent_id, null);
});

test('planCreate appends to the end of its row', () => {
  const items = [card('a', 'today', { position: 0 }), card('b', 'today', { position: 3 })];
  assert.equal(planCreate({ title: 'new', tier: 'today' }, items).item.position, 4);
});

test('planCreate rejects a missing parent', () => {
  assert.equal(planCreate({ title: 'x', tier: 'week', parent_id: 'nope' }, []).reason, 'parent-missing');
});

test('planCreate rejects a parent in the same row', () => {
  const items = [card('m', 'month')];
  assert.equal(planCreate({ title: 'x', tier: 'month', parent_id: 'm' }, items).reason, 'parent-not-higher');
});

test('planPatch clears the parent when a card moves above it', () => {
  const items = [card('y', 'year'), card('m', 'month', { parent_id: 'y' })];
  const result = planPatch('m', { tier: 'five' }, items);
  assert.equal(result.ok, true);
  assert.equal(result.fields.parent_id, null);
  assert.equal(result.fields.position, 0);
});

test('planPatch lands a moved card at the end of its new row', () => {
  const items = [
    card('a', 'week', { position: 0 }),
    card('b', 'week', { position: 1 }),
    card('m', 'month', { position: 7 }),
  ];
  const result = planPatch('m', { tier: 'week' }, items);
  assert.equal(result.fields.position, 2);
});

test('planPatch rejects a completion date that is not a date', () => {
  const items = [card('m', 'month')];
  assert.deepEqual(planPatch('m', { done_at: 'yesterday' }, items), { ok: false, reason: 'bad-date' });
  assert.equal(planPatch('m', { done_at: '2026-11-25T00:00:00.000Z' }, items).fields.done_at, '2026-11-25T00:00:00.000Z');
});

test('descendants survives a cycle instead of looping forever', () => {
  const items = [card('a', 'month', { parent_id: 'b' }), card('b', 'week', { parent_id: 'a' })];
  assert.deepEqual(descendants('a', items).map((item) => item.id), ['b']);
  assert.deepEqual(descendants('b', items).map((item) => item.id), ['a']);
});

test('planPatch refuses to demote past its own steps', () => {
  const items = [card('y', 'year'), card('m1', 'month', { parent_id: 'y' }), card('m2', 'month', { parent_id: 'y' })];
  assert.deepEqual(planPatch('y', { tier: 'week' }, items), { ok: false, reason: 'blocked-by-steps', blockedBy: 2 });
});

test('planPatch rejects linking to a done parent', () => {
  const items = [card('y', 'year', { done_at: '2026-01-02T00:00:00.000Z' }), card('m', 'month')];
  assert.equal(planPatch('m', { parent_id: 'y' }, items).reason, 'parent-done');
});

test('planPatch leaves a repeated completion alone', () => {
  const done = '2026-01-02T00:00:00.000Z';
  const items = [card('a', 'today', { done_at: done })];
  const result = planPatch('a', { done_at: done }, items);
  assert.equal(result.ok, true);
  assert.equal(result.fields.done_at, done);
});

test('descendants reach two rows down and never include the card', () => {
  const items = [
    card('g', 'five'), card('y', 'year', { parent_id: 'g' }),
    card('m1', 'month', { parent_id: 'y' }), card('m2', 'month', { parent_id: 'y' }),
  ];
  const ids = descendants('g', items).map((i) => i.id).sort();
  assert.deepEqual(ids, ['m1', 'm2', 'y']);
});

test('progressOf counts every descendant', () => {
  const items = [
    card('g', 'five'), card('y', 'year', { parent_id: 'g' }),
    card('m1', 'month', { parent_id: 'y', done_at: '2026-01-02T00:00:00.000Z' }),
    card('m2', 'month', { parent_id: 'y' }),
  ];
  assert.deepEqual(progressOf('g', items), { done: 1, total: 3 });
});

test('progressOf keeps completed descendants counted', () => {
  const items = [
    card('g', 'five'), card('y', 'year', { parent_id: 'g' }),
    card('m1', 'month', { parent_id: 'y', done_at: '2026-01-02T00:00:00.000Z' }),
    card('m2', 'month', { parent_id: 'y' }),
  ];
  assert.deepEqual(progressOf('y', items), { done: 1, total: 2 });
  const all = items.map((i) => (i.id === 'm2' ? { ...i, done_at: '2026-01-03T00:00:00.000Z' } : i));
  assert.deepEqual(progressOf('g', all), { done: 2, total: 3 });
});

test('progressOf is null for a leaf', () => {
  assert.equal(progressOf('leaf', [card('leaf', 'today')]), null);
});



test('planMove inserts at the index and closes the gap', () => {
  const items = ['a', 'b', 'c', 'd'].map((id, position) => card(id, 'today', { position }));
  const result = planMove('d', 'today', 1, items);
  assert.equal(result.tier, 'today');
  assert.deepEqual(result.to, ['a', 'd', 'b', 'c']);
  assert.equal(result.from, result.to);
});

test('planMove across rows renumbers both', () => {
  const items = [card('a', 'today', { position: 0 }), card('b', 'today', { position: 1 }), card('w', 'week', { position: 0 })];
  const result = planMove('a', 'week', 1, items);
  assert.equal(result.tier, 'week');
  assert.deepEqual(result.from, ['b']);
  assert.deepEqual(result.to, ['w', 'a']);
});

test('planPatch appends to the end of the row on reopen', () => {
  const items = [
    card('a', 'today', { position: 0, done_at: '2026-01-02T00:00:00.000Z' }),
    card('b', 'today', { position: 1 }),
    card('c', 'today', { position: 2 }),
  ];
  assert.equal(planPatch('a', { done_at: null }, items).fields.position, 3);
});

test('planMove clamps an index past the end', () => {
  const items = [card('a', 'today', { position: 0 }), card('b', 'today', { position: 1 })];
  assert.deepEqual(planMove('a', 'today', 99, items).to, ['b', 'a']);
});

test('planMove into its parent row clears the link', () => {
  const items = [card('h', 'five', { position: 0 }), card('w', 'week', { position: 0, parent_id: 'h' })];
  const result = planMove('w', 'five', 1, items);
  assert.equal(result.clearedParent, true);
});

test('planMove below its parent keeps the link', () => {
  const items = [card('m', 'month', { position: 0 }), card('t', 'today', { position: 0, parent_id: 'm' })];
  assert.equal(planMove('t', 'week', 0, items).clearedParent, false);
});

test('planLink makes the tighter card the step from either side', () => {
  const items = [card('t', 'today'), card('f', 'five')];
  assert.deepEqual(planLink('f', 't', items), { ok: true, childId: 't', parentId: 'f' });
  assert.deepEqual(planLink('t', 'f', items), { ok: true, childId: 't', parentId: 'f' });
});

test('planLink re-parents a card that already had a link', () => {
  const items = [card('t', 'today', { parent_id: 'm' }), card('m', 'month'), card('y', 'year')];
  assert.deepEqual(planLink('t', 'y', items), { ok: true, childId: 't', parentId: 'y' });
});

test('planLink refuses two cards in the same timeframe', () => {
  const items = [card('a', 'today'), card('b', 'today')];
  assert.deepEqual(planLink('a', 'b', items), { ok: false, reason: 'same-tier' });
});

test('planLink refuses a card linked to itself', () => {
  assert.equal(planLink('t', 't', [card('t', 'today')]).reason, 'same-card');
});

test('planLink refuses to make a done card a parent', () => {
  const items = [card('t', 'today'), card('y', 'year', { done_at: '2026-01-02T00:00:00.000Z' })];
  assert.equal(planLink('t', 'y', items).reason, 'parent-done');
});

test('planLink refuses a card that is not there', () => {
  assert.equal(planLink('t', 'gone', [card('t', 'today')]).reason, 'not-found');
});
