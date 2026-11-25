import { createApp } from './app.js';
import { createStore } from './store.js';
import { createSealer } from './seal.js';
import { createIdentity } from './access.js';

export default {
  async fetch(request, env) {
    let sealer = null;
    try {
      sealer = createSealer(env.DATA_KEY);
    } catch {
      // Fail closed: without a key nothing may be read or written in the clear.
      sealer = null;
    }
    const identity = createIdentity({
      teamDomain: env.TEAM_DOMAIN,
      audience: env.POLICY_AUD,
      localUser: env.LOCAL_USER ?? null,
    });
    const response = await createApp(createStore(env.DB), { sealer, identity }).handle(request);
    return response ?? env.ASSETS.fetch(request);
  },
};
