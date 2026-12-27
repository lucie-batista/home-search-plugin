# Home search plugin for ChatGPT: design

Status: building. Items marked **(verify)** are assumptions to test before relying on them. Data findings are from tests on 2026-12-27.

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
| HOA fee | RentCast listing | Sales |
| Year built, days on market | RentCast listing | Where available |
| Drive, bike, walk time | Routing API | Both |
| Near a park, grocery, transit stop; distance from major roads | OpenStreetMap | Both |
| Flood zone | FEMA flood maps (verify) | Both |
| Pets, parking, laundry, interior, condition | Listing description where we have one, otherwise unknown | Both |

Out of v1: accounts, saved searches, alerts, mortgage math, school ratings.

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
| "4 bedrooms, $1,200" in Manhattan: one room listed as the whole home | Under $450 a bedroom with 3 or more bedrooms, treat the price as unknown and say why |
| Rentals whose link is a for-sale page | Drop them |
| Sales marked active and seen today, but listed a median of 753 days ago in New York | Ask for sales from the last 180 days and rentals from the last 90, and say so. Include older ones only if nothing else fits, flagged and ranked lower |
| "Pets: small dogs" and "laundry hookup" read as a plain yes | Show the limit instead of yes; hookups alone are unknown |
| A quarter of Austin sales are empty land | Drop land |
| 1 of 500 New York rentals was a two-bedroom under $3,000 | Send filters to the source instead of filtering afterwards |

## Known data limits

RentCast listings have no photos, description, amenities or listing URL. For those:

- Cards lead with a map and verified facts, not photos.
- "Check this listing": the user pastes a description, ChatGPT extracts pet, parking and laundry facts, and the card labels them "from text you provided".
- Each card shows the listing date, so staleness is visible.
- Transit travel time has no chosen free source. v1 reports distance to a transit stop. **(verify options)**

## Architecture

```
ChatGPT ── parses language into a typed tool call
   │
MCP server (TypeScript, Cloudflare Workers)
   ├─ search: ListingProvider → cache → dedupe → hard filters
   ├─ enrich: commute, places, roads, flood (top candidates only)
   └─ rank: score, explain, suggest relaxations
   │
UI in ChatGPT: cards, map, comparison
```

**No LLM inside the server.** ChatGPT already turns language into a schema. The server stays deterministic, testable and free to run.

### Tools

- `search_homes(location, mode, must_haves, nice_to_haves)`
- `get_home(id)`
- `compare_homes(ids)`

Every criterion result has the shape `{status: pass | fail | unknown, value, source, checkedAt}`.

## Key decisions

| Decision | Choice | Why |
|---|---|---|
| Missing data for a must-have | Keep the home, mark unknown, rank below passes | Hiding it loses real options |
| Ranking | Fewest doubts (unknown must-haves, or a listing old enough to be gone), then nice-to-haves, then newest | Explainable without a made-up score |
| Duplicates | Normalized address plus unit; keep the newest record | Same address with different units is not a duplicate |
| Any other criterion | ChatGPT sends the words to look for; the server searches the listing text and quotes what it finds. No mention means unknown, not fail | Covers criteria we did not plan for, with evidence |
| Access | A long random code in the URL. Without it every path is 404 | Protects the request limit and respects the data licence. A launch would use OAuth and a display licence |
| Request limits and cache | One SQLite Durable Object | Its counter is atomic. KV is eventually consistent, so two searches could both pass the last slot |
| Enrichment cost | Filter first, enrich the top 20 | Stays inside free rate limits |
| Fair housing | No filtering or ranking on protected traits or proxies for them | Legal and ethical requirement; offer amenity and commute criteria instead |

## Free-tier budget

- RentCast: a hard stop at 45 requests, 10 for development and 35 for the server. Requests are counted before they are sent, so failures count as spent. The counts never reset by themselves.
- HousingFeed: 30 listings per search. Apify pauses when the free usage runs out.
- Cache listing responses and develop against saved fixtures, so tests use no quota.
- Demo cities are New York and Austin, chosen and cached ahead of the reviewer's visit. Other cities work while quota lasts, and the plugin says so when it runs out.
- Routing and map services have their own rate limits and usage rules. **(verify)**

## Quality

- Unit tests for filtering, dedupe, ranking and relaxation.
- An eval set of about 20 natural-language requests, checking the tool arguments ChatGPT sends and the answer it gives.
- Failure cases: provider down, quota spent, ambiguous city, zero results.

## Milestones

Each is one or more small commits.

1. Repo, this document, CI running type checks and tests
2. Spike: one real listing shown inside ChatGPT, deployed
3. Listing provider, cache, quota guard, fixtures
4. Hard filters, dedupe, ranking
5. Enrichment, one source at a time
6. Cards, map, comparison
7. Zero-result relaxation and error states
8. Evals, README, demo video

## Open questions

- Does the free routing tier cover the commute cases we want to show?
