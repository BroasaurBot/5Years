import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSealer } from '../src/seal.js';

const KEY = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
const other = () => createSealer(btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));

test('seal and open round-trip', async () => {
  const sealer = createSealer(KEY);
  const sealed = await sealer.seal('Apply to five labs', 'u1:title');
  assert.match(sealed, /^v1\.[\w-]+\.[\w-]+$/);
  assert.notEqual(sealed.includes('Apply'), true);
  assert.equal(await sealer.open(sealed, 'u1:title'), 'Apply to five labs');
});

test('unicode survives the round-trip', async () => {
  const sealer = createSealer(KEY);
  const text = 'Ring the lab · 08:30 ✎';
  assert.equal(await sealer.open(await sealer.seal(text, 'u1:note'), 'u1:note'), text);
});

test('an empty note stays empty', async () => {
  const sealer = createSealer(KEY);
  assert.equal(await sealer.open('', 'u1:note'), '');
});

test('a ciphertext cannot be replayed onto another user or field', async () => {
  const sealer = createSealer(KEY);
  const sealed = await sealer.seal('secret', 'u1:title');
  await assert.rejects(() => sealer.open(sealed, 'u2:title'), /sealed/);
  await assert.rejects(() => sealer.open(sealed, 'u1:note'), /sealed/);
});

test('a flipped byte is refused', async () => {
  const sealer = createSealer(KEY);
  const sealed = await sealer.seal('secret', 'u1:title');
  const flipped = sealed.slice(0, -2) + (sealed.at(-2) === 'A' ? 'B' : 'A') + sealed.at(-1);
  await assert.rejects(() => sealer.open(flipped, 'u1:title'), /sealed/);
});

test('another key cannot open it', async () => {
  const sealed = await createSealer(KEY).seal('secret', 'u1:title');
  await assert.rejects(() => other().open(sealed, 'u1:title'), /sealed/);
});

test('a payload without the version prefix is refused', async () => {
  const sealer = createSealer(KEY);
  await assert.rejects(() => sealer.open('nonsense', 'u1:title'), /sealed/);
});

test('a key that is not 32 bytes is refused at construction', () => {
  assert.throws(() => createSealer('c2hvcnQ='), /no-key/);
  assert.throws(() => createSealer(''), /no-key/);
  assert.throws(() => createSealer(null), /no-key/);
});
