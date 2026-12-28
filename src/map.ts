/**
 * A still map with a numbered pin for each home. It is a few map pictures and
 * some arithmetic, where a map library would add hundreds of KB to every result.
 *
 * The pictures are from the US Geological Survey: public domain, with no key.
 * OpenStreetMap's need a Referer header, which a page inside ChatGPT may not send.
 */
export const MAP_ORIGIN = "https://basemap.nationalmap.gov";

export const mapStyles = `
  .map { position: relative; overflow: hidden; height: 260px; margin-top: 14px; border-radius: 14px; background: var(--fill); }
  .map img { position: absolute; max-width: none; }
  .tiles { position: absolute; inset: 0; filter: saturate(.55) contrast(.92) brightness(1.03); }
  /* The pictures only come in light colors, so dark mode turns them over and keeps the hues. */
  [data-theme="dark"] .tiles { filter: invert(1) hue-rotate(180deg) saturate(.5) brightness(.95) contrast(.82); }
  .pin, .number { background: var(--text); color: light-dark(#fff, #1a1a1a); font-size: .85rem; font-weight: 600; border-radius: 999px; min-width: 26px; height: 26px; line-height: 26px; text-align: center; }
  .pin { position: absolute; transform: translate(-50%, -50%); padding: 0; border: 0; box-shadow: 0 0 0 2px light-dark(#fff, #1a1a1a), 0 2px 6px 2px rgb(0 0 0 / .35); }
  .pin:hover, .pin:focus-visible, .pin.active { background: light-dark(#1558b0, #8ec1ff); z-index: 1; }
  .number { display: inline-block; margin-right: 8px; }
  .credit { font-size: .75rem; }
  /* Thickens the card's own border, so it follows the corners and nothing moves. */
  .chosen { border-color: var(--text); box-shadow: 0 0 0 1px var(--text); }
`;

/** Part of the page's script. Needs add() from page.ts. */
export const mapScript = `
  const TILE = 256;
  const PIN = 28;

  /** Where a home falls on a flat world map that is size pixels wide. */
  function project(home, size) {
    const rad = home.lat * Math.PI / 180;
    return { x: (home.lng + 180) / 360 * size, y: (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2 * size };
  }

  /** The closest view that shows every home, and where each pin goes in it. */
  function fitMap(homes, width, height) {
    const unit = homes.map((h) => project(h, TILE));
    const xs = unit.map((p) => p.x), ys = unit.map((p) => p.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const fit = Math.log2(Math.min((width - 3 * PIN) / (maxX - minX), (height - 3 * PIN) / (maxY - minY)));
    const exact = Math.max(3, Math.min(15, fit));
    // Pictures come in whole zoom levels, so the nearest level is stretched to fit.
    const zoom = Math.round(exact), scale = 2 ** exact, tile = TILE * 2 ** (exact - zoom);
    const left = Math.round(((minX + maxX) * scale - width) / 2), top = Math.round(((minY + maxY) * scale - height) / 2);
    const pins = [];
    const free = (x, y) => x >= PIN / 2 && x <= width - PIN / 2 && y >= PIN / 2 && y <= height - PIN / 2
      && pins.every((q) => Math.hypot(q.x - x, q.y - y) >= PIN);
    for (const p of unit) {
      const home = { x: p.x * scale - left, y: p.y * scale - top };
      let pin = home;
      // Homes on the same block would hide each other, so take the nearest free spot.
      for (let i = 0; !free(pin.x, pin.y) && i < 400; i++) {
        const away = 4 * (1 + Math.floor(i / 16)), angle = i % 16 * Math.PI / 8;
        pin = { x: home.x + away * Math.cos(angle), y: home.y + away * Math.sin(angle) };
      }
      pins.push(pin);
    }
    return { zoom, tile, left, top, pins };
  }

  /** Draws the homes that have a location. cards holds each home's card, in order. */
  function addMap(before, homes, cards) {
    const located = homes.map((home, i) => ({ ...home, card: cards[i], number: i + 1 })).filter((h) => h.lat !== null && h.lng !== null);
    if (!located.length) return;
    const map = document.createElement("div");
    map.className = "map";
    map.setAttribute("role", "group");
    map.setAttribute("aria-label", "Map of these homes");
    const credit = document.createElement("p");
    credit.className = "credit small muted";
    credit.textContent = "Map services and data available from U.S. Geological Survey, National Geospatial Program.";
    before.before(map, credit);

    let drawn = 0;
    const draw = () => {
      const width = map.clientWidth, height = map.clientHeight;
      if (!width || width === drawn) return;
      drawn = width;
      map.replaceChildren();
      const tiles = add(map, "div", "", "tiles");
      const { zoom, tile, left, top, pins } = fitMap(located, width, height);
      let failed = 0, asked = 0;
      // Whole pixels, so no gaps show between pictures.
      const edge = (n) => Math.round(n * tile);
      for (let x = Math.floor(left / tile); x * tile < left + width; x++) {
        for (let y = Math.floor(top / tile); y * tile < top + height; y++) {
          const img = add(tiles, "img");
          asked++;
          img.alt = "";
          img.style.left = edge(x) - left + "px";
          img.style.top = edge(y) - top + "px";
          img.style.width = edge(x + 1) - edge(x) + "px";
          img.style.height = edge(y + 1) - edge(y) + "px";
          // Pins on an empty box would tell the user nothing.
          img.addEventListener("error", () => { img.remove(); if (++failed === asked) { map.remove(); credit.remove(); } });
          img.src = "${MAP_ORIGIN}/arcgis/rest/services/USGSTopo/MapServer/tile/" + zoom + "/" + y + "/" + x;
        }
      }
      located.forEach((home, i) => {
        const pin = add(map, "button", homes.length > 1 ? String(home.number) : "•", "pin");
        pin.type = "button";
        pin.style.left = pins[i].x + "px";
        pin.style.top = pins[i].y + "px";
        pin.setAttribute("aria-label", "Go to " + home.address);
        pin.title = home.address;
        home.card.onmouseenter = () => pin.classList.add("active");
        home.card.onmouseleave = () => pin.classList.remove("active");
        pin.addEventListener("click", () => {
          cards.forEach((card) => card.classList.toggle("chosen", card === home.card));
          home.card.scrollIntoView({ block: "nearest", behavior: "smooth" });
        });
      });
    };
    new ResizeObserver(draw).observe(map);
    draw();
  }
`;
