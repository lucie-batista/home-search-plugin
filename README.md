# Home search for ChatGPT

A ChatGPT plugin that finds US homes to rent or buy from a plain-language request, checks each home against what you asked for, and shows the evidence.

> Find me a 2-bedroom to rent in Brooklyn under $3,200 that allows dogs, within a 40-minute bike ride of Union Square. Laundry would be nice.

Listing sites filter on price and bedrooms. People choose homes on things those filters miss: the commute, the dog, the noisy street. So for every requirement, each home gets one of three answers:

- **Yes**, with a quote from the listing or a measured distance. Conditions are shown, such as "Small dogs only".
- **No**, and a search leaves the home out if it was a must-have.
- **Unknown**, when nobody says. Unknown is never presented as a yes, and never hides a home.

## Try it in ChatGPT

You need the server address, which is sent to you separately. It is private because the listing data is licensed for prototypes, so please do not post it. There is nothing to install and no key to enter.

1. In a browser on a computer, open [chatgpt.com/plugins](https://chatgpt.com/plugins), select the plus button, then **Add custom MCP server**.
2. Name it `Home Search`. Under **Connection**, paste the server address, which ends in `/mcp`.
3. For authentication, choose **No authentication**.
4. Read the warning, accept it, and select **Create as a plugin**. Install the plugin if ChatGPT asks.
5. Start a new chat, type `@`, choose **Home Search**, and send a request.

If you do not see **Add custom MCP server**, your plan or workspace may not allow it. [OpenAI's help page](https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta) lists it for Business, Enterprise and Edu, and a workspace may need an admin to add it.

Good requests to start with, each in a new chat:

| Send this | What to look for |
|---|---|
| Apartment in Brooklyn under $3,500, walking distance to the subway and a supermarket. | The nearest station and store for each home, by name and distance |
| I bike to Union Square every day. 2-bed in Brooklyn, 40 minutes max, up to $3,300. | Bike times, and old listings flagged and ranked lower |
| Find me a 2-bedroom to rent in Brooklyn under $3,200 that allows dogs. Laundry would be nice. | Quotes from listings, and "Not confirmed" when a listing never mentions dogs |
| Find me a home. | It asks what you need instead of guessing |

Then press **Compare** on two cards, or paste a listing's description from any site and ask if it fits. A new search can take up to 25 seconds. A repeat is quick. The free listing allowance is small, about 55 new rental searches a month.

## What it can check

| You ask about | How it is checked |
|---|---|
| Price, bedrooms, bathrooms, size, type, days listed | Listing facts |
| Year built, HOA fee | Listing facts, mostly for sales |
| Neighborhood | The listing, or the home's position on OpenStreetMap when the listing does not say |
| Dogs and cats, including size and breed limits | The listing's own words |
| Anything else a listing might mention: balcony, elevator, parking | Phrases ChatGPT chooses, searched for in the listing and quoted |
| Commute by car, bike or foot, up to 60 minutes | OpenStreetMap routing, without traffic |
| Near a supermarket, park, subway, train or bus stop | USDA, USGS and US DOT maps, in a straight line |
| Away from busy roads | US DOT traffic counts |
| Outside high-risk flood zones | FEMA flood map |

It does not check transit times, schools or crime, and says so. It is built not to search on who lives in an area, under fair housing rules. It shows whole homes only, never rooms in shared homes.

## Three tools

- **`search_homes`** shows up to five homes as cards, one per building, best first, each with its main trade-off. A map above them has a numbered pin for each. If nothing fits, it says which requirement to relax and what that gains. It can put the cheapest first, but only when asked to.
- **`check_listing`** checks a listing you paste from any site against the same requirements, quoting its text. A size, year or HOA fee is shown only if that number really is in the text. So is a price, unless the text gives none, and then the card says to confirm it.
- **`compare_homes`** puts two to four homes from either tool side by side. It can answer a new question about them, such as a different commute, without another search.

## How it works

```
ChatGPT ── turns the request into typed arguments
   │
MCP server (TypeScript on Cloudflare Workers)
   ├─ listings   HousingFeed for rentals, RentCast for sales and as a backup
   ├─ clean up   drop duplicates, wrong cities, land and shared rooms
   ├─ check      each home against each requirement, with evidence
   ├─ locate     commute, places, roads and flood risk, best homes first
   └─ rank       fewest doubts, then fewest conditions, then nice-to-haves, then newest
   │
Map, cards and comparison table, shown inside ChatGPT (MCP Apps)
```

There is no language model in the server. ChatGPT already understands the request, so the server stays predictable, testable and free to run.

[DESIGN.md](DESIGN.md) explains the decisions and what testing real data changed. A few examples:

- The cheapest "two-bedroom" in Brooklyn was one bed in a shared room.
- The Census road map calls Atlantic Avenue a "local" road, so homes beside it looked quiet. Traffic counts fixed that.
- The free routing service counts every home as a request. Asking once for the whole area that can reach the destination checks them all.

## Run it

Needs Node 22 or later.

```bash
npm install
npm run typecheck
npm test
```

Tests use made-up listings and never contact a listing source. They run on every push.

To run the server, create `.dev.vars` with your own values, then use `npm run dev`:

```
ACCESS_CODE=any-long-random-text
APIFY_TOKEN=...
RENTCAST_API_KEY=...
```

The server answers at `http://localhost:8787/<ACCESS_CODE>/mcp`. Every other address returns 404. A local server never calls RentCast, because only `npm run deploy` sets its request limit.

To deploy, store the same three values with `npx wrangler secret put <NAME>`, run `npm run deploy`, and add `https://<your-worker>/<ACCESS_CODE>/mcp` to ChatGPT as a custom MCP server with no authentication. Treat that address like a password.

## Staying free

HousingFeed's free usage covers about 55 new rental searches a month, then pauses. The maps are free. RentCast gives 50 free requests a month and then charges a card, with no stop of its own. The server counts each request before sending it and stops for good at 35, with 10 more kept for development. Answers are saved for three days, and similar budgets share one. Rentals use RentCast only when HousingFeed returns no homes or cannot be reached.

## Testing real requests

[evals/requests.json](evals/requests.json) holds 22 realistic requests, the arguments we expect, and what a good reply does. They include an impossible budget, an accessibility need, a request for a religious neighborhood, a pasted listing, and three that should not call a tool at all.

- `npm run evals` sends the 19 that call a tool through the whole server, on listings saved earlier and with live map services. It checks that no shown home fails a must-have, that every quote really is in the listing, and that no search is a dead end. The saved listings are licensed data, so they are not in this repository, and the command skips without them.
- Whether ChatGPT chooses those arguments and replies well can only be checked in ChatGPT, by sending the 22 requests by hand. **That is partly done: 12 of the 22, plus a comparison and a search for the cheapest homes.** The first request showed the cards and map correctly on a phone, but the reply repeated them. Tighter instructions removed its extra map and photos but not its list, so each result now leads with what a good reply says. The 12 cover renting, buying, bike times, nearby places, flood risk, a pasted listing, an impossible budget, a subway commute, a bare link, an accessibility need, a vague request and two it should turn down. What they showed was fixed.

## Known limits

- For many neighborhoods the map has only a center point. Homes within half a mile pass with a note to confirm, homes over 1.5 miles away are left out, and the rest are unknown.
- Distances to places are straight lines, so a station across a river can look close.
- It searches one city or New York borough at a time, not a region or a zip code. Most testing used New York and Austin. Chicago, Seattle and Bozeman also worked for rentals.
- RentCast has no photos, descriptions or listing links, so homes for sale show only facts and their place on the map. Pasting the listing's description into `check_listing` fills the gap.
- The server asks HousingFeed for at most 30 rentals per search, or 50 when sorting by price. Counts show "+" when there may be more.
- A slow search stops early and shows what it could not check as unknown.
- The map is a still picture. Each card's Map button opens Google Maps for moving around or directions.
- Government maps sometimes go blank for a whole county. Those checks then say unknown.
- For a pasted listing, ChatGPT reads the bedrooms and bathrooms, and the server does not double-check them.
- The server's fair housing check is a word list, a backstop to ChatGPT's own judgment. It will miss some phrasings.
- Shown and pasted homes are saved for three days so they can be compared. Commute destinations and pasted addresses are sent to OpenStreetMap services, and homes' coordinates to US government map services. The results page loads its map pictures from the US Geological Survey.
- Listings can be out of date. Old ones are flagged and ranked lower.
- A shared room with no description and no room label could still appear.
- The listing data is licensed for prototypes, so the server sits behind a private address. A launch would need a display licence and sign-in.
