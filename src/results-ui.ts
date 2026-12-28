/**
 * The search results, served as one self-contained page.
 *
 * It speaks the MCP Apps bridge (JSON-RPC over postMessage) directly. The
 * official client library adds about 300 KB. Reconsider it when the UI needs
 * to call tools itself.
 *
 * Listing text is untrusted, so it is only ever written with textContent.
 */
export const resultsHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Homes</title>
<style>
  :root {
    color-scheme: light dark; font: 15px/1.45 system-ui, sans-serif;
    --text: light-dark(#1a1a1a, #f2f2f2); --muted: light-dark(#5c5c5c, #b4b4b4);
    --line: light-dark(#e4e4e4, #444); --fill: light-dark(#f3f3f3, #2b2b2b);
    --pass: light-dark(#176b3a, #7fd6a2); --fail: light-dark(#a32020, #ff9d9d); --unknown: light-dark(#7a5200, #f0c36a);
  }
  body { margin: 0; color: var(--text); }
  main { padding: 24px 16px; }
  h1 { font-size: 1.05rem; margin: 0 0 12px; }
  h2 { font-size: 1rem; margin: 0; }
  p { margin: 4px 0 0; }
  .muted { color: var(--muted); }
  article { padding: 14px 0; border-top: 1px solid var(--line); display: grid; grid-template-columns: 168px 1fr; gap: 4px 16px; }
  .photo { width: 168px; height: 126px; border-radius: 8px; object-fit: cover; background: var(--fill); }
  .nophoto { display: grid; place-items: center; text-align: center; font-size: .85rem; color: var(--muted); }
  .price { font-weight: 600; font-size: 1.1rem; margin: 0; }
  ul { list-style: none; margin: 4px 0 0; padding: 0; }
  li { display: grid; grid-template-columns: 1fr auto; gap: 0 12px; padding: 3px 0; }
  .pass { color: var(--pass); } .fail { color: var(--fail); } .unknown { color: var(--unknown); }
  .quote { grid-column: 1 / -1; font-size: .85rem; color: var(--muted); overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; align-items: center; }
  button { font: inherit; font-size: .9rem; color: inherit; background: none; border: 1px solid var(--line); border-radius: 999px; padding: 6px 14px; cursor: pointer; }
  button:hover { background: var(--fill); }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  .small { font-size: .85rem; }
  @media (max-width: 460px) { article { grid-template-columns: 1fr; } .photo { width: 100%; height: 180px; } }
</style>
</head>
<body>
<main id="root" aria-live="polite"><p class="muted">Checking homes against your criteria…</p></main>
<script>
  const root = document.getElementById("root");
  const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const STATUS = { pass: "Yes", fail: "No", unknown: "Unknown" };
  let nextId = 2;

  function add(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }
  const usd = (n) => "$" + n.toLocaleString("en-US");

  function openButton(parent, text, url, label) {
    const button = add(parent, "button", text);
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.addEventListener("click", () => send({ id: nextId++, method: "ui/open-link", params: { url } }));
  }

  function addPhoto(parent, home) {
    const missing = () => {
      const box = document.createElement("div");
      box.className = "photo nophoto";
      box.textContent = "No photo available";
      return box;
    };
    if (!home.photoUrl) return parent.append(missing());
    const img = add(parent, "img", "", "photo");
    img.alt = "Photo from the listing for " + home.address;
    img.addEventListener("error", () => img.replaceWith(missing()));
    img.src = home.photoUrl;
  }

  function listedText(home) {
    if (home.daysListed === null) return "Listing date unknown";
    if (home.daysListed === 0) return "Listed today";
    return "Listed " + home.daysListed.toLocaleString("en-US") + (home.daysListed === 1 ? " day ago" : " days ago");
  }

  function renderHome(home, mode) {
    const card = add(root, "article");
    addPhoto(card, home);
    const body = add(card, "div");
    const price = home.price === null ? "Price unclear" : usd(home.price) + (home.priceMax ? " to " + usd(home.priceMax) : "") + (mode === "rent" ? "/mo" : "");
    add(body, "p", price, "price");
    add(body, "h2", home.address);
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
    openButton(actions, "Map", home.mapUrl, "Open a map of " + home.address);
    const n = home.moreInBuilding;
    if (n) add(body, "p", n + " more matching " + (n === 1 ? "unit" : "units") + " in this building", "small muted");
    add(body, "p", listedText(home) + " · From " + home.source, home.stale ? "small unknown" : "small muted");
  }

  function render(data) {
    root.replaceChildren();
    const verb = data.mode === "rent" ? "to rent" : "for sale";
    if (!data.searched) {
      add(root, "h1", "This search could not run");
    } else if (!data.homes.length) {
      add(root, "h1", "No homes " + verb + " in " + data.location + " met every must-have");
    } else {
      const more = data.totalMatches > data.homes.length ? "Top " + data.homes.length + " of " + data.totalMatches + (data.complete ? "" : "+") + " matches " : "Homes ";
      add(root, "h1", more + verb + " in " + data.location);
    }
    for (const home of data.homes) renderHome(home, data.mode);
    if (data.suggestions.length) {
      add(root, "h2", "To see more homes");
      const list = add(root, "ul");
      for (const s of data.suggestions) add(list, "li", s);
    }
    for (const note of data.notes) add(root, "p", note, "small muted");
    const listings = new Set(data.homes.map((h) => h.source));
    const maps = new Set(data.homes.flatMap((h) => [...h.mustHaves, ...h.niceToHaves].map((c) => c.source)).filter((s) => s && !listings.has(s)));
    if (maps.size) add(root, "p", "Location checks use: " + [...maps].join(", ") + ".", "small muted");
    const usesMap = maps.has("OpenStreetMap");
    if (usesMap) {
      const credit = add(root, "p", "Map data © OpenStreetMap contributors. ", "small muted");
      openButton(credit, "Copyright", "https://www.openstreetmap.org/copyright", "OpenStreetMap copyright");
    }
  }

  function applyTheme(context) {
    if (context && context.theme) document.documentElement.style.colorScheme = context.theme;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.id === 1 && message.result) {
      applyTheme(message.result.hostContext);
      send({ method: "ui/notifications/initialized", params: {} });
      new ResizeObserver(() => send({
        method: "ui/notifications/size-changed",
        params: { height: Math.ceil(document.documentElement.getBoundingClientRect().height) },
      })).observe(document.documentElement);
    } else if (message.method === "ui/notifications/tool-result") {
      const data = message.params.structuredContent;
      if (data && !message.params.isError) render(data);
      else { root.replaceChildren(); add(root, "p", "The search could not be completed. Try again in a moment."); }
    } else if (message.method === "ui/notifications/host-context-changed") {
      applyTheme(message.params);
    } else if (message.method === "ui/resource-teardown") {
      send({ id: message.id, result: {} });
    }
  });

  send({
    id: 1,
    method: "ui/initialize",
    params: { protocolVersion: "2026-01-26", appInfo: { name: "home-search", version: "0.2.0" }, appCapabilities: {} },
  });
</script>
</body>
</html>`;
