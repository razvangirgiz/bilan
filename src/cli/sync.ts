#!/usr/bin/env node
import { loadConfig } from "../config.js";
import { BankDatabase } from "../db/database.js";
import { createBankMcpContext } from "../server.js";

/**
 * Shared sync CLI entrypoint suitable for `bilan sync`, `npm run sync`,
 * macOS LaunchAgent autosync, and cron.
 */
export async function runSyncCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = new Set(argv);
  const isDemo = args.has("--demo");
  const clearDemo = args.has("--clear-demo");
  const force = args.has("--force");

  const config = loadConfig();
  const db = new BankDatabase(config.dbPath);
  const ctx = createBankMcpContext(config, db);

  try {
    if (clearDemo) {
      const res = ctx.syncService.clearDemoData();
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (isDemo) {
      const res = await ctx.syncService.seedDemoData();
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    const results = await ctx.syncService.syncAll({ force });
    if (results.length === 0) {
      console.log(
        "No connected banks yet. Run `bilan setup` or `bilan connect` to link a bank, or `bilan sync --demo` to load demo data."
      );
      return;
    }
    console.log(JSON.stringify(results, null, 2));
  } finally {
    ctx.authServer.close();
    db.close();
  }
}

const isDirectRun =
  process.argv[1]?.endsWith("sync.ts") || process.argv[1]?.endsWith("sync.js");
if (isDirectRun) {
  runSyncCli().catch((err) => {
    console.error("[bilan sync] error:", err);
    process.exit(1);
  });
}
