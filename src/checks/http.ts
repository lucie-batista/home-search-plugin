import type { LoadJson } from "../providers/rows";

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
  return {
    getJson: (service, url) =>
      cached(url, async () => {
        if (!(await takeTurn(service))) throw new Error(`${service} queue is full`);
        const response = await fetchFn(url, {
          headers: { "user-agent": "home-search-demo/1.0" },
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`${service} HTTP ${response.status}`);
        return response.json();
      }),
  };
}
