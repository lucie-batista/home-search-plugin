/**
 * Runs the requests in requests.json through the whole server, using listings
 * saved earlier in place of the paid sources. Map services are real and free.
 *
 * This checks the server's half. Whether ChatGPT turns the words into these
 * arguments, and replies well, has to be checked in ChatGPT: see README.md.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { handle } from "../src/app";
import requests from "./requests.json";

const read = (path) => JSON.parse(readFileSync(new URL(`../.data/${path}`, import.meta.url), "utf8"));
const saved = existsSync(new URL("../.data/evals/rentals.json", import.meta.url));
const rentals = saved ? read("evals/rentals.json") : [];

/** Answers like the listing sources, from saved files. Never sends them a request. */
async function sourcesFromDisk(input, init) {
  const url = new URL(input);
  if (url.host === "api.apify.com") {
    const q = JSON.parse(init.body);
    const inCity = (r) => JSON.stringify([r.address, r.city, r.canonical_city, r.neighborhood_group]).includes(q.city);
    return Response.json(rentals.filter((r) =>
      inCity(r) && r.rent_usd <= (q.maxRent ?? Infinity) && (r.beds ?? 0) >= (q.minBeds ?? 0) && (r.beds ?? 0) <= (q.maxBeds ?? 99)).slice(0, q.maxItems));
  }
  if (url.host === "api.rentcast.io") {
    const p = url.searchParams;
    const city = p.get("city") === "Austin" ? "austin" : "nyc";
    const between = (name, value) => {
      const [min, max] = (p.get(name) ?? "*:*").split(":").map(Number);
      return !p.has(name) || (value != null && !(value < min) && !(value > max));
    };
    const age = (l) => (Date.now() - Date.parse(l.listedDate)) / 86_400_000;
    return Response.json(read(`rentcast/${city}-${url.pathname.includes("/sale") ? "sale" : "rental"}.json`).filter((l) =>
      between("price", l.price) && between("bedrooms", l.bedrooms) && between("daysOld", age(l)) &&
      (!p.has("propertyType") || p.get("propertyType").split("|").includes(l.propertyType))));
  }
  return fetch(input, init);
}

const cache = new Map();
const nextTurn = new Map();
const storage = {
  reserveRentCast: async () => true,
  readCache: async (key) => cache.get(key) ?? null,
  writeCache: async (key, body) => void cache.set(key, body),
  takeTurn: async (service) => {
    const turn = Math.max(Date.now(), nextTurn.get(service) ?? 0);
    nextTurn.set(service, turn + 1100);
    return turn - Date.now();
  },
  savePhoto: async () => {},
  photo: async () => null,
};

async function call(name, args) {
  const response = await handle(
    new Request("https://homes.test/code/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    { ACCESS_CODE: "code", APIFY_TOKEN: "saved", RENTCAST_API_KEY: "saved" }, storage, sourcesFromDisk,
  );
  const body = await response.text();
  return JSON.parse(body.startsWith("{") ? body : body.match(/^data: (\{.*)$/m)[1]).result;
}

const texts = new Map(rentals.map((r) => [r.address?.trim().replace(/_+(?=,|$)/g, "").replace(/,\s*(?:USA|США|United States)(?=,|$).*$/, ""), [r.description ?? "", ...(r.amenities ?? [])].join("\n").replace(/\s+/g, " ")]));

describe.skipIf(!saved)("requests on saved listings", () => {
  const shown = [];
  test.each(requests.map((r, i) => [i, r.say, r]).filter(([, , r]) => r.tool))("%i. %s", async (i, _say, r) => {
    const args = r.after === undefined ? r.args : { ...r.args, home_ids: r.args.home_ids.map((n) => shown[r.after][Number(n.slice(1)) - 1]) };
    const started = Date.now();
    const result = await call(r.tool, args);
    expect(result.isError, result.content[0].text).toBeFalsy();
    const out = result.structuredContent;
    const took = `${((Date.now() - started) / 1000).toFixed(1)}s`;

    if (r.expect === "table") {
      console.log([`\n${i}. ${r.say} (${took})`, ...out.rows.map((row) => `   ${row.label}: ${row.cells.map((c) => c.text).join(" | ")}`), `   none say: ${out.noneSay.join(", ")}`].join("\n"));
      expect(out.homes).toHaveLength(args.home_ids.length);
      // A question no listing answers gets one line saying so, and not a row.
      if (r.row) expect([...out.rows.map((row) => row.label), ...out.allMeet, ...out.noneSay]).toContain(r.row);
      return;
    }
    shown[i] = out.homes.map((h) => h.id);
    console.log([
      `\n${i}. ${r.say} (${took}) → ${out.totalMatches}${out.mayHaveMore ? "+" : ""}`,
      ...out.homes.map((h) => `   $${h.price} ${h.beds}bd ${h.address} [${h.source}] ${h.tradeoff} {${[...h.mustHaves, ...h.niceToHaves].filter((c) => c.display || c.limit || c.evidence).map((c) => `${c.label}=${c.limit ?? c.display ?? c.status}${c.evidence ? ` «${c.evidence.slice(0, 60)}»` : ""}`).join("; ")}}`),
      ...out.suggestions.map((s) => `   suggest: ${s}`), ...out.notes.map((n) => `   note: ${n}`),
    ].join("\n"));

    if (r.expect === "homes") expect(out.homes.length).toBeGreaterThan(0);
    if (r.expect === "none") expect(out.homes).toEqual([]);
    // Principle 4 in DESIGN.md: no dead ends.
    if (!out.homes.length) expect(out.suggestions.length).toBeGreaterThan(0);
    if (r.note) expect(out.notes.join(" ")).toContain(r.note);
    for (const home of out.homes) {
      const checks = [...home.mustHaves, ...home.niceToHaves];
      // A pasted listing is shown even when it does not fit.
      if (r.tool === "search_homes") expect(home.mustHaves.filter((c) => c.status === "fail"), home.address).toEqual([]);
      if (r.unknown) expect(checks.find((c) => c.key.startsWith(r.unknown))?.status).toBe("unknown");
      if (home.mustHaves.some((c) => c.status === "unknown")) expect(home.tradeoff).toMatch(/not confirmed|confirm/i);
      for (const { evidence } of checks) {
        if (evidence) expect(r.args.text ?? texts.get(home.address)).toContain(evidence.replace(/^…|…$/g, ""));
      }
    }
  }, 60_000);
});
