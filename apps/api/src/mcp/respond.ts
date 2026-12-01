import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { HTTPException } from "hono/http-exception";
import { reportError } from "../lib/errorReporting";
import type { McpCaller } from "./caller";
import { countToolCall } from "./rateLimit";

const UNEXPECTED_ERROR_MESSAGE = "Something went wrong on the server. Try again, and report it if it keeps happening.";

/**
 * Turns a tool's result into JSON text content.
 * @param data The result to send
 * @returns The tool result
 */
export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

/**
 * Turns prose, such as a rendered ticket, into text content.
 * @param text The Markdown to send
 * @returns The tool result
 */
export function markdownResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

/**
 * Turns an error into a tool result the assistant can read and act on.
 * An error the API raises on purpose keeps its message. Any other error goes to error reporting,
 * and the assistant gets a general message.
 * @param error The error the tool threw
 * @param toolName The tool that threw it
 * @returns The tool result, marked as an error
 */
export function errorResult(error: unknown, toolName: string): CallToolResult {
  if (error instanceof HTTPException) {
    return { content: [{ type: "text", text: error.message }], isError: true };
  }
  console.error("Unhandled MCP tool error:", error, { tool: toolName });
  reportError(error, { path: "/mcp", tool: toolName });
  return { content: [{ type: "text", text: UNEXPECTED_ERROR_MESSAGE }], isError: true };
}

function refusal(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

/**
 * Runs one tool call. It refuses the call when the key is over its rate limit, or when the tool
 * writes and the key can only read. Otherwise it runs the work and sends the result, or the error
 * as a readable message.
 * @param caller Who is calling, and through which key
 * @param toolName The tool being run
 * @param hints The tool's hints. A tool without `readOnlyHint` counts as a write
 * @param work The work to run
 * @param format Turns the work's result into a tool result. JSON by default
 * @returns The tool result
 */
export async function runTool<T>(caller: McpCaller, toolName: string, hints: ToolAnnotations, work: () => Promise<T>, format: (data: T) => CallToolResult = jsonResult): Promise<CallToolResult> {
  const retryAfterSeconds = countToolCall(caller.keyID);
  if (retryAfterSeconds !== null) {
    return refusal(`This key has made too many calls. Wait ${retryAfterSeconds} seconds, then try again.`);
  }
  if (hints.readOnlyHint !== true && caller.access === "read") {
    return refusal(`${toolName} changes data, and this key can only read. Ask the owner for a key with read and edit access.`);
  }

  try {
    return format(await work());
  } catch (error) {
    return errorResult(error, toolName);
  }
}
