import { page } from "./page";

/**
 * Homes side by side. Each question sits above its answers rather than in a
 * first column, which leaves the homes enough width on a phone.
 */
export const compareHtml = page({
  title: "Compare homes",
  loading: "Comparing homes…",
  failure: "These homes could not be compared. Search again, then compare.",
  styles: `
  .scroll { overflow-x: auto; }
  table { border-collapse: collapse; table-layout: fixed; width: 100%; }
  th, td { text-align: left; vertical-align: top; font-weight: normal; padding: 0 12px 0 0; overflow-wrap: anywhere; }
  thead th { padding-bottom: 12px; }
  /* If only some have photos, line up the addresses. */
  thead:has(.photo):has(th:not(:has(.photo))) th { vertical-align: bottom; }
  thead .photo { height: auto; aspect-ratio: 4 / 3; margin-bottom: 10px; border-radius: 12px; }
  h1 { margin-bottom: 14px; }
  .address { display: block; font-weight: 600; }
  .question th { border-top: 1px solid var(--line); padding-top: 10px; font-size: .85rem; color: var(--muted); }
  .answers td { padding-bottom: 10px; }
  .answers td > :first-child { font-weight: 600; }
  .detail { display: block; font-size: .85rem; color: var(--muted); }
  .best { font-size: .75rem; font-weight: 600; color: var(--pass); background: var(--fill); border-radius: 999px; padding: 2px 8px; }
  h2 { margin-top: 16px; }
  .scroll { margin-bottom: 16px; }
  tfoot td { padding-top: 12px; border-top: 1px solid var(--line); }
  tfoot .actions { margin-top: 0; }
`,
  script: `
  function addRows(table, rows, columns) {
    for (const row of rows) {
      const body = add(table, "tbody");
      const question = add(add(body, "tr", "", "question"), "th", row.label);
      question.colSpan = columns;
      question.scope = "rowgroup";
      const answers = add(body, "tr", "", "answers");
      for (const cell of row.cells) {
        const td = add(answers, "td");
        const muted = cell.text === "Not stated" ? "muted" : "";
        add(td, "span", cell.text, cell.status || muted);
        if (cell.best) { td.append(" "); add(td, "span", cell.best, "best"); }
        if (cell.detail) add(td, "span", cell.detail, "detail");
      }
    }
  }

  function render(data) {
    root.replaceChildren();
    const n = data.homes.length;
    add(root, "h1", "Comparing " + n + " homes " + (data.mode === "rent" ? "to rent" : "for sale"));
    const table = add(add(root, "div", "", "scroll"), "table");
    table.style.minWidth = n * 140 + "px";
    const head = add(add(table, "thead"), "tr");
    for (const home of data.homes) {
      const th = add(head, "th");
      th.scope = "col";
      addPhoto(th, home);
      add(th, "span", home.address, "address");
    }
    addRows(table, data.rows, n);
    const foot = add(add(table, "tfoot"), "tr");
    for (const home of data.homes) {
      const actions = add(add(foot, "td"), "div", "", "actions");
      if (home.listingUrl) openButton(actions, "View listing", home.listingUrl, "View listing for " + home.address, "primary");
      if (home.mapUrl) openButton(actions, "Map", home.mapUrl, "Open a map of " + home.address);
    }
    if (data.allMeet.length) add(root, "p", "✓ All of them: " + data.allMeet.join(" · "), "pass small");
    if (data.noneSay.length) add(root, "p", "No listing says: " + data.noneSay.join(" · "), "unknown small");
    for (const note of data.notes) add(root, "p", note, "small muted");
    add(root, "p", "Listings from: " + [...new Set(data.homes.map((h) => h.source))].join(", ") + ".", "small muted");
    addCredits(data.sources);
  }
`,
});
