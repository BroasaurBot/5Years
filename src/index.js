import { createApp } from './app.js';
import { createStore } from './store.js';

export default {
  async fetch(request, env) {
    const response = await createApp(createStore(env.DB)).handle(request);
    return response ?? env.ASSETS.fetch(request);
  },
};
