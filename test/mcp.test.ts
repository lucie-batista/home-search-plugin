import { beforeEach, describe, expect, test, vi } from "vitest";
import { handle, type Storage } from "../src/app";

const secrets = { ACCESS_CODE: "test-code", APIFY_TOKEN: "t", RENTCAST_API_KEY: "k" };
let photos: Map<string, string>;
let storage: Storage;
let fetchFn: ReturnType<typeof vi.fn<typeof fetch>>;

const listing = {
  id: "hf_1", address: "10 Example St Apt 1, Austin, TX", city: "Austin", state: "TX", rent_usd: 1800, beds: 2,
  image: "https://images.example/1.jpg", url: "https://landlord.example/1", description: "Pet friendly.",
  last_seen_at: "2026-12-27T00:00:00Z",
};

beforeEach(() => {
  const cache = new Map<string, string>();
  photos = new Map();
  storage = {
    reserveRentCast: async () => true,
    readCache: async (key) => cache.get(key) ?? null,
    writeCache: async (key, body) => void cache.set(key, body),
    takeTurn: async () => 0,
    savePhoto: async (id, url) => void photos.set(id, url),
    photo: async (id) => photos.get(id) ?? null,
  };
  // Every request is faked, so these tests can never reach a paid source.
  fetchFn = vi.fn<typeof fetch>(async () => Response.json([listing]));
});

const get = (path: string, env: object = secrets) =>
  handle(new Request(`https://homes.test${path}`), env, storage, fetchFn);

/** Sends one JSON-RPC request the way a 2025-era client such as ChatGPT does. */
async function rpc(method: string, params: object = {}) {
  const response = await handle(
    new Request("https://homes.test/test-code/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    secrets, storage, fetchFn,
  );
  expect(response.status).toBe(200);
  const body = await response.text();
  return JSON.parse((body.startsWith("{") ? body : body.match(/^data: (\{.*)$/m)?.[1]) ?? "null").result;
}

/** Requests to a listing source, not to a map. */
const listingRequests = () => fetchFn.mock.calls.filter(([input]) => /apify|rentcast/.test(String(input)));

const search = (args: object) => rpc("tools/call", { name: "search_homes", arguments: args });

test("each tool points at a page that exists, with a script that parses", async () => {
  const { tools } = await rpc("tools/list");
  expect(tools.map((t: { name: string }) => t.name)).toEqual(["search_homes", "check_listing", "compare_homes"]);
  for (const tool of tools) {
    const uri = tool._meta.ui.resourceUri;
    const { contents } = await rpc("resources/read", { uri });
    expect(contents[0]).toMatchObject({ uri, mimeType: "text/html;profile=mcp-app" });
    expect(contents[0]._meta["openai/widgetDescription"]).toContain("Nothing here needs repeating");
    expect(contents[0]._meta.ui.csp.resourceDomains)
      .toEqual(["https://homes.test", ...(uri.includes("results") ? ["https://basemap.nationalmap.gov"] : [])]);
    expect(() => new Function(contents[0].text.match(/<script>([\s\S]*)<\/script>/)[1])).not.toThrow();
  }
});

describe("checking a pasted listing", () => {
  const check = (args: object) => rpc("tools/call", { name: "check_listing", arguments: args });
  const text = "Sunny two bedroom for $2,400 monthly. Small dogs welcome. Laundry in building.";

  test("answers from the text, with quotes, and asks no listing source", async () => {
    const { structuredContent: out } = await check({
      mode: "rent", text, price: 2400, beds: 2, must_haves: { max_price: 2000, pets: ["dogs"], features: [{ label: "Balcony", terms: ["balcony"] }] },
    });
    expect(out.title).toBe("The listing you pasted");
    expect(out.homes[0]).toMatchObject({ price: 2400, mapUrl: null, tradeoff: 'Does not meet "Up to $2,000".' });
    expect(out.homes[0].mustHaves).toMatchObject([
      { status: "fail" }, { status: "pass", limit: "Small dogs only", evidence: "Small dogs welcome." }, { status: "unknown" },
    ]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test("keeps a price ChatGPT left out of the text, and says to confirm it", async () => {
    const { structuredContent: out } = await check({
      mode: "buy", text: "Charming 3 bed home with a two-car garage. HOA $45 a month.", price: 465_000, beds: 3, must_haves: { max_price: 480_000, min_beds: 3 },
    });
    expect(out.homes[0]).toMatchObject({ price: 465_000, mustHaves: [{ status: "pass" }, { status: "pass" }] });
    expect(out.notes.join(" ")).toContain("confirm it on the listing");
    expect(out.reply).toMatchObject({ startWith: "It passes every check.", because: "It meets: Up to $480,000, 3+ bedrooms." });
  });

  test("does not show a price that disagrees with the text", async () => {
    const { structuredContent: out } = await check({ mode: "rent", text, price: 1900, must_haves: { max_price: 2000 } });
    expect(out.homes[0]).toMatchObject({ price: null, mustHaves: [{ status: "unknown" }] });
    expect(out.notes.join(" ")).toContain("does not say so: price");
  });

  test("two pasted listings can be compared without mixing them up", async () => {
    const wanted = { must_haves: { pets: ["dogs"] } };
    const ids = [];
    for (const t of [text, "Large two bedroom near the park for $2,100 monthly. No pets allowed."]) {
      ids.push((await check({ mode: "rent", text: t, ...wanted })).structuredContent.homes[0].id);
    }
    const { structuredContent } = await rpc("tools/call", { name: "compare_homes", arguments: { home_ids: ids } });
    expect(structuredContent.rows.find((r: { label: string }) => r.label === "Allows dogs").cells)
      .toMatchObject([{ text: "Small dogs only" }, { text: "No" }]);
  });
});

describe("comparing", () => {
  const compare = (args: object) => rpc("tools/call", { name: "compare_homes", arguments: args });
  const other = { ...listing, id: "hf_2", address: "20 Sample Ave, Austin, TX", rent_usd: 1600, description: "No pets." };

  test("reuses the homes and criteria of a search, with no new request", async () => {
    fetchFn.mockImplementation(async () => Response.json([listing, other]));
    const found = await search({ mode: "rent", city: "Austin", state: "TX", nice_to_haves: { pets: ["dogs"] } });
    const ids = found.structuredContent.homes.map((h: { id: string }) => h.id);
    // A later search showing the same homes must not change what these ids mean.
    await search({ mode: "rent", city: "Austin", state: "TX" });
    fetchFn.mockClear();
    const { structuredContent } = await compare({ home_ids: ids });
    expect(structuredContent.homes.map((h: { address: string }) => h.address)).toEqual([listing.address, other.address]);
    expect(structuredContent.rows[1]).toMatchObject({ label: "Allows dogs (nice to have)", cells: [{ text: "Yes" }, { text: "No" }] });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test("asks for a new search rather than comparing a home it does not know", async () => {
    const [{ id }] = (await search({ mode: "rent", city: "Austin", state: "TX" })).structuredContent.homes;
    const result = await compare({ home_ids: [id, "made_up"] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Run search_homes again");
    expect((await compare({ home_ids: [id, id] })).isError).toBe(true);
  });
});

test("a page still opens by the address an earlier version gave it", async () => {
  const uri = "ui://homes/results-v8.html";
  const { contents } = await rpc("resources/read", { uri });
  expect(contents[0]).toMatchObject({ uri, mimeType: "text/html;profile=mcp-app" });
  expect(contents[0].text).toContain("<!doctype html>");
});

test("a search returns checked homes with evidence", async () => {
  const result = await search({ mode: "rent", city: "Austin", state: "tx", must_haves: { max_price: 2000, pets: ["dogs"] } });
  expect(result.structuredContent.homes[0]).toMatchObject({
    price: 1800, listingUrl: "https://landlord.example/1", tradeoff: "Passes every check.",
    mustHaves: [{ key: "max_price", status: "pass" }, { key: "pets:dogs", status: "pass", evidence: "Pet friendly." }],
  });
  expect(result.content[0].text).toContain("do not add headings, lists, tables");
  expect(Object.keys(result.structuredContent)[0]).toBe("reply");
  expect(result.structuredContent.reply).toMatchObject({
    startWith: result.structuredContent.homes[0].address, because: expect.stringContaining("Allows dogs"), toCheck: "Passes every check.",
  });
  expect(result.content[0].text).toContain("ranked, best first");
  expect(result.content[0].text).toContain("All 1 homes found are confirmed on every must-have");
});

test("homes with an unknown are not counted as confirmed", async () => {
  const { structuredContent, content } = await search({
    mode: "rent", city: "Austin", state: "TX", must_haves: { features: [{ label: "Elevator", terms: ["elevator"] }] },
  });
  expect(structuredContent.homes[0].mustHaves[0].status).toBe("unknown");
  for (const text of [structuredContent.reply.format, content[0].text]) expect(text).toContain("Only 0 of the 1 homes found are confirmed");
});

test("the same search twice asks the source once", async () => {
  const args = { mode: "rent", city: "Austin", state: "TX" };
  await search(args);
  await search(args);
  expect(listingRequests()).toHaveLength(1);
});

describe("searches that cannot work stop before asking a listing source", () => {
  test("a city that is not on the map", async () => {
    fetchFn.mockImplementation(async (input) => Response.json(String(input).includes("nominatim") ? [] : [listing]));
    const result = await search({ mode: "rent", city: "Autsin", state: "TX" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("no Autsin, TX on the map");
    expect(listingRequests()).toEqual([]);
  });

  test("a lowest price above the highest", async () => {
    const result = await search({ mode: "rent", city: "Austin", state: "TX", must_haves: { min_price: 3000, max_price: 2000 } });
    expect(result.content[0].text).toContain("lowest price is above the highest");
    expect(listingRequests()).toEqual([]);
  });
});

test("a city given with its state still finds homes", async () => {
  const { structuredContent } = await search({ mode: "rent", city: "Austin, TX", state: "TX" });
  expect(structuredContent).toMatchObject({ location: "Austin, TX", totalMatches: 1 });
});

test("a dangerous listing link is not passed on", async () => {
  fetchFn.mockImplementation(async () => Response.json([{ ...listing, url: "javascript:alert(1)" }]));
  const result = await search({ mode: "rent", city: "Austin", state: "TX" });
  expect(result.structuredContent.homes[0].listingUrl).toBeNull();
});

test("nothing opens without the right code", async () => {
  for (const path of ["/", "/mcp", "/wrong/mcp", "/test-code", "/test-code/other"]) {
    expect((await get(path)).status, path).toBe(404);
  }
  expect((await get("/undefined/mcp", {})).status).toBe(404);
});

test("serves only photos that came from a search, and only images", async () => {
  const result = await search({ mode: "rent", city: "Austin", state: "TX" });
  const path = new URL(result.structuredContent.homes[0].photoUrl).pathname;

  fetchFn.mockImplementation(async () => new Response("x", { headers: { "content-type": "image/jpeg" } }));
  expect((await get(path)).status).toBe(200);
  fetchFn.mockImplementation(async () => new Response("x", { headers: { "content-type": "image/jpg" } }));
  expect((await get(path)).headers.get("content-type")).toBe("image/jpeg");
  fetchFn.mockImplementation(async () => new Response("<script>", { headers: { "content-type": "text/html" } }));
  expect((await get(path)).status).toBe(404);
  expect((await get(`/photo/${"0".repeat(64)}`)).status).toBe(404);
});
