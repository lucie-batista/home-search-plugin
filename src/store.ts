import { DurableObject } from "cloudflare:workers";

const DAY_MS = 24 * 60 * 60 * 1000;
/** RentCast answers are kept longer, because its free requests are few, and shown homes so they can be compared later. */
const cacheMs = (key: string) => (/^(rentcast|home):/.test(key) ? 3 * DAY_MS : DAY_MS);
const LONGEST_CACHE_MS = 3 * DAY_MS;

/**
 * One object holds the request count, cached answers and photo addresses. A
 * Durable Object handles one operation at a time, so two searches can never
 * both take the last RentCast request.
 */
export class Store extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, url TEXT NOT NULL);
    `);
  }

  /** Records a RentCast request before it is sent. Never resets by itself. */
  reserveRentCast(limit: number): boolean {
    const { n } = this.ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM requests").one();
    if (!(n < limit)) return false;
    this.ctx.storage.sql.exec("INSERT INTO requests (at) VALUES (?)", Date.now());
    return true;
  }

  readCache(key: string): string | null {
    const row = this.ctx.storage.sql
      .exec<{ body: string }>("SELECT body FROM cache WHERE key = ? AND at > ?", key, Date.now() - cacheMs(key))
      .toArray()[0];
    return row?.body ?? null;
  }

  writeCache(key: string, body: string): void {
    this.ctx.storage.sql.exec("DELETE FROM cache WHERE at <= ?", Date.now() - LONGEST_CACHE_MS);
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO cache (key, body, at) VALUES (?, ?, ?)", key, body, Date.now());
  }

  private nextTurn = new Map<string, number>();

  /**
   * Milliseconds to wait before calling a service that allows one request a
   * second, or null if too many are already waiting.
   */
  takeTurn(service: string): number | null {
    const now = Date.now();
    const turn = Math.max(now, this.nextTurn.get(service) ?? 0);
    if (turn - now > 5000) return null;
    this.nextTurn.set(service, turn + 1100);
    return turn - now;
  }

  savePhoto(id: string, url: string): void {
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO photos (id, url) VALUES (?, ?)", id, url);
  }

  photo(id: string): string | null {
    return this.ctx.storage.sql.exec<{ url: string }>("SELECT url FROM photos WHERE id = ?", id).toArray()[0]?.url ?? null;
  }
}
