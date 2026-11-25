import { createApp } from './app.js';
import { createStore } from './store.js';
import { createSealer } from './seal.js';
import { createIdentity } from './access.js';

// The key import is the expensive part of the sealer, so keep one per key
// instead of rebuilding it on every request.
let cachedKey = null;
let cachedSealer = null;

function sealerFor(base64Key) {
  if (base64Key !== cachedKey) {
    cachedKey = base64Key;
    try {
      cachedSealer = createSealer(base64Key);
    } catch {
      // Fail closed: without a key nothing may be read or written in the clear.
      cachedSealer = null;
    }
  }
  return cachedSealer;
}

// LOCAL_USER is a development convenience, so it only counts when the request
// came from this machine. A deployed Worker cannot be talked into it.
const isLocal = (url) => {
  const host = new URL(url).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1';
};

export default {
  async fetch(request, env) {
    try {
      const identity = createIdentity({
        teamDomain: env.TEAM_DOMAIN,
        audience: env.POLICY_AUD,
        localUser: isLocal(request.url) ? env.LOCAL_USER ?? null : null,
      });
      const app = createApp(createStore(env.DB), { sealer: sealerFor(env.DATA_KEY), identity });
      const response = await app.handle(request);
      return response ?? env.ASSETS.fetch(request);
    } catch (error) {
      console.error('worker-failed', error?.message);
      return new Response(JSON.stringify({ error: 'internal' }), {
        status: 500,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    }
  },
};
