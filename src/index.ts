#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { BankDatabase } from "./db/database.js";
import { createBankMcpContext, createBankMcpServer } from "./server.js";

async function printHelp(): Promise<void> {
  const { heading, line, paint, table } = await import("./cli/term.js");
  heading("your money, readable by your AI");
  const rows = table([
    { cells: [paint.ink("bilan setup"), "Open the admin in your browser: key, banks, AI apps"] },
    { cells: [paint.ink("bilan sync"), "Pull new transactions from your banks (--force, --json)"] },
    { cells: [paint.ink("bilan briefing"), "Print your weekly financial briefing (--entity, --json)"] },
    { cells: [paint.ink("bilan connect"), "Connect a bank from the terminal"] },
    { cells: [paint.ink("bilan install [app]"), "Add bilan to your AI apps (list to see them)"] },
    { cells: [paint.ink("bilan schedule"), "Background sync: status, enable 2x, disable"] },
    { cells: [paint.ink("bilan gateway"), "HTTP gateway for remote AI apps (--tunnel)"] },
    { cells: [paint.ink("bilan"), "Run the MCP server on stdio, for local AI apps"] },
  ]);
  for (const row of rows) line(row);
  line();
  line(paint.dim("Local and read-only. Data lives in ~/.bilan"));
  line();
}

async function runMcpServer(): Promise<void> {
  const config = loadConfig();
  const db = new BankDatabase(config.dbPath);
  const ctx = createBankMcpContext(config, db);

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
    await printHelp();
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

  if (subcommand === "briefing") {
    const { runBriefingCli } = await import("./cli/briefing.js");
    await runBriefingCli(rest);
    return;
  }

  if (!subcommand || subcommand === "serve") {
    await runMcpServer();
    return;
  }

  console.error(`Unknown subcommand: ${subcommand}`);
  await printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error("[bilan] fatal error:", err);
  process.exit(1);
});
