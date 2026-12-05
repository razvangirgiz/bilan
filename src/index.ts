#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { BankDatabase } from "./db/database.js";
import { createBankMcpContext, createBankMcpServer } from "./server.js";

function printHelp(): void {
  console.log(
    [
      "bilan - Local multi-currency Open Banking ledger & MCP server",
      "",
      "Usage:",
      "  bilan                  Start the MCP stdio server (for local AI clients)",
      "  bilan setup            Open the visual local Web UI on http://127.0.0.1:8788",
      "  bilan gateway          Start the HTTP/SSE MCP Gateway on 127.0.0.1:8789 (--tunnel for HTTPS)",
      "  bilan connect          Connect a bank interactively via Enable Banking PSD2 OAuth",
      "  bilan install [client] Auto-install into detected AI apps (Antigravity, Claude, Codex, Cursor, etc.)",
      "  bilan sync [--force]   Sync all connected banks (or --demo / --clear-demo)",
      "  bilan schedule         Manage background auto-sync (status | enable [--preset 2x] | disable)",
      "  bilan --help           Show this help",
      "",
    ].join("\n")
  );
}

async function runMcpServer(): Promise<void> {
  const config = loadConfig();
  const db = new BankDatabase(config.dbPath);
  const ctx = createBankMcpContext(config, db);

  if (config.autoSeedDemo) {
    const existing = db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM accounts`);
    if ((existing?.cnt ?? 0) === 0) {
      await ctx.syncService.seedDemoData();
    }
  }

  // Self-heal any transactions left in an older BASE_CURRENCY
  try {
    await ctx.syncService.recalculateBaseAmounts(config.baseCurrency);
  } catch {
    // Non-fatal startup recalculation failure
  }

  const server = createBankMcpServer(ctx);
  const transport = new StdioServerTransport();

  let closing = false;
  const cleanup = () => {
    if (closing) return;
    closing = true;
    ctx.authServer.close();
    db.close();
  };
  process.on("SIGINT", () => {
    cleanup();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });

  await server.connect(transport);
  console.error(
    `[bilan] running on stdio (base=${config.baseCurrency}, home=${config.homeDir}, enableBanking=${config.enableBanking.configured ? "ready" : "unconfigured"})`
  );
}

async function main(): Promise<void> {
  const subcommand = process.argv[2];
  const rest = process.argv.slice(3);

  if (subcommand === "--help" || subcommand === "-h" || subcommand === "help") {
    printHelp();
    return;
  }

  if (subcommand === "setup") {
    const { runSetupWizardCli } = await import("./cli/setup.js");
    await runSetupWizardCli(rest);
    return;
  }

  if (subcommand === "gateway") {
    const { runGatewayCli } = await import("./cli/gateway.js");
    await runGatewayCli(rest);
    return;
  }

  if (subcommand === "connect") {
    const { runConnectCli } = await import("./cli/connect.js");
    await runConnectCli(rest);
    return;
  }

  if (subcommand === "install") {
    const { runInstallCli } = await import("./cli/install.js");
    await runInstallCli(rest);
    return;
  }

  if (subcommand === "schedule") {
    const { runScheduleCli } = await import("./cli/schedule.js");
    await runScheduleCli(rest);
    return;
  }

  if (subcommand === "sync") {
    const { runSyncCli } = await import("./cli/sync.js");
    await runSyncCli(rest);
    return;
  }

  if (!subcommand || subcommand === "serve") {
    await runMcpServer();
    return;
  }

  console.error(`Unknown subcommand: ${subcommand}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error("[bilan] fatal error:", err);
  process.exit(1);
});
