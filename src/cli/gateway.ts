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
import { activity, heading, line, mark, paint, plural, printWordmark, reveal, sep, table, termCaps } from "./term.js";

function readFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

export async function runGatewayCli(args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    heading("gateway");
    line("HTTP gateway for AI apps that cannot run bilan locally.");
    line();
    for (const row of table([
      { cells: [paint.ink("--port <num>"), "Local port, default 8789"] },
      { cells: [paint.ink("--tunnel"), "Expose it over a Cloudflare HTTPS tunnel"] },
      { cells: [paint.ink("--create-key <name>"), "Mint a key on startup, shown once"] },
      { cells: [paint.ink("--scope <mode>"), "read_only (default) or read_write"] },
      { cells: [paint.ink("--entity <slug|all>"), "Lock the key to one entity, default all"] },
    ])) {
      line(row);
    }
    line();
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

  const starting = gateway.start();
  starting.catch(() => {});

  line();
  await printWordmark();
  line();
  let status: Awaited<typeof starting>;
  try {
    status = await starting;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
      line(`${mark("warn")} Port ${port} is busy. The gateway may already be running (bilan setup starts one too).`);
      line(`${paint.mute("Next")}  Pick another port with --port`);
      line();
      ctx.authServer.close();
      db.close();
      process.exit(1);
    }
    throw err;
  }
  line(paint.mute("Gateway for AI apps that connect over HTTP. Every key is scoped."));
  line();

  const rows: Array<{ mark: "ok"; cells: string[] }> = [
    { mark: "ok", cells: [paint.mute("MCP"), paint.ink(status.localMcpUrl), paint.dim("streamable HTTP")] },
    { mark: "ok", cells: [paint.mute("SSE"), status.localSseUrl, paint.dim("older clients")] },
    { mark: "ok", cells: [paint.mute("Health"), `http://${status.host}:${status.port}/health`, ""] },
  ];
  await reveal(table(rows));

  let activeMcpUrl = status.localMcpUrl;

  if (enableTunnel) {
    const opening = activity(paint.mute("Opening the Cloudflare HTTPS tunnel"));
    const envVars = parseDotEnv(path.join(config.homeDir, ".env"));
    let tunnelStatus;
    try {
      tunnelStatus = await tunnel.start(status.port, {
        namedToken:
          process.env.CLOUDFLARE_TUNNEL_TOKEN ?? envVars.CLOUDFLARE_TUNNEL_TOKEN,
        namedPublicUrl:
          process.env.CLOUDFLARE_TUNNEL_PUBLIC_URL ??
          envVars.CLOUDFLARE_TUNNEL_PUBLIC_URL,
      });
    } finally {
      opening.stop();
    }
    if (tunnelStatus.mcpUrl) {
      activeMcpUrl = tunnelStatus.mcpUrl;
      const tunnelRows: Array<{ mark: "ok"; cells: string[] }> = [
        { mark: "ok", cells: [paint.mute("Public MCP"), paint.ink(tunnelStatus.mcpUrl)] },
      ];
      if (tunnelStatus.sseUrl) {
        tunnelRows.push({ mark: "ok", cells: [paint.mute("Public SSE"), tunnelStatus.sseUrl] });
      }
      for (const row of table(tunnelRows)) line(row);
    } else {
      line(`${mark("ok")} Cloudflare named tunnel connected`);
    }
  }

  line();
  if (mintedSecret) {
    line(
      `${paint.ink("New key")} ${mintedSecret.name}${paint.dim(sep())}${mintedSecret.scope}${paint.dim(sep())}${mintedSecret.entityLabel}`
    );
    line(paint.warn("Shown once. Copy it now."));
    line();
    line(`Authorization: Bearer ${paint.ink(mintedSecret.plaintext)}`);
    line();
    line(paint.mute("Remote MCP config"));
    const snippet = JSON.stringify(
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
    );
    // Unindented on purpose when piped, so the JSON can be captured as is
    if (termCaps().tty) {
      for (const row of snippet.split("\n")) line(row);
    } else {
      console.log(snippet);
    }
  } else if (activeTokens.length === 0) {
    line("No keys yet, so no AI app can read through the gateway.");
    line(`${paint.mute("Next")}  ${paint.ink('bilan gateway --create-key "Hark" --scope read_only')}`);
    line(`      ${paint.dim("or open bilan setup, AI apps")}`);
  } else {
    line(`${plural(activeTokens.length, "active key")}${paint.dim(sep())}manage them in bilan setup, AI apps`);
  }

  line();
  line(paint.dim(`Bound to 127.0.0.1${enableTunnel ? " behind the tunnel" : " only"}${sep()}Ctrl+C to stop`));
  line();

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    if (termCaps().tty) process.stdout.write("\r\x1b[2K");
    line(paint.dim("Gateway stopped."));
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
