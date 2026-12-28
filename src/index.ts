import { handle, type Secrets } from "./app";
import type { Store } from "./store";

export { Store } from "./store";

interface Env extends Secrets {
  /**
   * RentCast requests this server may ever make. Only `npm run deploy` sets it,
   * so a copy running locally, with its own count, can never spend any.
   */
  RENTCAST_LIMIT?: string;
  STORE: DurableObjectNamespace<Store>;
}

export default {
  fetch(request, env) {
    const store = env.STORE.get(env.STORE.idFromName("main"));
    return handle(request, env, {
      reserveRentCast: async () => store.reserveRentCast(Number(env.RENTCAST_LIMIT ?? 0)),
      readCache: async (key) => store.readCache(key),
      writeCache: async (key, body) => store.writeCache(key, body),
      takeTurn: async (service) => store.takeTurn(service),
      savePhoto: async (id, url) => store.savePhoto(id, url),
      photo: async (id) => store.photo(id),
    });
  },
} satisfies ExportedHandler<Env>;
