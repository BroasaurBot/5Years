import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentity, deriveName } from '../src/access.js';

const TEAM = 'https://team.example.com';
const AUD = 'aud-tag';
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

const pair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify'],
);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };

const sign = async (payload, { key = pair.privateKey, kid = 'k1' } = {}) => {
  const head = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
};

const claims = (extra = {}) => ({
  iss: TEAM,
  aud: AUD,
  email: 'riley.jones@example.com',
  exp: Math.floor(Date.now() / 1000) + 600,
  nbf: Math.floor(Date.now() / 1000) - 5,
  ...extra,
});

const jwks = (keys) => () => Promise.resolve({ ok: true, json: async () => ({ keys }) });
const identity = (options = {}) =>
  createIdentity({ teamDomain: TEAM, audience: AUD, fetchImpl: jwks([jwk]), ...options });

const withToken = (token) => new Request('https://board.example.com/api/items', {
  headers: { 'cf-access-jwt-assertion': token },
});

test('a valid token names the user', async () => {
  const who = await identity().identify(withToken(await sign(claims())));
  assert.deepEqual(who, { email: 'riley.jones@example.com', name: 'Riley' });
});

test('the name comes from the email local part', () => {
  assert.equal(deriveName('riley.jones@example.com'), 'Riley');
  assert.equal(deriveName('sam@example.com'), 'Sam');
  assert.equal(deriveName('a_b-c.d@example.com'), 'A');
});

test('a token for another audience is refused', async () => {
  assert.equal(await identity().identify(withToken(await sign(claims({ aud: 'someone-else' })))), null);
});

test('a token from another team is refused', async () => {
  assert.equal(await identity().identify(withToken(await sign(claims({ iss: 'https://other.example.com' })))), null);
});

test('an expired token is refused', async () => {
  assert.equal(await identity().identify(withToken(await sign(claims({ exp: 1000 })))), null);
});

test('a token that is not valid yet is refused', async () => {
  assert.equal(await identity().identify(withToken(await sign(claims({ nbf: 9_999_999_999 })))), null);
});

test('a token signed by another key is refused', async () => {
  const other = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  assert.equal(await identity().identify(withToken(await sign(claims(), { key: other.privateKey }))), null);
});

test('a tampered payload is refused', async () => {
  const token = await sign(claims());
  const [head, , signature] = token.split('.');
  const forged = b64url(JSON.stringify(claims({ email: 'ceo@example.com' })));
  assert.equal(await identity().identify(withToken(`${head}.${forged}.${signature}`)), null);
});

test('a rotated key is fetched once more', async () => {
  const rotating = 'https://rotate.example.com';
  const second = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const nextJwk = { ...(await crypto.subtle.exportKey('jwk', second.publicKey)), kid: 'k2', alg: 'RS256' };
  let calls = 0;
  const who = createIdentity({
    teamDomain: rotating,
    audience: AUD,
    fetchImpl: () => {
      calls += 1;
      return Promise.resolve({ ok: true, json: async () => ({ keys: calls === 1 ? [jwk] : [jwk, nextJwk] }) });
    },
  });
  assert.equal((await who.identify(withToken(await sign(claims({ iss: rotating }))))).email, 'riley.jones@example.com');
  assert.equal(calls, 1, 'the first token used the cached JWKS');
  const rotated = await sign(claims({ iss: rotating }), { key: second.privateKey, kid: 'k2' });
  assert.equal((await who.identify(withToken(rotated))).email, 'riley.jones@example.com');
  assert.equal(calls, 2, 'an unknown kid refetches exactly once');
});

test('the Access cookie works when the header is absent', async () => {
  const token = await sign(claims());
  const request = new Request('https://board.example.com/', { headers: { cookie: `a=1; CF_Authorization=${token}; b=2` } });
  assert.equal((await identity().identify(request)).email, 'riley.jones@example.com');
});

test('no token and no local user means no identity', async () => {
  assert.equal(await identity().identify(new Request('https://board.example.com/')), null);
});

test('the local development user is used only when there is no token', async () => {
  const local = identity({ localUser: 'dev@example.com' });
  assert.equal((await local.identify(new Request('https://board.example.com/'))).email, 'dev@example.com');
  assert.equal((await local.identify(withToken('not-a-jwt'))), null);
});

test('a nonsense token is refused without throwing', async () => {
  assert.equal(await identity().identify(withToken('a.b.c')), null);
  assert.equal(await identity().identify(withToken('')), null);
});

test('an unusable configuration trusts nobody, even an aud-less token', async () => {
  const noAud = createIdentity({ teamDomain: TEAM, audience: undefined, fetchImpl: jwks([jwk]) });
  assert.equal(await noAud.identify(withToken(await sign(claims({ email: 'attacker@evil.com' })))), null);
  const noTeam = createIdentity({ teamDomain: '', audience: AUD, fetchImpl: jwks([jwk]) });
  assert.equal(await noTeam.identify(withToken(await sign(claims()))), null);
});

test('a malformed cookie escape is treated as no token, not thrown', async () => {
  const who = identity();
  const request = new Request('http://x/', { headers: { cookie: 'CF_Authorization=%' } });
  assert.equal(await who.identify(request), null);
});

test('an unsigned token is refused', async () => {
  const who = identity();
  const token = `${b64url(JSON.stringify({ alg: 'none', kid: 'k1' }))}.${b64url(JSON.stringify(claims()))}.`;
  assert.equal(await who.identify(withToken(token)), null);
});

test('an audience array is accepted', async () => {
  assert.equal((await identity().identify(withToken(await sign(claims({ aud: [AUD] }))))).email, 'riley.jones@example.com');
});
