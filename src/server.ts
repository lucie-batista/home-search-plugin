import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { LocationCheck } from "./checks/check";
import { criteriaSchema } from "./criteria";
import { removeProtected } from "./fair-housing";
import { resultsHtml } from "./results-ui";
import { type Match, searchHomes } from "./search";
import type { Home, ListingProvider, SearchRequest } from "./types";

// ChatGPT may cache a UI resource by URI, so change the version when the UI changes.
export const RESULTS_URI = "ui://homes/results-v5.html";
const UI_MIME_TYPE = "text/html;profile=mcp-app";

export interface Deps {
  providers: ListingProvider[];
  checks: LocationCheck[];
  /** The server's own origin, which photos are served from. */
  origin: string;
  /** Returns an address the results page may load this home's photo from. */
  photoUrl(source: string): Promise<string>;
  now(): Date;
}

const inputSchema = z.object({
  mode: z.enum(["rent", "buy"]),
  city: z.string().trim().min(2).max(60)
    .describe("US city, or a New York borough such as Brooklyn. Use the borough if the user names one, or a neighborhood in it"),
  state: z.string().trim().length(2).toUpperCase().describe("Two-letter state code"),
  must_haves: criteriaSchema.optional().describe("Requirements. Homes known to fail one are left out"),
  nice_to_haves: criteriaSchema.optional().describe("Preferences. These only affect the order"),
});

const criterionSchema = z.object({
  key: z.string(),
  label: z.string(),
  status: z.enum(["pass", "fail", "unknown"]),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  evidence: z.string().nullable(),
  display: z.string().nullable(),
  limit: z.string().nullable(),
  note: z.string().nullable(),
  source: z.string().nullable(),
  checkedAt: z.string(),
});

const outputSchema = z.object({
  mode: z.enum(["rent", "buy"]),
  location: z.string(),
  totalMatches: z.number(),
  complete: z.boolean(),
  homes: z.array(
    z.object({
      id: z.string(),
      address: z.string(),
      neighborhood: z.string().nullable(),
      price: z.number().nullable(),
      priceMax: z.number().nullable(),
      priceCaveat: z.string().nullable(),
      beds: z.number().nullable(),
      baths: z.number().nullable(),
      sqft: z.number().nullable(),
      photoUrl: z.string().nullable(),
      listingUrl: z.string().nullable(),
      mapUrl: z.string(),
      source: z.string(),
      daysListed: z.number().nullable(),
      stale: z.boolean(),
      tradeoff: z.string(),
      moreInBuilding: z.number(),
      mustHaves: z.array(criterionSchema),
      niceToHaves: z.array(criterionSchema),
    }),
  ),
  suggestions: z.array(z.string()),
  notes: z.array(z.string()),
  searched: z.boolean(),
});

export type SearchOutput = z.infer<typeof outputSchema>;

const NYC = /^(new york city|nyc|new york,? ny)$/i;

const httpUrl = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

function mapUrl(home: Home): string {
  const query = /,/.test(home.address) ? home.address : `${home.address}, ${home.city}, ${home.state}`;
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query })}`;
}

async function present({ home, ...match }: Match, deps: Deps): Promise<SearchOutput["homes"][number]> {
  const photo = home.photoUrl?.startsWith("https://") ? await deps.photoUrl(home.photoUrl) : null;
  return {
    id: home.id,
    address: home.address,
    neighborhood: home.neighborhood,
    price: home.price,
    priceMax: home.priceMax,
    priceCaveat: home.priceCaveat,
    beds: home.beds,
    baths: home.baths,
    sqft: home.sqft,
    photoUrl: photo,
    listingUrl: httpUrl(home.listingUrl),
    mapUrl: mapUrl(home),
    source: home.source,
    ...match,
  };
}

/** Tells ChatGPT how to talk about results it can already see in structured form. */
function guidance(output: SearchOutput): string {
  if (!output.searched) {
    return `The search could not run. ${output.notes.join(" ")} Tell the user this plainly. Do not say there are no homes, and do not invent any.`;
  }
  if (!output.homes.length) {
    return [
      `No homes in ${output.location} met every must-have.`,
      output.suggestions.length
        ? `Tell the user which change helps most: ${output.suggestions.join(" ")}`
        : "Suggest relaxing one must-have or trying a nearby city.",
      ...output.notes,
      "Do not invent homes.",
    ].join(" ");
  }
  return [
    `The user can already see ${output.homes.length} of ${output.totalMatches}${output.complete ? "" : " or more"} matching homes as cards with photos, facts, links and maps.`,
    "Reply with two or three plain sentences: which home to look at first and why, the main thing to check, and at most one question that would narrow the search.",
    "Do not add headings, lists, tables, links, images or maps, and do not look these homes up on the web: results for other units in the same building would mislead the user.",
    'Treat "unknown" as unknown: never guess it. Do not add facts that are not in these results.',
    output.suggestions.length ? `There are few matches. Mention: ${output.suggestions.join(" ")}` : "",
    ...output.notes,
  ].filter(Boolean).join(" ");
}

export function createServer(deps: Deps): McpServer {
  const server = new McpServer({ name: "home-search", version: "0.2.0" });

  server.registerResource(
    "search-results",
    RESULTS_URI,
    { title: "Home search results", mimeType: UI_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: RESULTS_URI,
          mimeType: UI_MIME_TYPE,
          text: resultsHtml,
          _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [deps.origin] } } },
        },
      ],
    }),
  );

  server.registerTool(
    "search_homes",
    {
      title: "Search homes",
      description: [
        "Finds US homes to rent or buy and checks each one against the user's criteria, with evidence.",
        "Use it whenever someone is looking for a home, apartment, house or condo, instead of searching the web.",
        "It shows the homes as cards, so follow it with a short comment and not another list.",
        "Ask first only if the location, or whether they want to rent or buy, is missing and cannot be inferred. Otherwise search straight away.",
        "Put firm requirements in must_haves and softer wishes in nice_to_haves. Leave out anything the user did not ask for.",
        "Use `features` for any wish that has no field of its own, with the phrases a listing would use.",
        "Use `commutes` for travel time by car, bike or foot. Driving times ignore traffic: say so when it matters.",
        "Use `nearby` for a supermarket, park, train or bus stop, and `avoid_major_roads` when the user wants quiet: say it covers roads only.",
        "Transit times, schools, crime and other kinds of place cannot be checked: say so if the user asks for them.",
        "Never pass criteria about the race, religion, nationality or family status of residents.",
        "Each search uses a small free allowance, so do not repeat one with the same arguments.",
      ].join(" "),
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
      _meta: {
        ui: { resourceUri: RESULTS_URI },
        "openai/toolInvocation/invoking": "Checking homes against your criteria…",
        "openai/toolInvocation/invoked": "Checked homes",
      },
    },
    async (input) => {
      const must = removeProtected(input.must_haves ?? {});
      const nice = removeProtected(input.nice_to_haves ?? {});
      const request: SearchRequest = {
        mode: input.mode,
        location: { city: NYC.test(input.city) ? "New York" : input.city, state: input.state },
        mustHaves: must.criteria,
        niceToHaves: nice.criteria,
      };
      const outcome = await searchHomes(request, deps.providers, deps.now(), deps.checks);
      const removed = [...must.removed, ...nice.removed];
      const output: SearchOutput = {
        mode: request.mode,
        location: `${request.location.city}, ${request.location.state}`,
        totalMatches: outcome.totalMatches,
        complete: outcome.complete,
        homes: await Promise.all(outcome.matches.map((match) => present(match, deps))),
        suggestions: outcome.suggestions,
        searched: outcome.searched,
        notes: [
          ...outcome.notes,
          ...(removed.length
            ? ["Criteria about who lives in an area were not used, under fair housing rules. Commute or amenities are fine to search on."]
            : []),
        ],
      };
      return { structuredContent: output, content: [{ type: "text", text: guidance(output) }] };
    },
  );

  return server;
}
