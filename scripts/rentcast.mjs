// The only way to call RentCast from this machine:
//   node --env-file=.dev.vars scripts/rentcast.mjs <name> <path?query>
//
// RentCast charges a card for every request past 50 a month and does not stop
// by itself. So each request is recorded in a ledger before it is sent, and
// responses are saved so the same question is never paid for twice.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// 10 for development, leaving 35 for the deployed server: 45 in total. The count
// never resets by itself, because we do not know when RentCast's month starts.
export const LOCAL_LIMIT = 10;

export async function fetchOnce({ name, path, key, dir, fetchFn = fetch }) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error("Name must be lowercase letters, digits and dashes");
  if (!key) throw new Error("RENTCAST_API_KEY is empty");
  mkdirSync(dir, { recursive: true });
  const saved = join(dir, `${name}.json`);
  if (existsSync(saved)) return { cached: true, data: JSON.parse(readFileSync(saved, "utf8")) };

  const ledgerPath = join(dir, "ledger.json");
  const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : [];
  if (!Array.isArray(ledger)) throw new Error("Ledger is damaged; refusing to call RentCast");
  if (ledger.length >= LOCAL_LIMIT) throw new Error(`Local limit of ${LOCAL_LIMIT} RentCast requests reached`);

  // Record first: a crash or timeout must count as spent, never as free.
  ledger.push({ at: new Date().toISOString(), path });
  writeFileSync(`${ledgerPath}.tmp`, JSON.stringify(ledger, null, 2));
  renameSync(`${ledgerPath}.tmp`, ledgerPath);

  const response = await fetchFn(`https://api.rentcast.io/v1/${path}`, {
    headers: { "X-Api-Key": key },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`RentCast HTTP ${response.status}: ${body.slice(0, 300)}`);
  const data = JSON.parse(body);
  writeFileSync(saved, body);
  return { cached: false, used: ledger.length, total: response.headers.get("x-total-count"), data };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name, path] = process.argv.slice(2);
  const { data, ...info } = await fetchOnce({ name, path, key: process.env.RENTCAST_API_KEY, dir: ".data/rentcast" });
  console.log(name, { ...info, records: data.length });
}
