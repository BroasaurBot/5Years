// Cloudflare Access signs an identity assertion for every proxied request.
// Trusting its presence would make any request that reaches the Worker
// without Access an impersonation, so the signature is checked here.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const JWKS_TTL = 60 * 60 * 1000;
// An unknown key id is a cheap thing for a stranger to send, so a forced refetch
// waits a minute between attempts.
const JWKS_FORCE_GAP = 60 * 1000;
const cache = new Map();
const loads = new Map();

const fromB64url = (text) => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

const parseSegment = (segment) => JSON.parse(decoder.decode(fromB64url(segment)));

const normalise = (url) => String(url ?? '').replace(/\/+$/, '');

export function deriveName(email) {
  const local = String(email).split('@')[0] ?? '';
  const first = local.split(/[._-]/).filter(Boolean)[0] ?? local;
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : 'You';
}

const tokenOf = (request) => {
  const header = request.headers.get('cf-access-jwt-assertion');
  if (header) return header.trim();
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
};

export function createIdentity({ teamDomain, audience, localUser = null, fetchImpl = fetch }) {
  const base = normalise(teamDomain);
  // Without both of these the audience check would compare `undefined` to a
  // missing claim and quietly pass, so an unusable configuration trusts nobody.
  const usable = Boolean(base) && typeof audience === 'string' && audience !== '';

  async function loadJwks(force = false) {
    const hit = cache.get(base);
    if (hit && Date.now() - hit.at < JWKS_TTL && !force) return hit.keys;
    // Only a forced refresh is rate limited: a fresh key id after a rotation
    // must still be picked up on the first try.
    if (force && hit?.forcedAt && Date.now() - hit.forcedAt < JWKS_FORCE_GAP) return hit.keys;
    if (loads.has(base)) return loads.get(base);

    const promise = (async () => {
      const response = await fetchImpl(`${base}/cdn-cgi/access/certs`);
      if (!response.ok) throw new Error('jwks');
      const body = await response.json();
      const keys = new Map();
      for (const jwk of body.keys ?? []) {
        if (jwk.kty !== 'RSA' || (jwk.alg && jwk.alg !== 'RS256') || !jwk.kid) continue;
        try {
          const key = await crypto.subtle.importKey(
            'jwk',
            { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify'],
          );
          keys.set(jwk.kid, key);
        } catch {
          // One malformed key must not brick sign-in for everyone else.
        }
      }
      if (keys.size === 0) throw new Error('jwks');
      cache.set(base, { at: Date.now(), keys, forcedAt: force ? Date.now() : hit?.forcedAt });
      return keys;
    })().finally(() => loads.delete(base));

    loads.set(base, promise);
    return promise;
  }

  return {
    async identify(request) {
      const token = tokenOf(request);
      if (!token) {
        // .dev.vars only, and only from this machine (see src/index.js).
        return localUser ? { email: localUser, name: deriveName(localUser) } : null;
      }
      // A token is never accepted without a configured audience to match it to.
      if (!usable) return null;
      try {
        const [head, body, signature] = token.split('.');
        if (!head || !body || !signature) return null;
        const header = parseSegment(head);
        if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid === '') return null;
        const payload = parseSegment(body);
        if (normalise(payload.iss) !== base) return null;
        const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
        if (!audiences.some((value) => value === audience)) return null;
        const now = Math.floor(Date.now() / 1000);
        if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
        if (typeof payload.nbf === 'number' && payload.nbf > now) return null;
        if (typeof payload.email !== 'string' || payload.email === '') return null;

        let keys = await loadJwks();
        let key = keys.get(header.kid);
        // A rotated signing key is the one case worth a second look.
        if (!key) {
          keys = await loadJwks(true);
          key = keys.get(header.kid);
        }
        if (!key) return null;

        const valid = await crypto.subtle.verify(
          { name: 'RSASSA-PKCS1-v1_5' },
          key,
          fromB64url(signature),
          encoder.encode(`${head}.${body}`),
        );
        if (!valid) return null;
        return { email: payload.email, name: deriveName(payload.email) };
      } catch {
        return null;
      }
    },
  };
}
