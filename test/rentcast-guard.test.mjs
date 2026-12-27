import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { fetchOnce, LOCAL_LIMIT } from "../scripts/rentcast.mjs";

// A fake fetch throughout: these tests can never reach RentCast.
let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rentcast-"));
});
const ok = () => vi.fn(async () => new Response("[]"));
const call = (name, fetchFn) => fetchOnce({ name, path: "x", key: "test", dir, fetchFn });

test("stops at the limit without sending a request", async () => {
  const fetchFn = ok();
  for (let i = 0; i < LOCAL_LIMIT; i++) await call(`q${i}`, fetchFn);
  await expect(call("one-more", fetchFn)).rejects.toThrow("limit");
  expect(fetchFn).toHaveBeenCalledTimes(LOCAL_LIMIT);
});

test("a saved answer is reused instead of paid for again", async () => {
  const fetchFn = ok();
  await call("same", fetchFn);
  expect(await call("same", fetchFn)).toMatchObject({ cached: true });
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test("a failed request still counts", async () => {
  await expect(call("down", vi.fn(async () => { throw new Error("timeout"); }))).rejects.toThrow("timeout");
  expect(JSON.parse(readFileSync(join(dir, "ledger.json"), "utf8"))).toHaveLength(1);
});

test("a damaged ledger blocks requests", async () => {
  writeFileSync(join(dir, "ledger.json"), "{oops");
  const fetchFn = ok();
  await expect(call("q", fetchFn)).rejects.toThrow();
  expect(fetchFn).not.toHaveBeenCalled();
});
