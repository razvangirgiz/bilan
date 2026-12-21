#!/usr/bin/env node
import { loadConfig } from "../config.js";
import { BankDatabase } from "../db/database.js";
import { getLatestWeeklyBriefing } from "../engine/briefing.js";
import { createBankMcpContext } from "../server.js";
import { heading, line, mark, paint, termCaps } from "./term.js";

/**
 * CLI entrypoint for `bilan briefing [--entity <id>] [--json]`.
 * Prints the weekly financial briefing and forecast and stamps it as delivered.
 */
export async function runBriefingCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const asJson = argv.includes("--json");
  let entity: string | undefined;
  const entityIdx = argv.indexOf("--entity");
  if (entityIdx >= 0 && argv[entityIdx + 1]) {
    entity = argv[entityIdx + 1];
  }

  const config = loadConfig();
  const db = new BankDatabase(config.dbPath);
  const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });

  try {
    const briefing = getLatestWeeklyBriefing(db, ctx.fx, config.baseCurrency, {
      entity,
      persist: true,
      markDelivered: true,
    });

    if (asJson || !termCaps().tty) {
      console.log(JSON.stringify(briefing, null, 2));
      return;
    }

    const ccy = briefing.baseCurrency;
    heading(`weekly briefing (${briefing.weekStart})`);
    line(paint.dim(`Scope: ${briefing.entityScope}  |  Generated: ${briefing.generatedAt.slice(0, 10)}`));
    line();

    // 1. Spending vs Baseline
    const spend = briefing.sections.spendingVsBaseline;
    line(paint.ink("1. Spending vs Baseline"));
    if (spend.driftingCount > 0) {
      for (const c of spend.driftingCategories) {
        line(
          `  ${mark("warn")} ${c.category}: ${c.latestMonthBase.toFixed(0)} ${ccy} vs ${c.baselineMonthlyBase.toFixed(0)} ${ccy}/mo baseline (+${c.vsBaselinePct ?? 0}%, ${c.driftConsecutiveMonths}m streak)`
        );
      }
    } else {
      line(`  ${mark("ok")} No drifting categories this week.`);
    }
    line();

    // 2. Upcoming Next 7 Days
    const up = briefing.sections.upcomingNext7Days;
    line(paint.ink(`2. Upcoming Next 7 Days (${up.chargeCount} items, ${up.totalExpectedBase.toFixed(2)} ${ccy})`));
    if (up.pendingConfirmationCount > 0) {
      line(`  ${mark("warn")} ${up.pendingConfirmationCount} possible subscription charge(s) await confirmation and are excluded from the total.`);
    }
    if (up.charges.length === 0 && !up.pendingConfirmationCount) {
      line(`  ${mark("ok")} No renewals or debt repayments due in the next 7 days.`);
    } else {
      for (const ch of up.charges) {
        line(
          `  - ${ch.expectedDate} (${ch.kind}): ${ch.name}  ${ch.amountNative.toFixed(2)} ${ch.currency}${ch.userNote ? ` [${ch.userNote}]` : ""}`
        );
      }
    }
    line();

    // 3. Income Changes
    const inc = briefing.sections.incomeChanges;
    line(paint.ink("3. Income Changes"));
    if (inc.dropsCount > 0) {
      for (const d of inc.incomeDrops) {
        line(
          `  ${mark("warn")} ${d.source}: ${d.latestMonthBase.toFixed(0)} ${ccy} vs ${d.baselineMonthlyBase.toFixed(0)} ${ccy}/mo (${d.vsBaselinePct ?? 0}%)`
        );
      }
    } else {
      line(`  ${mark("ok")} Income sources steady across ${inc.sourcesCount} tracked source(s).`);
    }
    line();

    // 4. Wish List Updates
    const wl = briefing.sections.wishlistUpdates;
    line(paint.ink("4. Wish List"));
    for (const owner of wl.byEntity) {
      const available = owner.maximumFreeMoneyBase == null ? "Check details" :
        owner.freeMoneyNowBase.toFixed(2) + " " + ccy + " after reserve and payments";
      line(`  ${owner.entityName}: ${available} (through ${owner.windowEnd})`);
    }
    line(`  Normalized surplus: ${wl.normalizedMonthlySurplusBase.toFixed(2)} ${ccy}/mo`);
    for (const message of new Set(wl.planningIssues.map(i=>i.message))) {
      line(`  ${mark("warn")} ${message}`);
    }
    if (wl.newlyAffordableCount > 0) {
      for (const item of wl.affordableItems) {
        line(`  ${mark("ok")} Affordable now: ${item.name} (${item.price.toFixed(2)} ${item.currency})`);
      }
    } else {
      line(`  ${mark("skip")} No wish list items reached full coverage yet.`);
    }
    line();

    // 5. Action Items
    const act = briefing.sections.actionItems;
    line(paint.ink("5. Waiting for Review"));
    line(
      `  Alerts: ${act.openAlertsCount}  |  Unmarked transfers: ${act.unmarkedTransfersCount}  |  Import reviews: ${act.pendingImportReviewsCount}  |  Pending subs: ${act.pendingSubscriptionConfirmationsCount} (${act.pendingYearlyConfirmationsCount} yearly)  |  Uncategorized: ${act.uncategorizedTransactionsCount}`
    );
    line();
    line(paint.ink("6. Cash forecast · next 30 days"));
    for (const f of briefing.sections.forecast) {
      const low = f.minimumBalanceBase === null ? "Check balances and rates" :
        `Low ${f.minimumBalanceBase.toFixed(2)} ${ccy} on ${f.minimumDate}`;
      line(`  ${f.entityName}: ${low} (reserve ${f.safetyBufferBase.toFixed(2)} ${ccy})`);
      if (f.firstBelowReserve) {
        const d = f.firstBelowReserve;
        line(`  ${mark("warn")} ${d.date} · ${d.name} leaves ${d.shortfallBase.toFixed(2)} ${ccy} below reserve`);
      }
      if (f.firstAccountShortfall) {
        const d = f.firstAccountShortfall;
        line(`  ${mark("warn")} ${d.date} · ${d.accountId} short by ${d.shortfallBase.toFixed(2)} ${ccy} after ${d.name}`);
      }
      for (const message of new Set(f.issues.map(i=>i.message))) line(`  ${mark("warn")} ${message}`);
    }
    line();
  } finally {
    db.close();
  }
}
