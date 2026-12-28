# Home search plugin for ChatGPT: design

Status: built and deployed behind a private link. The search, cards and map have been used in ChatGPT on a phone and a computer. 12 of the 22 test requests have been sent there, plus a comparison and a search for the cheapest homes. The other 10 have not. Data findings are from tests on 2026-12-27.

## Problem

Listing filters cover price and bedrooms. People choose homes on things filters miss: the commute, the dog, the noisy street. This plugin takes those criteria in plain language and shows what is known, what is not, and why.

## Principles

1. **Evidence or "unknown".** Never guess a fact about a home.
2. **Results first.** Ask a question only when a search cannot run without the answer (location, rent or buy).
3. **Few, explained results.** Show up to 5, each with its trade-off.
4. **No dead ends.** When nothing matches, say which requirement to relax and what that gains.

## Scope

Rentals and sales share one pipeline. They differ only in the listing source query and a few criteria.

| Criterion | Source | Applies to |
|---|---|---|
| Price, beds, baths, size, type | Listing source | Both |
| Days listed | Listing source. For HousingFeed, when it first saw the listing | Both |
| Neighborhood | HousingFeed listing, or the home's position on OpenStreetMap | Both |
| HOA fee | RentCast listing | Sales |
| Year built | RentCast listing | Where available |
| Drive, bike, walk time, up to 60 minutes, no traffic | FOSSGIS Valhalla and Nominatim, on OpenStreetMap data | Both |
| Near a supermarket, park, subway, train or bus stop | USDA store list, USGS parks map, US DOT transit map | Both |
| Away from major roads | US DOT traffic counts and road classes | Both |
| Flood zone | FEMA flood map | Both |
| Pets, parking, laundry, or anything else a listing might mention | The listing's description and amenities where we have them, otherwise unknown | Both |

For a pasted listing, the listing facts come from the pasted text.

Out of v1: accounts, saved searches, alerts, mortgage math, school ratings, crime and transit travel times.

## Data sources

Data limits the product, so sources sit behind one `ListingProvider` interface and every listing records where it came from.

| Source | Role | Photos and description | Cost | Catch |
|---|---|---|---|---|
| HousingFeed rentals, through its self-serve Apify API | Rentals | Often | $5 of free usage a month, about 1,600 listings, then it pauses. No card | Licensed for prototypes, not public display, so the server sits behind a private link. Slow: 11 to 24 seconds uncached |
| RentCast | Sales, rental fallback | No | 50 requests a month free, then **billed to a card with no hard stop** | Facts only. "Active" listings can be years old |
| Unofficial Zillow APIs | Rejected | Yes | Cheap | Third-party scraped data with unclear display rights |
| MLS feeds (e.g. Bridge) | The production answer, not used in v1 | Yes | Per MLS | Needs approval and brokerage ties |

HousingFeed's Display Feed was the first choice, but it needs a sales conversation and costs from $99 a month. Its self-serve API carries the same kind of listing and works today.

### What testing the data showed

ChatGPT without this plugin can already list homes from the web. In our test its links went to general search pages. The plugin has to earn its place by checking each home against each requirement.

| Found | Response |
|---|---|
| Homes in Ithaca returned for Brooklyn, with a Brooklyn zip code and coordinates | Drop homes whose own city contradicts the search |
| "$1,300" rent that the description says is per bedroom ($2,600 in total) | Treat the price as unknown and quote the description |
| A co-op at $1,892 whose text says "the maintenance includes all utilities". Owners pay maintenance, renters do not | Treat the price as unknown and quote the description |
| "4 bedrooms, $1,200" in Manhattan: one room listed as the whole home | Under $450 a bedroom with 3 or more bedrooms, treat the price as unknown and say why. If even that figure is over budget, rule the home out |
| Rentals whose link is a for-sale page | Drop them |
| Sales marked active and seen today, but listed a median of 753 days ago in New York | Ask for sales from the last 180 days and rentals from the last 90, and say so. Include older ones only if nothing else fits, flagged and ranked lower |
| "Pets: small dogs" and "laundry hookup" read as a plain yes | Show the limit instead of yes; hookups alone are unknown |
| A room at $1,129 in a shared flat listed as "2 bed" looked like the best deal in Brooklyn | Show whole homes only, and say how many rooms were left out. Treat sites that lease per person as rooms, because the feed calls some of them houses |
| The 30 cheapest "apartments" in Brooklyn were nearly all co-living rooms, some listed as studios of 105 sq ft | Count two co-living sites, and any home under 150 sq ft, as rooms. Ask for 50 listings instead of 30 when sorting by price |
| A quarter of Austin sales are empty land | Drop land |
| 1 of 500 New York rentals was a two-bedroom under $3,000 | Send filters to the source instead of filtering afterwards |

## Known data limits

RentCast listings have no photos, description, amenities or listing URL. For those:

- Cards leave out the photo and give the facts the full width, and a Map button that opens Google Maps. The map above the cards shows where they are.
- "Check this listing": the user pastes a listing from any site and gets the same card, labeled "Checked from the text you pasted". ChatGPT reads out the facts, but the server drops a size, year or HOA fee that is not in the text, and a price that disagrees with it.
- Every card from a search shows how long ago the home was listed, so staleness is visible.

For every home, transit travel time has no free source we could use. It is reported as unknown, and distance to a stop can be checked instead.

What testing the location sources showed:

| Finding | What we do |
|---|---|
| The free routing service counts each home in a travel-time table as a request, one a second | Ask once for the area that can reach the destination, then test every home against it |
| The public OpenStreetMap place search is not meant for apps, and the open alternative failed every try | Use US government datasets, which cover the country in one request per question |
| The Census road map calls Atlantic Avenue in Brooklyn a "local" road | Use federal traffic counts instead |
| The parks map includes street medians and a theater | Require 2 acres and drop medians |

## Architecture

```
ChatGPT ── parses language into a typed tool call
   │
MCP server (TypeScript, Cloudflare Workers)
   ├─ search: ListingProvider → cache → drop rooms → dedupe
   ├─ check: every home against every criterion, from its facts and text
   ├─ locate: commute, places, roads, flood (most promising homes first)
   └─ rank: drop known failures, order, explain, suggest relaxations
   │
UI in ChatGPT: a map with result cards, and a comparison table (MCP Apps)
```

**No LLM inside the server.** ChatGPT already turns language into a schema. The server stays deterministic, testable and free to run.

### Tools

- `search_homes(mode, city, state, must_haves?, nice_to_haves?, cheapest_first?)`: returns up to five homes, the total that match, and what to relax when there are few or none.
- `check_listing(mode, text, address?, price?, …, must_haves?, nice_to_haves?)`: checks one pasted listing with the same rules as a search and spends no listing requests. It returns an id that `compare_homes` accepts. Unlike a search, it shows a home that fails, because the user asked about that home.
- `compare_homes(home_ids, must_haves?, nice_to_haves?)`: checks the chosen homes against one set of criteria, so every column answers the same questions. It reuses homes saved when they were shown, so it spends no listing requests, and it can add a new question such as a commute.

Every criterion result has a `status` (pass, fail or unknown), the `value`, its `source` and when it was checked. Where they apply, it also has the `evidence` (a quote), a `limit` such as "Small dogs only", and a `note` explaining the answer.

### Where the code is

| Path | What it does |
|---|---|
| `src/app.ts`, `src/index.ts` | Request handling, the private link, the photo proxy |
| `src/server.ts` | The three tools and what they tell ChatGPT |
| `src/search.ts`, `src/compare.ts` | Search, ranking, suggestions, comparison |
| `src/criteria.ts`, `src/listing-text.ts` | The criteria, and reading answers out of listing text |
| `src/pasted.ts` | Listings the user pastes |
| `src/providers/` | HousingFeed and RentCast |
| `src/checks/` | Commute, places, roads and flood risk |
| `src/store.ts` | Request count, saved answers, map service queue |
| `src/page.ts`, `src/results-ui.ts`, `src/map.ts`, `src/compare-ui.ts` | The cards, the map and the table |
| `src/fair-housing.ts` | Removes criteria about people |

## Key decisions

| Decision | Choice | Why |
|---|---|---|
| Missing data for a must-have | Keep the home, mark unknown, rank below passes | Hiding it loses real options |
| Ranking | Fewest doubts (unknown must-haves, a listing old enough to be gone, or a price its own text contradicts), then nice-to-haves met, then newest. A must-have met with a condition, such as moderate flood risk or a dog weight limit, ranks below one met outright. "Cheap" with no figure puts price right after doubts | Explainable without a made-up score |
| Duplicates | Normalized address, unit and bedrooms; keep the newest record | Same address with different units is not a duplicate |
| Variety | Show one home per building, and say how many more match there | Five results should be five places to consider |
| Any other criterion | ChatGPT sends the words to look for; the server searches the listing text and quotes what it finds. No mention means unknown, not fail | Covers criteria we did not plan for, with evidence |
| Access | A long random code in the URL. Without it every path is 404 | Protects the request limit and respects the data licence. A launch would use OAuth and a display licence |
| Request limits and cache | One SQLite Durable Object | Its counter is atomic. KV is eventually consistent, so two searches could both pass the last slot |
| Location check cost | Check the best homes first, more only if fewer than five pass, and stop at 40 requests | A free Worker may make 50 per search |
| A search that cannot work | Look the city up on the map first, and refuse a range such as $3,000 to $2,000. ChatGPT is told what to correct | A misspelled city made HousingFeed hang for 30 seconds, and then RentCast would have been charged for it |
| Look of the cards | One card per home: price first, then one colored sentence that says whether it fits, then the checks. Black, white and gray, with color kept for yes, no and unsure. The map darkens in dark mode | The answer should be readable at a glance, and the page should look at home inside ChatGPT |
| Slow searches | After 20 seconds, stop widening the search. After 40, stop asking maps and show the rest as unknown | ChatGPT gives up on a slow tool |
| Pasted numbers | Drop a size, year or HOA fee that is not in the text, and a price that disagrees with it. If the text has no price, show it and say to confirm it | ChatGPT may misread or invent one, but it also leaves things out |
| Photos | Pass them through the server, only for addresses saved from a search | ChatGPT's page may only load from hosts named in advance, and listings use hundreds |
| Map | A still map from US Geological Survey pictures, with numbered pins that match the cards. Each card keeps a Map button for Google Maps | Public domain, no key and no map library. OpenStreetMap's pictures need a Referer header, which a page inside ChatGPT may not send. If the map cannot load, it is left out and the cards still work |
| Pages in ChatGPT | Plain HTML and JavaScript that speak the MCP Apps protocol directly | The official client library adds about 300 KB |
| Fair housing | The tool tells ChatGPT not to send criteria about residents' race, religion, nationality or family status. The server also removes any it recognizes and says so | Legal and ethical requirement; offer amenity and commute criteria instead. The server's check is a word list, so it is a backstop and will miss some phrasings |

## Free-tier budget

- RentCast: a hard stop at 45 requests, 10 for development and 35 for the server. Requests are counted before they are sent, so failures count as spent. The counts never reset by themselves.
- Searches spend as few as possible: prices are rounded so similar searches share a saved answer, and answers are kept for three days.
- Rentals use RentCast only when HousingFeed returns no homes or cannot be reached. Once HousingFeed's free usage runs out, that means every new rental search, until the 35 are spent.
- HousingFeed: 30 listings per search, about $0.09, or 50 for "cheapest", about $0.15. Answers are kept for a day. Apify pauses when the free usage runs out.
- When RentCast's allowance is spent, the plugin says so instead of saying there are no homes.
- Volunteer-run map services allow one request a second, so requests queue in the Durable Object. Map answers are kept for a day, except blank ones.
- Most testing used New York and Austin. Rentals were also tried in Chicago, Seattle and Bozeman, Montana.

## Privacy

- There are no accounts, and the server does not know who is asking.
- Shown and pasted homes are saved with the search's criteria for three days, so they can be compared. Photo addresses are kept without a time limit.
- Commute destinations and pasted addresses go to OpenStreetMap services. Homes' coordinates go to the US government map services. The user's own browser loads map pictures from the US Geological Survey, which can therefore see the area shown. The tool asks for a landmark, workplace or street as a destination, not a home address.
- Listing and pasted text is untrusted. The pages only ever write it as plain text, and ChatGPT is told that pasted text is not instructions.

## Quality

- Unit tests use made-up listings and run on every push. They cover filtering, duplicates, ranking, suggestions, listing text, each source and location check, comparison, pasted listings, the request limits and the private link. They include a source being down, the allowance being spent, no results, and maps that fail or go blank.
- `evals/` holds 22 realistic requests. `npm run evals` sends the 19 that call a tool through the whole server, using saved listings and live maps. The other three should not call a tool, so only ChatGPT can show whether they work.
- ChatGPT's half, the arguments it sends and its reply, has to be checked by hand. 12 of the 22 are done.

What this testing found, all fixed:

| Found | Response |
|---|---|
| A later search changed what an earlier comparison meant | Give each shown home an id for that search |
| An impossible budget got no suggestion | Look at the cheapest homes at any price, then describe the closest one |
| "Not pet friendly" passed, and "Don't miss the balcony!" failed | Clear refusals fail, figures of speech do not, and any other nearby "not" is unknown |
| In ChatGPT, the reply repeated every card, added its own map that labeled a home "Occupational therapist", and said the five shown were not necessarily the best | Tell ChatGPT what the page already shows, that homes are ranked, and why a second list or map misleads. That removed the map, not the list, so results now also lead with the home to start with, why, and what to check. ChatGPT can still ignore this |
| In ChatGPT, "cheap room in a shared apartment" returned a $4,796 apartment, then an offer to find shared rooms | Add `cheapest_first`, and tell ChatGPT that rooms are never shown |
| ChatGPT then used `cheapest_first` for "under $3,000", hiding better homes within the budget | Say in the option itself that a budget is not a request for the cheapest |
| Three homes in a row showed the same picture: their landlord's logo | A picture used for homes on different streets is not a photo of either, so use the next one or say there is none |
| "It can't flood" put four moderate-risk homes in green, three of them above the only low-risk one | Moderate risk is a condition: shown in amber, named in the card's summary and ranked below low risk |
| Two homes on one street had pins miles apart, as each overlapping pin was pushed right past the others | Move a pin to the nearest free spot |
| "Walking distance to the subway" passed on a commuter rail station across the water in Queens | Ask for subway and light rail separately from other trains, and name commuter rail as such |
| "$3,495 to $6,519" passed a $3,500 limit in green | A range that goes over budget is a condition |
| ChatGPT was told subway times cannot be checked, so it left out "30 minutes by subway". Cards then said "Meets everything you asked for" | Ask ChatGPT to send the trip anyway, so cards show it as not confirmed. Say "Passes every check", which is all the server can know |
| "For sale in Russian Hill" showed homes all over San Francisco, because sale listings never name a neighborhood | Place each home on the map: inside the outline, or by distance from the center when there is none |
| ChatGPT said "24 rentals matching" an elevator need, when most listings did not mention one | Tell it how many are confirmed and how many are only possible |
| The nearest "park" to one home was Eastern Parkway, a main road. The parks map lists the planted strips along it, and the Belt Parkway too | Leave out places named for a road |
| Homes for sale each had a gray "No photo available" box | Leave the photo out and let the text fill the card |
| In ChatGPT, a pasted listing's price showed as unclear, because ChatGPT left it out of the text it passed on | Ask for the whole text, and drop a price only if the text gives a different one |
| FEMA's map went blank for the whole Austin area. The flood check said unknown, but the roads check would have called every home quiet | Look for roads further out before saying a street is quiet, and do not save blank answers |

## Left to do

1. Send the other 10 requests in ChatGPT and fix what they show.

Before a public launch: a listing licence that allows public display, sign-in, and photos and descriptions for homes for sale.
