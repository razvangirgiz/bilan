import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { catalog } from "./catalog.js";

export type McpProfile = "full" | "essentials";
type Name = keyof typeof catalog;
type Input<N extends Name> = z.output<ReturnType<(typeof catalog)[N]>["inputSchema"]>;
const essentials = new Set<Name>([
  "overview", "list_accounts", "transactions", "sync_status",
  "cashflow", "cashflow_forecast", "can_afford", "upcoming_charges",
  "budget_status", "weekly_briefing", "list_uncategorized", "unmarked_transfers",
]);

// Only static schemas cross requests. Policies, callbacks, results and even
// the list of available tools belong to the individual server below.
const definitions = new Map<Name, { schema: z.ZodObject; tool: Tool }>();
function definition(name: Name) {
  let def = definitions.get(name);
  if (!def) {
    const { inputSchema: schema, ...metadata } = catalog[name]();
    const inputSchema = z.toJSONSchema(schema, { io: "input", target: "draft-7" }) as Tool["inputSchema"];
    def = { schema, tool: { name, ...metadata, inputSchema } };
    definitions.set(name, def);
  }
  return def;
}

export function errorResult(
  message: string,
  code: "INVALID_ARGUMENTS" | "TOOL_UNAVAILABLE" | "TOOL_ERROR" = "TOOL_ERROR",
  hint?: string
) {
  const error = { code, message, ...(hint ? { hint } : {}) };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ error }) }],
    structuredContent: { error },
  };
}

function inputError(name: Name, error: z.ZodError) {
  const messages = error.issues.slice(0, 3).map(issue =>
    (issue.path.length ? issue.path.join(".") + " — " : "") + issue.message
  );
  const unknown = error.issues.some(i => i.code === "unrecognized_keys" && !i.path.length);
  const fields = Object.keys(definition(name).schema.shape);
  const hint = unknown
    ? (fields.length ? "Supported fields for " + name + " are " + fields.join(", ") + "." : "Call " + name + " with {}.")
    : "Correct the indicated fields using the " + name + " schema and retry.";
  return errorResult(messages.join(". "), "INVALID_ARGUMENTS", hint);
}

/** Use the SDK's public request handlers so invalid arguments get the same
 * machine-readable errors and audit trail as failures inside a tool. */
export function createToolRegistry(
  server: McpServer,
  { profile, allowLedgerWrites }: { profile: McpProfile; allowLedgerWrites: boolean },
  audit: (name: Name, status: "ok" | "error") => void
) {
  const handlers = new Map<string, {
    name: Name;
    call: (args: Record<string, unknown>) => Promise<CallToolResult>;
  }>();
  server.server.registerCapabilities({ tools: {} });
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: Array.from(handlers.values(), ({ name }) => {
      const { tool } = definition(name);
      // Marking a weekly briefing delivered is a local write. Never change
      // the shared metadata when describing a particular session.
      if (name === "weekly_briefing" && allowLedgerWrites) {
        return { ...tool, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } };
      }
      return tool;
    }),
  }));
  server.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const tool = handlers.get(params.name);
    if (!tool) {
      return errorResult("This tool is unavailable in this session.", "TOOL_UNAVAILABLE", "Choose a tool from tools/list.");
    }
    let result: CallToolResult;
    try {
      result = await tool.call(params.arguments ?? {});
    } catch (error) {
      result = errorResult(error instanceof Error ? error.message : String(error));
    }
    audit(tool.name, result.isError ? "error" : "ok");
    return result;
  });

  return function register<N extends Name>(
    name: N,
    call: (args: Input<N>) => Promise<CallToolResult>
  ) {
    if (profile === "essentials" && !essentials.has(name)) return;
    if (handlers.has(name)) throw new Error("Duplicate MCP tool " + name);
    handlers.set(name, {
      name,
      async call(args) {
        const parsed = definition(name).schema.safeParse(args);
        if (!parsed.success) return inputError(name, parsed.error);
        // The map erases the key-specific Zod type, retained above for callers.
        return call(parsed.data as Input<N>);
      },
    });
  };
}
