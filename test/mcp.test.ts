import { beforeEach, expect, test, vi } from "vitest";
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

const search = (args: object) => rpc("tools/call", { name: "search_homes", arguments: args });

test("the tool points at a results page that exists", async () => {
  const { tools } = await rpc("tools/list");
  const uri = tools[0]._meta.ui.resourceUri;
  const { contents } = await rpc("resources/read", { uri });
  expect(contents[0]).toMatchObject({ uri, mimeType: "text/html;profile=mcp-app" });
  expect(contents[0]._meta.ui.csp.resourceDomains).toEqual(["https://homes.test"]);
});

test("a search returns checked homes with evidence", async () => {
  const result = await search({ mode: "rent", city: "Austin", state: "tx", must_haves: { max_price: 2000, pets: ["dogs"] } });
  expect(result.structuredContent.homes[0]).toMatchObject({
    price: 1800, listingUrl: "https://landlord.example/1", tradeoff: "Meets everything you asked for.",
    mustHaves: [{ key: "max_price", status: "pass" }, { key: "pets:dogs", status: "pass", evidence: "Pet friendly." }],
  });
  expect(result.content[0].text).toContain("Do not add headings, lists, tables");
});

test("the same search twice asks the source once", async () => {
  const args = { mode: "rent", city: "Austin", state: "TX" };
  await search(args);
  await search(args);
  expect(fetchFn).toHaveBeenCalledTimes(1);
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
