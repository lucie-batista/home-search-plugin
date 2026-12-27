import { createMcpHandler } from "@modelcontextprotocol/server";
import { createServer } from "./server";

// Stateless: the SDK calls createServer for every request, so no conversation
// data is kept on the server and any Worker instance can answer any request.
const mcp = createMcpHandler(createServer);

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return mcp.fetch(request);
    if (pathname === "/") return new Response("Home search MCP server. Connect at /mcp.\n");
    return new Response("Not found\n", { status: 404 });
  },
};
