import { mapScript, mapStyles } from "./map";
import { page } from "./page";

/** The search results: one card per home. */
export const resultsHtml = page({
  title: "Homes",
  loading: "Checking homes against your criteria…",
  failure: "The search could not be completed. Try again in a moment.",
  styles: `${mapStyles}
  .count { margin-top: 2px; }
  article { margin-top: 12px; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; display: grid; }
  article:has(.photo) { grid-template-columns: 210px 1fr; }
  /* Fills the card's height without setting it. */
  article .photo { height: 0; min-height: 100%; }
  .body { padding: 16px 18px; min-width: 0; }
  .price { font-weight: 700; font-size: 1.3rem; line-height: 1.25; margin: 0; }
  .per { font-size: .9rem; font-weight: 400; color: var(--muted); }
  article h2 { margin-top: 6px; overflow-wrap: anywhere; }
  .verdict { margin-top: 12px; font-weight: 600; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .chip { font-size: .85rem; border-radius: 999px; padding: 3px 11px; background: var(--fill); }
  .chip::before { content: "✓"; margin-right: 6px; color: var(--pass); font-weight: 700; }
  ul { list-style: none; margin: 10px 0 0; padding: 0; }
  li { display: grid; grid-template-columns: 1fr auto; gap: 0 16px; padding: 8px 0; border-top: 1px solid var(--line); }
  li > :nth-child(2) { font-weight: 600; text-align: right; }
  .quote { grid-column: 1 / -1; font-size: .85rem; color: var(--muted); overflow-wrap: anywhere; }
  .more { margin-top: 16px; border-radius: 14px; background: var(--fill); padding: 14px 18px; }
  .more li { display: block; border: 0; padding: 2px 0; }
  .more ul { margin-top: 4px; }
  .foot { margin-top: 12px; }
  @media (max-width: 520px) {
    article:has(.photo) { grid-template-columns: 1fr; }
    article .photo { height: 190px; min-height: 0; }
    .body { padding: 14px; }
  }
`,
  script: `${mapScript}
  function listedText(home) {
    if (home.daysListed === null) return "Listing date unknown";
    if (home.daysListed === 0) return "Listed today";
    return "Listed " + home.daysListed.toLocaleString("en-US") + (home.daysListed === 1 ? " day ago" : " days ago");
  }

  const TYPES = { apartment: "Apartment", house: "House", condo: "Condo", townhouse: "Townhouse", multi_family: "Multi-family", manufactured: "Manufactured home" };

  /** Green only if every must-have is met outright. */
  function verdict(home) {
    if (home.mustHaves.some((c) => c.status === "fail")) return "fail";
    return home.stale || home.priceCaveat || home.mustHaves.some((c) => c.status === "unknown" || c.limit) ? "unknown" : "pass";
  }

  /** Homes picked to compare, in the order they were picked. */
  let picked = [];
  let refreshers = [];

  function addCompare(actions, home) {
    // Only offered if ChatGPT accepts messages from this page.
    if (!host.message) return;
    const toggle = add(actions, "button", "Compare");
    toggle.type = "button";
    const go = add(actions, "button", "", "primary");
    go.type = "button";
    const refresh = () => {
      const on = picked.includes(home);
      toggle.setAttribute("aria-pressed", String(on));
      toggle.setAttribute("aria-label", "Pick " + home.address + " to compare");
      toggle.textContent = on ? "✓ Picked" : "Compare";
      toggle.disabled = !on && picked.length >= 4;
      go.hidden = !on || picked.length < 2;
      go.textContent = "Compare " + picked.length + " homes";
    };
    toggle.addEventListener("click", () => {
      picked = picked.includes(home) ? picked.filter((h) => h !== home) : [...picked, home];
      refreshers.forEach((f) => f());
    });
    go.addEventListener("click", () => send({
      id: nextId++, method: "ui/message",
      params: { role: "user", content: [{ type: "text", text: "Compare these side by side: " + picked.map((h) => h.address).join("; ") }] },
    }));
    refreshers.push(refresh);
    refresh();
  }

  function renderHome(home, mode, number) {
    const card = add(root, "article");
    addPhoto(card, home);
    const body = add(card, "div", "", "body");
    const price = add(body, "p", home.price === null ? "Price unclear" : usd(home.price) + (home.priceMax ? " to " + usd(home.priceMax) : ""), "price");
    if (home.price !== null && mode === "rent") add(price, "span", " a month", "per");
    const heading = add(body, "h2", home.address);
    if (number) heading.prepend(Object.assign(document.createElement("span"), { className: "number", textContent: number }));
    const facts = [
      home.beds === null ? null : home.beds === 0 ? "Studio" : home.beds + " bed",
      home.baths === null ? null : home.baths + " bath",
      home.sqft === null ? null : home.sqft.toLocaleString("en-US") + " sq ft",
      TYPES[home.propertyType],
      home.yearBuilt && "Built " + home.yearBuilt,
      home.hoaMonthly && "HOA " + usd(home.hoaMonthly) + "/mo",
      home.neighborhood,
    ].filter(Boolean);
    add(body, "p", facts.join(" · "), "muted");
    add(body, "p", home.tradeoff, "verdict " + verdict(home));
    if (home.priceCaveat && !home.mustHaves.some((c) => c.note === home.priceCaveat)) add(body, "p", home.priceCaveat, "small muted");

    const criteria = [...home.mustHaves, ...home.niceToHaves.map((c) => ({ ...c, label: c.label + " (nice to have)" }))];
    if (criteria.length) {
      // Plain passes share one line. Anything with evidence or doubt gets its own.
      const plain = criteria.filter((c) => c.status === "pass" && !c.evidence && !c.display && !c.limit);
      const detailed = criteria.filter((c) => !plain.includes(c));
      if (plain.length) {
        const chips = add(body, "div", "", "chips");
        for (const c of plain) add(chips, "span", c.label, "chip");
      }
      const list = detailed.length ? add(body, "ul") : null;
      for (const c of detailed) {
        const row = add(list, "li");
        add(row, "span", c.label);
        add(row, "span", c.limit || c.display || STATUS[c.status], c.limit ? "unknown" : c.status);
        if (c.evidence) add(row, "span", "Listing says: “" + c.evidence + "”", "quote");
        if (c.note) add(row, "span", c.note, "quote");
      }
    }
    const actions = add(body, "div", "", "actions");
    if (home.listingUrl) openButton(actions, "View listing", home.listingUrl, "View listing for " + home.address, "primary");
    if (home.mapUrl) openButton(actions, "Map", home.mapUrl, "Open a map of " + home.address);
    addCompare(actions, home);
    const n = home.moreInBuilding;
    const about = home.source === "Text you pasted" ? ["Checked from the text you pasted"] : [listedText(home), "From " + home.source];
    if (n) about.push(n + " more matching " + (n === 1 ? "unit" : "units") + " in this building");
    add(body, "p", about.join(" · "), "foot small muted");
    return card;
  }

  function render(data) {
    root.replaceChildren();
    picked = [];
    refreshers = [];
    const verb = data.mode === "rent" ? "to rent" : "for sale";
    if (data.title) {
      add(root, "h1", data.title);
    } else if (!data.searched) {
      add(root, "h1", "This search could not run");
    } else if (!data.homes.length) {
      add(root, "h1", "No homes " + verb + " in " + data.location + " met every must-have");
    } else {
      add(root, "h1", "Homes " + verb + " in " + data.location);
      const more = data.totalMatches > data.homes.length;
      if (more) add(root, "p", "The best " + data.homes.length + " of " + data.totalMatches + (data.mayHaveMore ? "+" : "") + " possible matches", "count muted");
    }
    // Numbers match the pins, so they are only needed if there is a map.
    const numbered = data.homes.length > 1 && data.homes.some((h) => h.lat !== null && h.lng !== null);
    const cards = data.homes.map((home, i) => renderHome(home, data.mode, numbered ? String(i + 1) : ""));
    if (cards.length) addMap(cards[0], data.homes, cards);
    if (data.suggestions.length) {
      const box = add(root, "section", "", "more");
      add(box, "h2", "To see more homes");
      const list = add(box, "ul");
      for (const s of data.suggestions) add(list, "li", s);
    }
    if (data.notes.length) add(root, "p", data.notes.join(" "), "notes small muted");
    addCredits(data.homes.flatMap((h) => [...h.mustHaves, ...h.niceToHaves].map((c) => c.source)));
  }
`,
});
