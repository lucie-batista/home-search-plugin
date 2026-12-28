import { createMcpHandler } from "@modelcontextprotocol/server";
import { commuteCheck } from "./checks/commute";
import { findPlace } from "./checks/find-place";
import { floodCheck } from "./checks/flood";
import { isBlankMap, openData } from "./checks/http";
import { neighborhoodCheck } from "./checks/neighborhood";
import { placesCheck } from "./checks/places";
import { housingFeed } from "./providers/housingfeed";
import { rentCast } from "./providers/rentcast";
import type { LoadJson } from "./providers/rows";
import { createServer } from "./server";

export interface Secrets {
  ACCESS_CODE?: string;
  APIFY_TOKEN?: string;
  RENTCAST_API_KEY?: string;
}

/** What the app needs to remember. The Durable Object provides it when deployed. */
export interface Storage {
  reserveRentCast(): Promise<boolean>;
  readCache(key: string): Promise<string | null>;
  writeCache(key: string, body: string): Promise<void>;
  /** Milliseconds until this app may call the service, or null if it is too busy. */
  takeTurn(service: string): Promise<number | null>;
  savePhoto(id: string, url: string): Promise<void>;
  photo(id: string): Promise<string | null>;
}

async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const MAX_PHOTO_BYTES = 10_000_000;

/**
 * Passes a listing photo through without storing it. Listings use hundreds of
 * image hosts, and the results page may only load from hosts named in advance.
 * Only addresses saved from a search are fetched, so this is not an open proxy.
 */
async function servePhoto(id: string, storage: Storage, fetchFn: typeof fetch): Promise<Response> {
  const url = await storage.photo(id);
  if (!url) return notFound();
  const photo = await fetchFn(url, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  // Some listing sites send the unofficial "image/jpg".
  const type = photo?.headers.get("content-type") ?? "";
  const tooBig = Number(photo?.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES;
  if (!photo?.ok || tooBig || !/^image\/(jpe?g|png|webp|gif|avif)\b/i.test(type)) return notFound();
  return new Response(photo.body, {
    headers: {
      "content-type": type.replace("image/jpg", "image/jpeg"),
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}

const notFound = () => new Response("Not found\n", { status: 404 });

export async function handle(
  request: Request, secrets: Secrets, storage: Storage, fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<Response> {
  const { pathname, origin } = new URL(request.url);

  const photoId = /^\/photo\/([0-9a-f]{64})$/.exec(pathname)?.[1];
  if (photoId) return servePhoto(photoId, storage, fetchFn);

  // The code in the path is the only way in. With no code set, nothing opens.
  const [, code, rest] = /^\/([^/]+)\/(mcp)$/.exec(pathname) ?? [];
  if (!secrets.ACCESS_CODE || !rest || !code) return notFound();
  if ((await sha256(code)) !== (await sha256(secrets.ACCESS_CODE))) return notFound();
  const accessCode = secrets.ACCESS_CODE;

  const cached: LoadJson = async (key, load) => {
    const hit = await storage.readCache(key);
    if (hit) return JSON.parse(hit);
    const value = await load();
    if (isBlankMap(value)) return value;
    // An answer that cannot be saved, for example because it is too big, is still good.
    await storage.writeCache(key, JSON.stringify(value)).catch((error: unknown) => console.error("cache", error));
    return value;
  };

  const maps = openData(
    cached,
    async (service) => {
      const wait = await storage.takeTurn(service);
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      return wait !== null;
    },
    fetchFn,
  );

  return createMcpHandler(() =>
    createServer({
      origin,
      // In order of preference: HousingFeed has photos and descriptions.
      providers: [
        ...(secrets.APIFY_TOKEN ? [housingFeed(secrets.APIFY_TOKEN, cached, fetchFn)] : []),
        ...(secrets.RENTCAST_API_KEY
          ? [rentCast(secrets.RENTCAST_API_KEY, () => storage.reserveRentCast(), cached, fetchFn)]
          : []),
      ],
      checks: [neighborhoodCheck(maps), commuteCheck(maps), placesCheck(maps), floodCheck(maps)],
      findPlace: (address) => findPlace(maps, address),
      photoUrl: async (url) => {
        // Mixed with the access code so an id cannot be worked out from a photo's address.
        const id = await sha256(`${accessCode}|${url}`);
        await storage.savePhoto(id, url);
        return `${origin}/photo/${id}`;
      },
      saveHome: async (saved) => {
        const id = (await sha256(JSON.stringify([saved.home.id, saved.mustHaves, saved.niceToHaves]))).slice(0, 16);
        await storage.writeCache(`home:${id}`, JSON.stringify(saved));
        return id;
      },
      savedHome: async (id) => JSON.parse((await storage.readCache(`home:${id}`)) ?? "null"),
      now: () => new Date(),
    }),
  ).fetch(request);
}
