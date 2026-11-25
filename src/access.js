// Cloudflare Access signs an identity assertion for every proxied request.
// Trusting its presence would make any request that reaches the Worker
// without Access an impersonation, so the signature is checked here.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const JWKS_TTL = 60 * 60 * 1000;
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
  return match ? decodeURIComponent(match[1]) : null;
};

export function createIdentity({ teamDomain, audience, localUser = null, fetchImpl = fetch }) {
  const base = normalise(teamDomain);

  async function loadJwks(force = false) {
    const hit = cache.get(base);
    if (!force && hit && Date.now() - hit.at < JWKS_TTL) return hit.keys;
    if (!force && loads.has(base)) return loads.get(base);

    const promise = (async () => {
      const response = await fetchImpl(`${base}/cdn-cgi/access/certs`);
      if (!response.ok) throw new Error('jwks');
      const body = await response.json();
      const keys = new Map();
      for (const jwk of body.keys ?? []) {
        if (jwk.kty !== 'RSA' || (jwk.alg && jwk.alg !== 'RS256') || !jwk.kid) continue;
        const key = await crypto.subtle.importKey(
          'jwk',
          { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
          false,
          ['verify'],
        );
        keys.set(jwk.kid, key);
      }
      if (keys.size === 0) throw new Error('jwks');
      cache.set(base, { at: Date.now(), keys });
      return keys;
    })().finally(() => loads.delete(base));

    loads.set(base, promise);
    return promise;
  }

  return {
    async identify(request) {
      const token = tokenOf(request);
      if (!token) {
        // .dev.vars only; a deployed Worker has no LOCAL_USER secret.
        return localUser ? { email: localUser, name: deriveName(localUser) } : null;
      }
      try {
        const [head, body, signature] = token.split('.');
        if (!head || !body || !signature) return null;
        const header = parseSegment(head);
        if (header.alg !== 'RS256') return null;
        const payload = parseSegment(body);
        if (normalise(payload.iss) !== base) return null;
        const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
        if (!audiences.includes(audience)) return null;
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
