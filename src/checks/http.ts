import type { LoadJson } from "../providers/rows";

/** Services run by volunteers, which allow about one request a second. */
const ONE_A_SECOND = new Set(["nominatim", "valhalla"]);

/** A free Worker may make 50 outside requests per search. This leaves room for the listings. */
export const MAX_REQUESTS = 40;

/**
 * ChatGPT gives up on a slow tool, so map requests stop this long after the
 * search began. Whatever was not checked by then is shown as unknown.
 */
const TIME_LIMIT_MS = 40_000;

/**
 * Whether a map found nothing. FEMA's map has gone blank for a whole county and
 * come back later, so an empty answer is not worth remembering.
 */
export const isBlankMap = (body: unknown): boolean =>
  !!body && typeof body === "object" && "features" in body && Array.isArray(body.features) && !body.features.length;

/** Waits for this app's next turn with a service, or says no if the queue is too long. */
export type TakeTurn = (service: string) => Promise<boolean>;

export interface OpenDataClient {
  /** `service` groups requests that share one operator's rate limit. */
  getJson(service: string, url: string): Promise<unknown>;
}

/**
 * Community-run map services are free if used politely: one request a second,
 * an honest User-Agent, and no asking twice. All requests to them go through here.
 */
export function openData(cached: LoadJson, takeTurn: TakeTurn, fetchFn: typeof fetch): OpenDataClient {
  let left = MAX_REQUESTS;
  const deadline = Date.now() + TIME_LIMIT_MS;
  async function send(service: string, url: string): Promise<unknown> {
    if (left-- <= 0) throw new Error("too many requests in one search");
    const time = Math.min(10_000, deadline - Date.now());
    if (time <= 0) throw new Error("out of time");
    if (ONE_A_SECOND.has(service) && !(await takeTurn(service))) throw new Error(`${service} queue is full`);
    const response = await fetchFn(url, {
      headers: { "user-agent": "home-search-demo/1.0" },
      signal: AbortSignal.timeout(time),
    });
    if (!response.ok) throw new Error(`${service} HTTP ${response.status}`);
    const body: unknown = await response.json();
    // Map servers often report a failure inside a successful reply.
    if (body && typeof body === "object" && "error" in body) throw new Error(`${service} replied with an error`);
    return body;
  }

  return {
    getJson: (service, url) =>
      cached(url, () =>
        send(service, url).catch((error: unknown) => {
          // Government servers are sometimes slow once and fast the next time.
          // Volunteer-run ones are not asked twice.
          if (ONE_A_SECOND.has(service)) throw error;
          return send(service, url);
        }),
      ),
  };
}
