/**
 * The frame both pages share: styles, helpers and the MCP Apps bridge
 * (JSON-RPC over postMessage), spoken directly. The official client library
 * adds about 300 KB. Reconsider it when a page needs to call tools itself.
 *
 * Listing text is untrusted, so it is only ever written with textContent.
 */
interface Page {
  title: string;
  loading: string;
  failure: string;
  styles: string;
  /** Must define render(data). */
  script: string;
}

export const page = ({ title, loading, failure, styles, script }: Page): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root {
    color-scheme: light dark; font: 15px/1.45 system-ui, sans-serif;
    --text: light-dark(#1a1a1a, #f2f2f2); --muted: light-dark(#5c5c5c, #b4b4b4);
    --line: light-dark(#e4e4e4, #444); --fill: light-dark(#f3f3f3, #2b2b2b);
    --pass: light-dark(#176b3a, #7fd6a2); --fail: light-dark(#a32020, #ff9d9d); --unknown: light-dark(#7a5200, #f0c36a);
  }
  body { margin: 0; color: var(--text); }
  main { padding: 0 16px; }
  /* In ChatGPT, main's own top and bottom padding did not show. */
  main::before, main::after { content: ""; display: block; height: 20px; }
  h1 { font-size: 1.05rem; margin: 0 0 12px; }
  h2 { font-size: 1rem; margin: 0; }
  p { margin: 4px 0 0; }
  .muted { color: var(--muted); }
  .photo { width: 168px; height: 126px; border-radius: 8px; object-fit: cover; background: var(--fill); }
  .nophoto { display: grid; place-items: center; text-align: center; font-size: .85rem; color: var(--muted); }
  .pass { color: var(--pass); } .fail { color: var(--fail); } .unknown { color: var(--unknown); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; align-items: center; }
  button { font: inherit; font-size: .9rem; color: inherit; background: none; border: 1px solid var(--line); border-radius: 999px; padding: 6px 14px; cursor: pointer; }
  button:hover { background: var(--fill); }
  button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  button:disabled { opacity: .5; cursor: default; }
  button[aria-pressed="true"] { background: var(--fill); }
  .primary { background: var(--text); color: light-dark(#fff, #1a1a1a); }
  .primary:hover { background: var(--muted); }
  [hidden] { display: none; }
  .small { font-size: .85rem; }
${styles}
</style>
</head>
<body>
<main id="root" aria-live="polite"><p class="muted">${loading}</p></main>
<script>
  const root = document.getElementById("root");
  const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const STATUS = { pass: "Yes", fail: "No", unknown: "Unknown" };
  let nextId = 2;
  /** What ChatGPT lets this page do. */
  let host = {};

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

  function addCredits(sources) {
    const maps = new Set(sources.filter((s) => s && s !== "HousingFeed" && s !== "RentCast" && s !== "Text you pasted"));
    if (maps.size) add(root, "p", "Location checks use: " + [...maps].join(", ") + ".", "small muted");
    if (maps.has("OpenStreetMap")) {
      const credit = add(root, "p", "Map data © OpenStreetMap contributors. ", "small muted");
      openButton(credit, "Copyright", "https://www.openstreetmap.org/copyright", "OpenStreetMap copyright");
    }
  }

${script}
  function applyTheme(context) {
    if (context && context.theme) document.documentElement.style.colorScheme = context.theme;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.id === 1 && message.result) {
      applyTheme(message.result.hostContext);
      host = message.result.hostCapabilities || {};
      send({ method: "ui/notifications/initialized", params: {} });
      new ResizeObserver(() => send({
        method: "ui/notifications/size-changed",
        params: { height: Math.ceil(document.documentElement.getBoundingClientRect().height) },
      })).observe(document.documentElement);
    } else if (message.method === "ui/notifications/tool-result") {
      const data = message.params.structuredContent;
      if (data && !message.params.isError) render(data);
      else { root.replaceChildren(); add(root, "p", "${failure}"); }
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
