import { mapScript, mapStyles } from "./map";
import { page } from "./page";

/** The search results: one card per home. */
export const resultsHtml = page({
  title: "Homes",
  loading: "Checking homes against your criteria…",
  failure: "The search could not be completed. Try again in a moment.",
  styles: `${mapStyles}
  article { padding: 14px 0; border-top: 1px solid var(--line); display: grid; gap: 4px 16px; }
  article:has(.photo) { grid-template-columns: 168px 1fr; }
  article:last-of-type { margin-bottom: 10px; }
  .price { font-weight: 600; font-size: 1.1rem; margin: 0; }
  ul { list-style: none; margin: 4px 0 0; padding: 0; }
  li { display: grid; grid-template-columns: 1fr auto; gap: 0 12px; padding: 3px 0; }
  .quote { grid-column: 1 / -1; font-size: .85rem; color: var(--muted); overflow-wrap: anywhere; }
  @media (max-width: 460px) { article:has(.photo) { grid-template-columns: 1fr; } .photo { width: 100%; height: 180px; } }
`,
  script: `${mapScript}
  function listedText(home) {
    if (home.daysListed === null) return "Listing date unknown";
    if (home.daysListed === 0) return "Listed today";
    return "Listed " + home.daysListed.toLocaleString("en-US") + (home.daysListed === 1 ? " day ago" : " days ago");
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
    const body = add(card, "div");
    const price = home.price === null ? "Price unclear" : usd(home.price) + (home.priceMax ? " to " + usd(home.priceMax) : "") + (mode === "rent" ? "/mo" : "");
    add(body, "p", price, "price");
    const heading = add(body, "h2", home.address);
    if (number) heading.prepend(Object.assign(document.createElement("span"), { className: "number", textContent: number }));
    const facts = [
      home.beds === null ? null : home.beds === 0 ? "Studio" : home.beds + " bed",
      home.baths === null ? null : home.baths + " bath",
      home.sqft === null ? null : home.sqft.toLocaleString("en-US") + " sq ft",
      home.neighborhood,
    ].filter(Boolean);
    add(body, "p", facts.join(" · "), "muted");
    add(body, "p", home.tradeoff);
    if (home.priceCaveat && !home.mustHaves.some((c) => c.note === home.priceCaveat)) add(body, "p", home.priceCaveat, "small muted");

    const criteria = [...home.mustHaves, ...home.niceToHaves.map((c) => ({ ...c, label: c.label + " (nice to have)" }))];
    if (criteria.length) {
      // Plain passes share one line. Anything with evidence or doubt gets its own.
      const plain = criteria.filter((c) => c.status === "pass" && !c.evidence && !c.display);
      const detailed = criteria.filter((c) => !plain.includes(c));
      if (plain.length) add(body, "p", "✓ " + plain.map((c) => c.label).join(" · "), "pass small");
      const list = add(body, "ul");
      for (const c of detailed) {
        const row = add(list, "li");
        add(row, "span", c.label);
        add(row, "span", c.limit || c.display || STATUS[c.status], c.limit ? "unknown" : c.status);
        if (c.evidence) add(row, "span", "Listing says: “" + c.evidence + "”", "quote");
        if (c.note) add(row, "span", c.note, "quote");
      }
    }
    const actions = add(body, "div", "", "actions");
    if (home.listingUrl) openButton(actions, "View listing", home.listingUrl, "View listing for " + home.address);
    if (home.mapUrl) openButton(actions, "Map", home.mapUrl, "Open a map of " + home.address);
    addCompare(actions, home);
    const n = home.moreInBuilding;
    if (n) add(body, "p", n + " more matching " + (n === 1 ? "unit" : "units") + " in this building", "small muted");
    add(body, "p", (home.source === "Text you pasted" ? "Checked from the text you pasted" : listedText(home) + " · From " + home.source), home.stale ? "small unknown" : "small muted");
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
      const more = data.totalMatches > data.homes.length ? "Top " + data.homes.length + " of " + data.totalMatches + (data.mayHaveMore ? "+" : "") + " matches " : "Homes ";
      add(root, "h1", more + verb + " in " + data.location);
    }
    // Numbers match the pins, so they are only needed if there is a map.
    const numbered = data.homes.length > 1 && data.homes.some((h) => h.lat !== null && h.lng !== null);
    const cards = data.homes.map((home, i) => renderHome(home, data.mode, numbered ? String(i + 1) : ""));
    if (cards.length) addMap(cards[0], data.homes, cards);
    if (data.suggestions.length) {
      add(root, "h2", "To see more homes");
      const list = add(root, "ul");
      for (const s of data.suggestions) add(list, "li", s);
    }
    for (const note of data.notes) add(root, "p", note, "small muted");
    addCredits(data.homes.flatMap((h) => [...h.mustHaves, ...h.niceToHaves].map((c) => c.source)));
  }
`,
});
