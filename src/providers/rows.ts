import type { z } from "zod";

/** Fetches JSON for a request, usually from a cache. */
export type LoadJson = (key: string, load: () => Promise<unknown>) => Promise<unknown>;

/** Keeps the rows that match, so one malformed listing cannot break a search. */
export function parseRows<T>(source: string, schema: z.ZodType<T>, data: unknown): T[] {
  if (!Array.isArray(data)) throw new Error(`${source} did not return a list`);
  const rows = data.flatMap((row) => {
    const parsed = schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  if (rows.length < data.length) console.warn(`${source}: skipped ${data.length - rows.length} malformed listings`);
  // Every row failing means the source changed its format, which is not "no homes".
  if (data.length && !rows.length) throw new Error(`${source} returned an unknown format`);
  return rows;
}
