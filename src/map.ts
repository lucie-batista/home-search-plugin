/**
 * A still map with a numbered pin for each home. It is a few map pictures and
 * some arithmetic, where a map library would add hundreds of KB to every result.
 *
 * The pictures are from the US Geological Survey: public domain, with no key.
 * OpenStreetMap's need a Referer header, which a page inside ChatGPT may not send.
 */
export const MAP_ORIGIN = "https://basemap.nationalmap.gov";

export const mapStyles = `
  .map { position: relative; overflow: hidden; height: 260px; border-radius: 8px; background: var(--fill); }
  .map img { position: absolute; width: 256px; height: 256px; max-width: none; }
  .pin, .number { background: #1a1a1a; color: #fff; font-size: .85rem; font-weight: 600; border-radius: 999px; min-width: 26px; height: 26px; line-height: 26px; text-align: center; }
  .pin { position: absolute; transform: translate(-50%, -50%); padding: 0; border: 0; box-shadow: 0 0 0 2px #fff, 0 1px 5px 2px rgb(0 0 0 / .4); }
  .pin:hover, .pin:focus-visible { background: #1558b0; z-index: 1; }
  .number { display: inline-block; margin-right: 8px; box-shadow: 0 0 0 1px light-dark(transparent, #aaa); }
  .credit { margin-bottom: 12px; }
  .chosen { outline: 2px solid currentColor; outline-offset: 6px; border-radius: 4px; }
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
    for (let zoom = 15; ; zoom--) {
      const points = homes.map((h) => project(h, TILE * 2 ** zoom));
      const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
      const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if (zoom > 3 && (maxX - minX > width - 3 * PIN || maxY - minY > height - 3 * PIN)) continue;
      const left = Math.round((minX + maxX - width) / 2), top = Math.round((minY + maxY - height) / 2);
      const pins = [];
      for (const p of points) {
        const pin = { x: p.x - left, y: p.y - top };
        // Homes on the same block would hide each other.
        while (pins.some((q) => Math.hypot(q.x - pin.x, q.y - pin.y) < PIN)) pin.x += PIN / 2;
        pins.push(pin);
      }
      return { zoom, left, top, pins };
    }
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
      const { zoom, left, top, pins } = fitMap(located, width, height);
      let failed = 0, asked = 0;
      for (let x = Math.floor(left / TILE); x * TILE < left + width; x++) {
        for (let y = Math.floor(top / TILE); y * TILE < top + height; y++) {
          const img = add(map, "img");
          asked++;
          img.alt = "";
          img.style.left = x * TILE - left + "px";
          img.style.top = y * TILE - top + "px";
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
