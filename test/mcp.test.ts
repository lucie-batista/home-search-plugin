import { expect, test } from "vitest";
import worker from "../src/index";

/** Sends one JSON-RPC request the way a 2025-era client such as ChatGPT does. */
async function rpc(method: string, params: object = {}) {
  const response = await worker.fetch(
    new Request("https://example.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  expect(response.status).toBe(200);
  const body = await response.text();
  const json = body.startsWith("{") ? body : body.match(/^data: (\{.*)$/m)?.[1];
  return JSON.parse(json ?? "null").result;
}

test("a client can connect", async () => {
  const result = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  expect(result.serverInfo.name).toBe("home-search");
});

test("the tool points at a UI resource that exists", async () => {
  const { tools } = await rpc("tools/list");
  expect(tools).toHaveLength(1);
  const uri = tools[0]._meta.ui.resourceUri;

  const { contents } = await rpc("resources/read", { uri });
  expect(contents[0]).toMatchObject({ uri, mimeType: "text/html;profile=mcp-app" });
});

test("the sample home is labelled as a sample and keeps unknown distinct", async () => {
  const result = await rpc("tools/call", { name: "show_sample_home", arguments: {} });
  expect(result.structuredContent.isSample).toBe(true);
  expect(result.content[0].text).toContain("not a real listing");
  const pets = result.structuredContent.criteria.find((c: { label: string }) => c.label === "Allows dogs");
  expect(pets.result).toMatchObject({ status: "unknown", value: null, source: null });
});

test("other paths are not found", async () => {
  const response = await worker.fetch(new Request("https://example.test/nope"));
  expect(response.status).toBe(404);
});
