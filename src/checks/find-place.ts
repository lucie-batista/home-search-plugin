import { z } from "zod";
import type { OpenDataClient } from "./http";

const placesSchema = z.array(z.object({ lat: z.coerce.number(), lon: z.coerce.number(), display_name: z.string() }));

export type FoundPlace = z.infer<typeof placesSchema>[number];

/** Looks up a US address or landmark. Returns null when the map does not know it. */
export async function findPlace(client: OpenDataClient, text: string): Promise<FoundPlace | null> {
  const query = new URLSearchParams({ format: "jsonv2", limit: "1", countrycodes: "us", q: text });
  const places = placesSchema.parse(
    await client.getJson("nominatim", `https://nominatim.openstreetmap.org/search?${query}`),
  );
  return places[0] ?? null;
}
