#!/usr/bin/env node
import { loadConfig } from "../config.js";
import { BankDatabase } from "../db/database.js";
import type { SyncConnectionResult } from "../engine/sync.js";
import { createBankMcpContext } from "../server.js";
import {
  activity,
  heading,
  line,
  mark,
  padEnd,
  paint,
  plural,
  sep,
  termCaps,
  type Activity,
  type Mark,
} from "./term.js";

function resultLine(r: SyncConnectionResult, nameWidth: number): string {
  const name = padEnd(r.bankName, nameWidth + 3);
  let kind: Mark;
  let detail: string;
  switch (r.status) {
    case "success": {
      kind = "ok";
      const fresh =
        r.transactionsAdded > 0 ? paint.ink(`+${r.transactionsAdded} new`) : paint.dim("up to date");
      detail = `${padEnd(plural(r.accountsSynced, "account"), 14)}${padEnd(fresh, 13)}${
        r.transactionsUpdated > 0 ? paint.dim(`${r.transactionsUpdated} updated`) : ""
      }`.trimEnd();
      break;
    }
    case "skipped_rate_limit":
      kind = "skip";
      detail = paint.dim("synced recently, skipped (--force to sync anyway)");
      break;
    case "already_running":
      kind = "skip";
      detail = paint.dim("already syncing in another process");
      break;
    case "expired":
      kind = "warn";
      detail = paint.warn("consent expired: reconnect it in bilan setup");
      break;
    default:
      kind = "err";
      detail = paint.err(r.message ?? "sync failed");
  }
  return `${mark(kind)} ${r.status === "skipped_rate_limit" || r.status === "already_running" ? paint.mute(name) : name}${detail}`;
}

/**
 * Shared sync CLI entrypoint suitable for `bilan sync`, `npm run sync`,
 * macOS LaunchAgent autosync, and cron.
 *
 * On a terminal it draws one line per bank; piped, scheduled or with --json it
 * prints the raw results as JSON, exactly as before.
 */
export async function runSyncCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = new Set(argv);
  const clearDemo = args.has("--clear-demo");
  const force = args.has("--force");
  const pretty = termCaps().tty && !args.has("--json");

  const config = loadConfig();
  const db = new BankDatabase(config.dbPath);
  const ctx = createBankMcpContext(config, db);

  try {
    // Cleanup only, for ledgers that loaded demo accounts in 1.0: there is no way to add them anymore
    if (clearDemo) {
      const res = ctx.syncService.clearDemoData();
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (!pretty) {
      const results = await ctx.syncService.syncAll({ force });
      if (results.length === 0) {
        console.log(
          "No connected banks yet. Run `bilan setup` or `bilan connect` to link a bank."
        );
        return;
      }
      console.log(JSON.stringify(results, null, 2));
      return;
    }

    heading("sync");
    const nameWidth = Math.max(
      12,
      ...db
        .all<{ bank_name: string }>(`SELECT bank_name FROM connections WHERE provider IN ('enable_banking', 'mock')`)
        .map((c) => c.bank_name.length)
    );

    let current: Activity | null = activity(paint.mute("Refreshing exchange rates"));
    const results = await ctx.syncService.syncAll({
      force,
      onConnectionStart: (bankName) => {
        current?.stop();
        current = activity(`${padEnd(bankName, nameWidth + 3)}${paint.dim("syncing")}`);
      },
      onConnectionDone: (result) => {
        current?.done(resultLine(result, nameWidth));
        current = null;
      },
    });
    (current as Activity | null)?.stop();

    if (results.length === 0) {
      line("No connected banks yet.");
      line(`${paint.mute("Next")}  Run ${paint.ink("bilan setup")} to connect your first bank`);
      line();
      return;
    }

    const added = results.reduce((n, r) => n + r.transactionsAdded, 0);
    const transfers = results.reduce((n, r) => n + r.transfersDetected, 0);
    const ruled = results.reduce((n, r) => n + r.rulesMatched, 0);
    const failed = results.filter((r) => r.status === "error" || r.status === "expired").length;

    const bits = [added > 0 ? paint.ink(`${plural(added, "new transaction")}`) : "Nothing new"];
    if (transfers > 0) bits.push(`${plural(transfers, "transfer")} matched`);
    if (ruled > 0) bits.push(`${ruled} auto-categorized`);
    if (failed > 0) bits.push(paint.warn(`${plural(failed, "bank")} to check`));
    line();
    line(bits.join(paint.dim(sep())));
    line();
    if (failed > 0) process.exitCode = 1;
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
