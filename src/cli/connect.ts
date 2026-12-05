#!/usr/bin/env node
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { loadConfig } from "../config.js";
import { BankDatabase } from "../db/database.js";
import { resolveEntity } from "../engine/entities.js";
import { createBankMcpContext } from "../server.js";
import { activity, heading, line, mark, paint, plural, table, tildify } from "./term.js";

/**
 * Interactive CLI to connect real banks via Enable Banking PSD2 OAuth:
 *   bilan connect
 *   bilan connect --country RO --search Transilvania
 *   bilan connect --country GB --search Monzo --entity "Acme UK Ltd" --psu-type business
 */
export async function runConnectCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const config = loadConfig();
  const db = new BankDatabase(config.dbPath);
  const ctx = createBankMcpContext(config, db);

  if (!ctx.enableBanking.isConfigured()) {
    heading("connect");
    line(`${mark("warn")} Your Enable Banking key is missing.`);
    line(`${paint.mute("Next")}  Run ${paint.ink("bilan setup")} and drop the .pem file in the browser`);
    line();
    line(paint.mute("Or by hand"));
    for (const row of table([
      { cells: [paint.dim("1"), "Create a free app at https://enablebanking.com (Applications, Production)"] },
      { cells: [paint.dim("2"), `Redirect URI  ${config.enableBanking.redirectUri}`] },
      { cells: [paint.dim("3"), `Private key   ${tildify(config.enableBanking.privateKeyPath)} (chmod 600)`] },
      { cells: [paint.dim("4"), `ENABLE_BANKING_APP_ID in ${tildify(config.homeDir)}/.env`] },
    ], 2)) line(row);
    line();
    ctx.authServer.close();
    db.close();
    process.exit(1);
  }

  const getFlag = (name: string): string | undefined => {
    const idx = argv.indexOf(name);
    return idx !== -1 ? argv[idx + 1] : undefined;
  };

  const entityFlag = getFlag("--entity");
  const targetEntity = entityFlag ? resolveEntity(db, entityFlag) : undefined;
  if (entityFlag && !targetEntity) {
    console.error(`Entity not found: ${entityFlag}`);
    ctx.authServer.close();
    db.close();
    process.exit(1);
  }

  const rawPsu = getFlag("--psu-type")?.toLowerCase();
  const psuType: "personal" | "business" =
    rawPsu === "business" || (!rawPsu && targetEntity?.kind === "business")
      ? "business"
      : "personal";

  const rl = readline.createInterface({ input, output });
  const ask = (label: string, hint: string) =>
    rl.question(`  ${paint.ink(label)} ${paint.dim(hint)} `);
  heading("connect");
  try {
    const country = (
      getFlag("--country") ??
      (await ask("Country", "RO, GB, LT for Revolut, BE for Wise [RO]"))
    )
      .trim()
      .toUpperCase() || "RO";

    const search = (
      getFlag("--search") ??
      (await ask("Bank", "part of its name, e.g. Transilvania"))
    ).trim();

    line();
    const searching = activity(paint.mute(`Searching banks in ${country}`));
    let banks;
    try {
      banks = await ctx.enableBanking.listBanks(country, search || undefined);
    } finally {
      searching.stop();
    }

    if (banks.length === 0) {
      line(`${mark("skip")} No bank matches${search ? ` "${search}"` : ""} in ${country}.`);
      line(`${paint.mute("Next")}  Try another country: LT or RO for Revolut, BE or GB for Wise, GB for Monzo`);
      line();
      return;
    }

    const shown = banks.slice(0, 20);
    for (const row of table(
      shown.map((b, idx) => ({
        cells: [
          paint.mute(String(idx + 1).padStart(2)),
          b.name,
          paint.dim(b.country),
          paint.dim(`consent up to ${plural(Math.round(b.maxConsentSeconds / 86400), "day")}`),
        ],
      })),
      2
    )) {
      line(row);
    }
    line();

    const pickStr = await ask("Pick", `1-${shown.length}`);
    const pickIdx = Number.parseInt(pickStr.trim(), 10) - 1;
    if (!Number.isInteger(pickIdx) || pickIdx < 0 || pickIdx >= shown.length) {
      line(paint.dim("Nothing picked."));
      line();
      return;
    }

    const chosen = shown[pickIdx];
    line();
    const starting = activity(paint.mute(`Asking ${chosen.name} for read-only access`));
    let started;
    try {
      started = await ctx.authServer.startBankAuth({
      bankName: chosen.name,
      country: chosen.country,
      psuType,
      defaultEntityId: targetEntity?.id,
      });
    } finally {
      starting.stop();
    }

    line(`Open this link and approve in your banking app ${paint.dim(`(${psuType}, read-only)`)}`);
    line();
    line(paint.ink(started.authUrl));
    line();

    let result;
    if (started.mode === "manual_paste") {
      line(paint.mute(`After approval your browser lands on ${started.callbackUrl}?code=...`));
      line(paint.dim("A localhost TLS warning there is normal: copy the full address from the address bar."));
      line();
      const pasted = await ask("Paste", "the full address");
      result = await ctx.authServer.completeWithCallback(pasted, {
        bankName: chosen.name,
        country: chosen.country,
      });
    } else {
      const waiting = activity(
        `${paint.mute("Waiting for your approval")} ${paint.dim("up to 10 minutes")}`
      );
      try {
        result = await started.completion;
      } finally {
        waiting.stop();
      }
    }

    line();
    line(
      `${mark("ok")} ${paint.ink(result.bankName)} connected${paint.dim("   ")}${plural(result.accountsSynced, "account")}   ${plural(result.transactionsAdded, "transaction")}`
    );
    line(`${paint.mute("Next")}  Ask your AI about your money, or open ${paint.ink("bilan setup")}`);
    line();
  } finally {
    rl.close();
    ctx.authServer.close();
    db.close();
  }
}

const isDirectRun =
  process.argv[1]?.endsWith("connect.ts") || process.argv[1]?.endsWith("connect.js");
if (isDirectRun) {
  runConnectCli().catch((err) => {
    console.error("Connection error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
