/**
 * The home card, served as one self-contained page.
 *
 * It speaks the MCP Apps bridge (JSON-RPC over postMessage) directly. The
 * official client library adds about 300 KB, which is not worth it for one
 * card. Reconsider when the UI needs maps or calls tools itself.
 *
 * Listing text is untrusted, so it is only ever written with textContent.
 */
export const homeCardHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Home</title>
<style>
  :root { color-scheme: light dark; font: 15px/1.45 system-ui, sans-serif; }
  body { margin: 0; padding: 16px; color: light-dark(#1a1a1a, #f2f2f2); }
  h1 { font-size: 1.05rem; margin: 0; }
  p { margin: 4px 0 0; }
  .muted, .note { color: light-dark(#5c5c5c, #b4b4b4); }
  .note { font-size: .85rem; margin-bottom: 8px; }
  ul { list-style: none; margin: 12px 0 0; padding: 0; }
  li { display: flex; gap: 8px; padding: 6px 0; border-top: 1px solid light-dark(#e4e4e4, #444); }
  li span:first-child { flex: 1; }
  .pass { color: light-dark(#176b3a, #7fd6a2); }
  .fail { color: light-dark(#a32020, #ff9d9d); }
  .unknown { color: light-dark(#7a5200, #f0c36a); }
</style>
</head>
<body>
<main id="card" aria-live="polite"><p class="muted">Loading home…</p></main>
<script>
  const card = document.getElementById("card");
  const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const STATUS = { pass: "Meets it", fail: "Does not meet it", unknown: "Unknown" };

  function add(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function render(home) {
    card.replaceChildren();
    if (home.isSample) add(card, "p", "Sample data, not a real listing", "note");
    add(card, "h1", home.address);
    add(card, "p", "$" + home.monthlyRentUsd.toLocaleString("en-US") + "/mo · " + home.beds + " bed · " + home.baths + " bath");
    const list = add(card, "ul");
    for (const { label, result } of home.criteria) {
      const row = add(list, "li");
      add(row, "span", label);
      add(row, "span", STATUS[result.status], result.status);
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
      const home = message.params.structuredContent;
      if (home && !message.params.isError) render(home);
      else card.replaceChildren(), add(card, "p", "This home could not be loaded.");
    } else if (message.method === "ui/notifications/host-context-changed") {
      applyTheme(message.params);
    } else if (message.method === "ui/resource-teardown") {
      send({ id: message.id, result: {} });
    }
  });

  send({
    id: 1,
    method: "ui/initialize",
    params: {
      protocolVersion: "2026-01-26",
      appInfo: { name: "home-card", version: "0.1.0" },
      appCapabilities: {},
    },
  });
</script>
</body>
</html>`;
