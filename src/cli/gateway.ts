import path from "node:path";
import { loadConfig, parseDotEnv } from "../config.js";
import { BankDatabase } from "../db/database.js";
import {
  createAgentToken,
  listAgentTokens,
  type AgentTokenScope,
} from "../engine/tokens.js";
import { McpHttpGateway } from "../gateway/mcp-http.js";
import { CloudflareTunnelManager } from "../gateway/tunnel.js";
import { createBankMcpContext } from "../server.js";

function readFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

export async function runGatewayCli(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(
      [
        "bilan gateway - Universal HTTP/SSE MCP Gateway for local & cloud AI agents",
        "",
        "Usage:",
        "  bilan gateway [options]",
        "",
        "Options:",
        "  --port <num>               Local loopback port (default: 8789)",
        "  --tunnel                   Expose securely via Cloudflare HTTPS Tunnel",
        "  --create-key <name>        Mint a new API key on startup (prints secret once)",
        "  --scope <mode>             Key scope: read_only (default) | read_write",
        "  --entity <slug|all>        Lock minted key to one entity (default: all)",
        "",
      ].join("\n")
    );
    return;
  }

  const rawPort = readFlag(args, "--port");
  const port = rawPort ? Number.parseInt(rawPort, 10) : 8789;
  if (!Number.isFinite(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid --port value: ${rawPort}`);
  }

  const enableTunnel = args.includes("--tunnel");
  const createKeyName = readFlag(args, "--create-key");
  const rawScope = readFlag(args, "--scope");
  const scope: AgentTokenScope =
    rawScope === "read_write" ? "read_write" : "read_only";
  const entityScope = readFlag(args, "--entity") ?? null;

  const config = loadConfig();
  const db = new BankDatabase(config.dbPath);
  const ctx = createBankMcpContext(config, db);

  let mintedSecret: { name: string; plaintext: string; scope: string; entityLabel: string } | null = null;
  if (createKeyName) {
    const created = createAgentToken(db, {
      name: createKeyName,
      scope,
      entityScope,
    });
    mintedSecret = {
      name: created.token.name,
      plaintext: created.plaintext,
      scope: created.token.scope,
      entityLabel: created.token.entityLabel,
    };
  }

  const activeTokens = listAgentTokens(db).filter((t) => t.active);
  const gateway = new McpHttpGateway({
    getContext: () => ctx,
    port,
  });
  const tunnel = new CloudflareTunnelManager();

  const status = await gateway.start();

  console.log("");
  console.log("  bilan Universal MCP Gateway");
  console.log(`  Streamable HTTP : ${status.localMcpUrl}`);
  console.log(`  Legacy SSE      : ${status.localSseUrl}`);
  console.log(`  Health check    : http://${status.host}:${status.port}/health`);

  let activeMcpUrl = status.localMcpUrl;

  if (enableTunnel) {
    console.log("  Starting Cloudflare HTTPS Tunnel...");
    const envVars = parseDotEnv(path.join(config.homeDir, ".env"));
    const tunnelStatus = await tunnel.start(status.port, {
      namedToken:
        process.env.CLOUDFLARE_TUNNEL_TOKEN ?? envVars.CLOUDFLARE_TUNNEL_TOKEN,
      namedPublicUrl:
        process.env.CLOUDFLARE_TUNNEL_PUBLIC_URL ??
        envVars.CLOUDFLARE_TUNNEL_PUBLIC_URL,
    });
    if (tunnelStatus.mcpUrl) {
      activeMcpUrl = tunnelStatus.mcpUrl;
      console.log(`  Public HTTPS MCP: ${tunnelStatus.mcpUrl}`);
      console.log(`  Public HTTPS SSE: ${tunnelStatus.sseUrl}`);
    } else {
      console.log("  Cloudflare Named Tunnel connected.");
    }
  }

  if (mintedSecret) {
    console.log("");
    console.log(`  New API key created (${mintedSecret.name}, ${mintedSecret.scope}, ${mintedSecret.entityLabel})`);
    console.log("  Copy now (shown once):");
    console.log(`  Authorization: Bearer ${mintedSecret.plaintext}`);
    console.log("");
    console.log("  Remote MCP config snippet:");
    console.log(
      JSON.stringify(
        {
          mcpServers: {
            bilan: {
              url: activeMcpUrl,
              headers: {
                Authorization: `Bearer ${mintedSecret.plaintext}`,
              },
            },
          },
        },
        null,
        2
      )
    );
  } else if (activeTokens.length === 0) {
    console.log("");
    console.log("  No active API keys yet.");
    console.log('  Create one via Web UI (bilan setup -> 3. AI apps) or run:');
    console.log('  bilan gateway --create-key "Hark" --scope read_only');
  } else {
    console.log(`  Active API keys : ${activeTokens.length}`);
  }

  console.log("");
  console.log("  Press Ctrl+C to stop.");

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log("\n  Stopping gateway...");
    await tunnel.stop();
    await gateway.stop();
    ctx.authServer.close();
    db.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  // Keep event loop alive until signal
  await new Promise<void>(() => {});
}
