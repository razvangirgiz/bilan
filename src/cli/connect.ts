#!/usr/bin/env node
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { loadConfig } from "../config.js";
import { BankDatabase } from "../db/database.js";
import { resolveEntity } from "../engine/entities.js";
import { createBankMcpContext } from "../server.js";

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
    console.error(
      [
        "Enable Banking is not configured yet.",
        "Run `bilan setup` to drop your .pem key visually, or configure manually:",
        "1. Create a free app at https://enablebanking.com -> Control Panel -> Applications (Production)",
        `2. Set Redirect URI to: ${config.enableBanking.redirectUri}`,
        `3. Save your private key to: ${config.enableBanking.privateKeyPath} (chmod 600)`,
        `4. Set ENABLE_BANKING_APP_ID in ${config.homeDir}/.env`,
      ].join("\n")
    );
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
  try {
    const country = (
      getFlag("--country") ??
      (await rl.question(
        "Bank country code (e.g. RO for BT/ING, GB for Monzo, LT/RO for Revolut, BE for Wise) [RO]: "
      ))
    )
      .trim()
      .toUpperCase() || "RO";

    const search = (
      getFlag("--search") ??
      (await rl.question("Search bank name (e.g. Transilvania, ING, Revolut, Wise, Monzo): "))
    ).trim();

    console.log(`\nSearching banks in ${country}${search ? ` matching "${search}"` : ""}...`);
    const banks = await ctx.enableBanking.listBanks(country, search || undefined);

    if (banks.length === 0) {
      console.log(
        "No matching banks found. Try another country code (e.g. LT/RO for Revolut, BE/GB for Wise, GB for Monzo)."
      );
      return;
    }

    const shown = banks.slice(0, 20);
    shown.forEach((b, idx) => {
      const days = Math.round(b.maxConsentSeconds / 86400);
      console.log(`  [${idx + 1}] ${b.name} (${b.country}) - max consent ~${days} days`);
    });

    const pickStr = await rl.question(`\nSelect bank [1-${shown.length}]: `);
    const pickIdx = Number.parseInt(pickStr.trim(), 10) - 1;
    if (!Number.isInteger(pickIdx) || pickIdx < 0 || pickIdx >= shown.length) {
      console.log("Selection cancelled.");
      return;
    }

    const chosen = shown[pickIdx];
    console.log(
      `\nStarting PSD2 read-only authorization for ${chosen.name} (${chosen.country}, ${psuType})...`
    );
    const started = await ctx.authServer.startBankAuth({
      bankName: chosen.name,
      country: chosen.country,
      psuType,
      defaultEntityId: targetEntity?.id,
    });

    console.log("\nOpen this link in your browser and approve in your banking app:\n");
    console.log(`  ${started.authUrl}\n`);

    let result;
    if (started.mode === "manual_paste") {
      console.log(
        `After approval, your browser will redirect to ${started.callbackUrl}?code=...&state=...`
      );
      console.log(
        "(A localhost TLS warning is normal if the local callback server is not active; copy the full URL from the address bar.)\n"
      );
      const pasted = await rl.question("Paste full callback URL: ");
      result = await ctx.authServer.completeWithCallback(pasted, {
        bankName: chosen.name,
        country: chosen.country,
      });
    } else {
      console.log(`Waiting for callback on ${started.callbackUrl} (10 min timeout)...`);
      result = await started.completion;
    }

    console.log(
      `\nConnected! ${result.bankName}: ${result.accountsSynced} account(s), ${result.transactionsAdded} transaction(s) imported.`
    );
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
