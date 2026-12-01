import { Hono } from "hono";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { requireKey } from "../middleware/auth";
import { createMcpServer } from "../mcp/server";

export const mcp = new Hono().all("/mcp", requireKey, async c => {
  // Stateless: each request gets its own server and transport, and JSON replies instead of a stream.
  const server = createMcpServer({ userID: c.get("userID"), role: c.get("role"), keyID: c.get("keyID"), access: c.get("keyAccess") });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});
