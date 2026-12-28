import { z } from "zod";
import type { Home } from "../types";
import type { Fact, Facts, LocationCheck } from "./check";
import type { OpenDataClient } from "./http";

export const FLOOD_KEY = "avoid_flood_zone";

const zonesSchema = z.object({
  features: z.array(
    z.object({
      attributes: z.object({
        FLD_ZONE: z.string().nullable(),
        ZONE_SUBTY: z.string().nullable(),
        SFHA_TF: z.string().nullable(),
      }),
    }),
  ),
});

type Zone = z.infer<typeof zonesSchema>["features"][number]["attributes"];

/** FEMA calls an area high risk when it has at least a 1% chance of flooding each year. */
export function readZones(zones: Zone[]): Pick<Fact, "status" | "display" | "note" | "limit"> {
  const high = zones.find((z) => z.SFHA_TF === "T");
  if (high) {
    return { status: "fail", display: "High risk", note: `FEMA zone ${high.FLD_ZONE}: at least a 1% chance of flooding each year.` };
  }
  if (!zones.length) return { status: "unknown", display: null, note: "FEMA's map shows nothing for this address right now." };
  const mapped = zones.filter((z) => z.FLD_ZONE === "X");
  if (mapped.length < zones.length) {
    return { status: "unknown", display: null, note: "FEMA has not rated flood risk here." };
  }
  if (mapped.some((z) => /0\.2 PCT|LEVEE|1 PCT/i.test(z.ZONE_SUBTY ?? ""))) {
    return {
      status: "pass", display: "Moderate risk", limit: "Moderate flood risk",
      note: "Outside FEMA's high-risk zone, but some flooding is possible.",
    };
  }
  return { status: "pass", display: "Low risk", note: null };
}

/** Looks up each home's point on FEMA's flood map. */
export function floodCheck(client: OpenDataClient): LocationCheck {
  async function one(home: Home): Promise<Pick<Fact, "status" | "display" | "note" | "limit">> {
    if (home.lat === null || home.lng === null) {
      return { status: "unknown", display: null, note: "This listing has no map location." };
    }
    try {
      const query = new URLSearchParams({
        f: "json",
        geometry: `${home.lng.toFixed(5)},${home.lat.toFixed(5)}`,
        geometryType: "esriGeometryPoint",
        inSR: "4326",
        spatialRel: "esriSpatialRelIntersects",
        outFields: "FLD_ZONE,ZONE_SUBTY,SFHA_TF",
        returnGeometry: "false",
      });
      const url = `https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query?${query}`;
      return readZones(zonesSchema.parse(await client.getJson("fema", url)).features.map((f) => f.attributes));
    } catch (error) {
      console.error("flood", error instanceof Error ? error.message : "failed");
      return { status: "unknown", display: null, note: "FEMA's flood map did not respond." };
    }
  }

  return {
    // One request per home, and a free Worker may make 50 per search.
    maxHomes: 12,
    batches: 2,
    applies: (criteria) => criteria.avoid_flood_zone === true,
    async run(homes, _criteria, now): Promise<Facts> {
      const facts: Facts = new Map();
      await Promise.all(
        homes.map(async (home) => {
          const fact = await one(home);
          facts.set(home.id, {
            [FLOOD_KEY]: { ...fact, source: fact.display ? "FEMA flood map" : null, checkedAt: now.toISOString() },
          });
        }),
      );
      return facts;
    },
  };
}
