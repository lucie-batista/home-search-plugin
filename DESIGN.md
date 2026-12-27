# Home search plugin for ChatGPT: design

Status: draft. Items marked **(verify)** are assumptions to test before relying on them.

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
| HousingFeed Display Feed | Rentals in the demo cities | Yes | First month free from first public display, then from $99/mo **(verify)** | Rentals only, verified weekly, narrower coverage **(verify for our cities)** |
| RentCast | Sales everywhere, rental fallback | No | 50 requests/mo free, then $0.20 each | Facts only |
| Unofficial Zillow APIs | Rejected | Yes | Cheap | Third-party scraped data with unclear display rights |
| MLS feeds (e.g. Bridge) | The production answer, not used in v1 | Yes | Per MLS | Needs approval and brokerage ties |

Day-one test: for each candidate city, count listings, share with photos and descriptions, and age. If HousingFeed coverage or terms fail, rentals fall back to RentCast.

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
| Ranking | Must-haves passed, then unknowns, then nice-to-haves | Explainable without a made-up score |
| Duplicates | Normalized address plus unit; keep the newest record | Same address with different units is not a duplicate |
| Enrichment cost | Filter first, enrich the top 20 | Stays inside free rate limits |
| Fair housing | No filtering or ranking on protected traits or proxies for them | Legal and ethical requirement; offer amenity and commute criteria instead |

## Free-tier budget

- RentCast: 50 requests a month, then $0.20 each. The server enforces a hard stop at 45.
- Cache listing responses and develop against saved fixtures, so tests use no quota.
- Demo cities are chosen and cached ahead of the reviewer's visit. Other cities work while quota lasts, and the plugin says so when it runs out.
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

- Which two demo cities?
- Does the free routing tier cover the commute cases we want to show?
