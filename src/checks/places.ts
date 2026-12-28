import { z } from "zod";
import type { Criteria, Nearby } from "../criteria";
import type { Home } from "../types";
import type { Fact, Facts, LocationCheck } from "./check";
import { inRing, METERS_PER_MILE, metersToLine, type Point } from "./geometry";
import type { OpenDataClient } from "./http";

export const nearbyKey = (n: Nearby) => `near:${n.place}:${n.max_miles}`;
export const ROADS_KEY = "avoid_major_roads";
/** A highway is heard much further away than a busy street. */
const HIGHWAY_METERS = 300;
const STREET_METERS = 100;
/** Almost any home has a main road this close, so finding none means the map is blank. */
const SOME_ROAD_METERS = 8000;

/** A public ArcGIS layer, the format US agencies publish maps in. */
interface Layer {
  url: string;
  where: string;
  /** The field with the place's name, then any others needed. */
  fields: [string, ...string[]];
}

const PLACES: Record<Nearby["place"], Layer & { source: string }> = {
  grocery: {
    url: "https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0",
    // The other types include corner delis, pharmacies and gas stations.
    where: "Store_Type IN ('Supermarket','Super Store')",
    fields: ["Store_Name"],
    source: "USDA store list",
  },
  park: {
    url: "https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/Manager_Name_PADUS/FeatureServer/0",
    // Without the size and name limits, plazas and the planted strips along roads
    // count as parks: New York's list includes the Belt and Eastern Parkways.
    where: "Pub_Access='OA' AND FeatClass='Fee' AND Des_Tp IN ('LP','LREC','SP','SREC','NP','NRA') AND GIS_Acres>=2"
      + " AND Unit_Nm NOT LIKE '%Malls' AND Unit_Nm NOT LIKE '% Median' AND Unit_Nm NOT LIKE '% Expressway' AND Unit_Nm NOT LIKE '% Boulevard'"
      + " AND Unit_Nm NOT LIKE '% Parkway Extension' AND (Unit_Nm NOT LIKE '% Parkway' OR Unit_Nm LIKE '% Park and Parkway')",
    fields: ["Unit_Nm"],
    source: "USGS parks map",
  },
  subway: {
    url: "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Transit_Map_Stops/FeatureServer/0",
    where: "stop_type IN ('0','1')",
    fields: ["stop_name"],
    source: "US DOT transit map",
  },
  train: {
    url: "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Transit_Map_Stops/FeatureServer/0",
    where: "stop_type IN ('0','1','2')",
    fields: ["stop_name", "stop_type"],
    source: "US DOT transit map",
  },
  bus: {
    url: "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Transit_Map_Stops/FeatureServer/0",
    where: "stop_type='3'",
    fields: ["stop_name"],
    source: "US DOT transit map",
  },
};

/**
 * Classes 1 and 2 are interstates and freeways, and 3 is main city roads,
 * unless they carry little traffic. The count adds busy streets of a lower class.
 * The Census road map was tried first, but it calls streets such as Atlantic
 * Avenue in Brooklyn "local".
 */
const ROADS: Layer = {
  url: "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/HPMS_National_Current/FeatureServer/0",
  where: "F_SYSTEM IN (1,2) OR AADT>=10000 OR (F_SYSTEM=3 AND (AADT IS NULL OR AADT>=5000))",
  fields: ["RouteName", "F_SYSTEM", "AADT"],
};

const point = z.tuple([z.number(), z.number()]).rest(z.number()).transform(([lng, lat]): Point => [lng, lat]);
const answerSchema = z.object({
  features: z.array(
    z.object({
      attributes: z.record(z.string(), z.unknown()),
      geometry: z.union([
        z.object({ x: z.number(), y: z.number() }),
        z.object({ rings: z.array(z.array(point)) }),
        z.object({ paths: z.array(z.array(point)) }),
      ]),
    }),
  ),
  exceededTransferLimit: z.boolean().optional(),
});

interface Place {
  name: string | null;
  attributes: Record<string, unknown>;
  metersFrom(home: Home): number;
}

interface Found {
  places: Place[];
  /** False when the service had more than it returned. */
  complete: boolean;
}

/** Everything in a layer within a distance of any of the homes, in one request. */
async function findNear(client: OpenDataClient, layer: Layer, homes: Home[], meters: number): Promise<Found> {
  const query = new URLSearchParams({
    f: "json",
    where: layer.where,
    geometry: JSON.stringify({
      points: homes.map((h) => [Number(h.lng!.toFixed(5)), Number(h.lat!.toFixed(5))]),
      spatialReference: { wkid: 4326 },
    }),
    geometryType: "esriGeometryMultipoint",
    inSR: "4326",
    outSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    distance: String(Math.ceil(meters)),
    units: "esriSRUnit_Meter",
    outFields: layer.fields.join(","),
    returnGeometry: "true",
    geometryPrecision: "5",
    // Drops detail finer than about 10 meters.
    maxAllowableOffset: "0.0001",
  });
  const answer = answerSchema.parse(await client.getJson(new URL(layer.url).host, `${layer.url}/query?${query}`));
  return {
    complete: !answer.exceededTransferLimit,
    places: answer.features.map(({ attributes, geometry: g }) => {
      const name = attributes[layer.fields[0]];
      return {
        attributes,
        name: typeof name === "string" && name.trim() ? name.trim() : null,
        metersFrom: (home) => {
          if ("x" in g) return metersToLine(home, [[g.x, g.y]]);
          if ("paths" in g) return Math.min(...g.paths.map((path) => metersToLine(home, path)));
          // Holes flip the answer back, so an odd count means inside.
          const inside = g.rings.filter((ring) => inRing(home.lng!, home.lat!, ring)).length % 2 === 1;
          return inside ? 0 : Math.min(...g.rings.map((ring) => metersToLine(home, ring)));
        },
      };
    }),
  };
}

type Near = { place: Place; meters: number };

const nearest = (home: Home, places: Place[]): Near | null =>
  places
    .map((place) => ({ place, meters: place.metersFrom(home) }))
    .reduce<Near | null>((best, p) => (best && best.meters <= p.meters ? best : p), null);

type Answer = Pick<Fact, "status" | "display" | "note">;
const unknown = (note: string): Answer => ({ status: "unknown", display: null, note });

const miles = (meters: number) => {
  const value = meters / METERS_PER_MILE;
  return value < 0.1 ? "Under 0.1 mi" : `${value.toFixed(1)} mi`;
};

/** Runs one question for every home, turning failures and missing locations into unknown. */
async function answer(
  homes: Home[], key: string, source: string, now: Date,
  ask: (located: Home[]) => Promise<(home: Home) => Answer>,
): Promise<Facts> {
  const located = homes.filter((h) => h.lat !== null && h.lng !== null);
  let judge: (home: Home) => Answer = () => unknown("This listing has no map location.");
  if (located.length) {
    try {
      judge = await ask(located);
    } catch (error) {
      console.error(key, error instanceof Error ? error.message : "failed");
      judge = () => unknown(`The ${source} did not respond.`);
    }
  }
  return new Map(
    homes.map((home) => {
      const result = located.includes(home) ? judge(home) : unknown("This listing has no map location.");
      return [home.id, { [key]: { ...result, source: result.display ? source : null, checkedAt: now.toISOString() } }];
    }),
  );
}

export function judgeNearby(home: Home, found: Found, { place, max_miles }: Nearby): Answer {
  const best = nearest(home, found.places);
  if (best && best.meters <= max_miles * METERS_PER_MILE) {
    // Type 2 is any train that is not a subway or light rail.
    const kind = String(best.place.attributes.stop_type) === "2" ? " (commuter or regional rail)" : "";
    return { status: "pass", display: miles(best.meters), note: `${best.place.name ? `To ${best.place.name}${kind}, in` : "In"} a straight line` };
  }
  // Nothing near any home more likely means missing data than an empty city.
  if (!found.places.length || !found.complete) return unknown(`Not enough ${place} data here to say.`);
  return { status: "fail", display: `Over ${max_miles} mi`, note: null };
}

export function judgeRoads(home: Home, found: Found): Answer {
  const isHighway = ({ attributes: a }: Place) => a.F_SYSTEM === 1 || a.F_SYSTEM === 2;
  const highway = nearest(home, found.places.filter(isHighway));
  const street = nearest(home, found.places.filter((p) => !isHighway(p)));
  const loud =
    highway && highway.meters <= HIGHWAY_METERS ? highway : street && street.meters <= STREET_METERS ? street : null;
  if (loud) {
    const feet = Math.max(1, Math.round((loud.meters * 3.281) / 50)) * 50;
    const traffic = loud.place.attributes.AADT;
    return {
      status: "fail",
      display: `${loud === highway ? "Highway" : "Busy road"} about ${feet} ft away`,
      note: typeof traffic === "number" && traffic ? `About ${(Math.round(traffic / 1000) * 1000).toLocaleString("en-US")} vehicles a day` : null,
    };
  }
  if (!found.complete) return unknown("Not enough road data here to say.");
  return { status: "pass", display: "No busy road nearby", note: "Does not cover trains, planes or neighbors" };
}

export function placesCheck(client: OpenDataClient): LocationCheck {
  return {
    // One request covers every home, but more homes than this can overfill the reply.
    maxHomes: 25,
    batches: 3,
    applies: (criteria: Criteria) => !!criteria.nearby?.length || criteria.avoid_major_roads === true,
    async run(homes, criteria, now) {
      const answers = (criteria.nearby ?? []).map((nearby) => {
        const layer = PLACES[nearby.place];
        return answer(homes, nearbyKey(nearby), layer.source, now, async (located) => {
          const found = await findNear(client, layer, located, nearby.max_miles * METERS_PER_MILE);
          return (home) => judgeNearby(home, found, nearby);
        });
      });
      if (criteria.avoid_major_roads) {
        answers.push(answer(homes, ROADS_KEY, "US DOT traffic data", now, async (located) => {
          const found = await findNear(client, ROADS, located, HIGHWAY_METERS);
          if (!found.places.length && !(await findNear(client, ROADS, located.slice(0, 1), SOME_ROAD_METERS)).places.length) {
            return () => unknown("Not enough road data here to say.");
          }
          return (home) => judgeRoads(home, found);
        }));
      }
      const facts: Facts = new Map();
      for (const result of await Promise.all(answers)) {
        for (const [id, fact] of result) facts.set(id, { ...facts.get(id), ...fact });
      }
      return facts;
    },
  };
}
