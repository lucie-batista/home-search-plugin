import { McpServer } from "@modelcontextprotocol/server";
import { homeCardHtml } from "./home-card";
import { homeSchema, sampleHome } from "./sample-home";

// ChatGPT may cache a UI resource by URI, so change the version when the card changes.
export const HOME_CARD_URI = "ui://homes/home-card-v1.html";
const UI_MIME_TYPE = "text/html;profile=mcp-app";

export function createServer(): McpServer {
  const server = new McpServer({ name: "home-search", version: "0.1.0" });

  server.registerResource(
    "home-card",
    HOME_CARD_URI,
    { title: "Home card", mimeType: UI_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: HOME_CARD_URI,
          mimeType: UI_MIME_TYPE,
          text: homeCardHtml,
          // Empty lists: the card may not contact any other origin.
          _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } } },
        },
      ],
    }),
  );

  // Spike only: replaced by search_homes. The name says "sample" so ChatGPT
  // does not offer it as an answer to a real search.
  server.registerTool(
    "show_sample_home",
    {
      title: "Show a sample home",
      description:
        "Shows one made-up sample home card to demonstrate the display. Not a search and not a real listing. Use only when the user asks to see the sample home.",
      outputSchema: homeSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: HOME_CARD_URI } },
    },
    async () => ({
      structuredContent: sampleHome,
      content: [
        {
          type: "text",
          text: "Displayed a card for a made-up sample home. It is not a real listing. Its pet policy is unknown: say so rather than guessing.",
        },
      ],
    }),
  );

  return server;
}
