import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { HTTPException } from "hono/http-exception";
import { reportError } from "../lib/errorReporting";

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

/**
 * Runs a tool's work and sends the result as JSON, or the error as a readable message.
 * @param toolName The tool being run
 * @param work The work to run
 * @returns The tool result
 */
export async function respond(toolName: string, work: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return jsonResult(await work());
  } catch (error) {
    return errorResult(error, toolName);
  }
}
