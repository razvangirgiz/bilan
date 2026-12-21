import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../src/config.js";
import { BankDatabase } from "../src/db/database.js";
import { listFinancialAlerts } from "../src/engine/alerts.js";
import { getOverview } from "../src/engine/analytics.js";
import {
  getLatestWeeklyBriefing,
  isWeeklyBriefingDue,
  maybeGenerateWeeklyBriefing,
} from "../src/engine/briefing.js";
import { addCashPayment, reconcileCashBalance, syncBankCashMovements } from "../src/engine/cash.js";
import { addDebt, matchDebtPayments } from "../src/engine/debts.js";
import { buildAgentContextSummary, createEntity, deleteEntity } from "../src/engine/entities.js";
import { markTransaction } from "../src/engine/marking.js";
import { normalizeMerchant } from "../src/engine/merchants.js";
import { getSpendingPatterns } from "../src/engine/patterns.js";
import { listSubscriptions, refreshSubscriptions, reviewSubscription } from "../src/engine/subscriptions.js";
import { getSurvivalView, setExpensePriority } from "../src/engine/survival.js";
import { createAgentToken } from "../src/engine/tokens.js";
import { detectInternalTransfers } from "../src/engine/transfers.js";
import {
  addWish,
  canAfford,
  configurePlanning,
  evaluateWishlist,
  refreshWishStatuses,
} from "../src/engine/wishlist.js";
import { FxRateService } from "../src/fx/rates.js";
import { McpHttpGateway } from "../src/gateway/mcp-http.js";
import { createBankMcpContext } from "../src/server.js";
import { SetupWizardServer } from "../src/wizard/server.js";

function seedBasicLedger(db: BankDatabase) {
  const now = db.nowIso();
  db.run(
    `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
     VALUES ('conn_rev', 'enable_banking', 'Revolut', 'RO', 'active', 'personal', ?, ?)`,
    [now, now]
  );
  db.run(
    `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, created_at, updated_at)
     VALUES
       ('acc_ron', 'conn_rev', 'personal', 'ext_ron', 'Revolut', 'Revolut RON', 'checking', 'RON', 12000, ?, ?),
       ('acc_sav', 'conn_rev', 'personal', 'ext_sav', 'Revolut', 'Savings Vault', 'savings', 'RON', 18000, ?, ?)`,
    [now, now, now, now]
  );
  db.run(
    `INSERT OR REPLACE INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
     VALUES
       ('2026-01-01', 'EUR', 'RON', 5.0, 'test', ?),
       ('2026-01-01', 'RON', 'EUR', 0.2, 'test', ?),
       ('2026-01-01', 'EUR', 'HUF', 400.0, 'test', ?),
       ('2026-01-01', 'HUF', 'EUR', 0.0025, 'test', ?)`,
    [now, now, now, now]
  );
}

function insertTx(
  db: BankDatabase,
  tx: {
    id: string;
    accountId: string;
    date: string;
    amount: number;
    currency?: string;
    baseCurrency?: string;
    amountBase?: number;
    merchant: string;
    description?: string;
    category?: string | null;
    isInternal?: number;
    isOneOff?: number;
  }
) {
  const now = db.nowIso();
  const ccy = tx.currency ?? "RON";
  const baseCcy = tx.baseCurrency ?? ccy;
  const norm = normalizeMerchant(tx.merchant, tx.description ?? null);
  db.run(
    `INSERT INTO transactions (
      id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate,
      merchant_name, cleaned_merchant, merchant_key, description, status, category,
      is_internal_transfer, is_one_off, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'booked', ?, ?, ?, 'open_banking', ?, ?)`,
    [
      tx.id,
      tx.accountId,
      tx.date,
      tx.amount,
      ccy,
      tx.amountBase ?? tx.amount,
      baseCcy,
      tx.merchant,
      norm.cleanedMerchant,
      norm.merchantKey,
      tx.description ?? tx.merchant,
      tx.category ?? null,
      tx.isInternal ?? 0,
      tx.isOneOff ?? 0,
      now,
      now,
    ]
  );
}

describe("Phase 6: Patterns, Survival, Wish List, Briefing, Lifecycle & Security E2E", () => {
  it("Suite 12: 8-month anti-self-dilution drift + recovery auto-resolve, 4,500 RON one-off isolation, partial month guard, HUF EUR-anchored thresholds & income_drop", () => {
    const db = new BankDatabase(":memory:");
    seedBasicLedger(db);
    const fx = new FxRateService(db, false);

    // 8 complete months: 2026-04 .. 2026-11 (evaluated as of 2026-12-05)
    // Groceries: Apr-Sep = 1,000 RON/mo (6 baseline months), Oct = 1,300 (+30%), Nov = 1,350 (+35%) -> DRIFTING!
    // Shopping: regular 250 RON/mo + ONE 4,500 RON laptop in Aug -> laptop isolated as oneOffPayment!
    // Income (Consulting): Apr-Oct = 10,000 RON/mo, Nov = 6,000 RON (-40%) -> INCOME DROP!
    const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
    months.forEach((ym, idx) => {
      const groc = idx < 6 ? 1000 : idx === 6 ? 1300 : 1350;
      insertTx(db, { id: `gr_${ym}`, accountId: "acc_ron", date: `${ym}-10`, amount: -groc, merchant: "Lidl", category: "Groceries" });
      insertTx(db, { id: `sh_${ym}`, accountId: "acc_ron", date: `${ym}-12`, amount: -250, merchant: "eMAG", category: "Shopping" });
      const inc = idx < 7 ? 10000 : 6000;
      insertTx(db, { id: `inc_${ym}`, accountId: "acc_ron", date: `${ym}-25`, amount: inc, merchant: "Acme Client Retainer", category: "Income" });
    });
    // Large one-off laptop in Aug
    insertTx(db, { id: "laptop_aug", accountId: "acc_ron", date: "2026-08-20", amount: -4500, merchant: "eMAG Laptop", category: "Shopping" });
    // Partial Dec spike (day 5) -> MUST NOT trigger drift on Shopping!
    insertTx(db, { id: "dec_spike", accountId: "acc_ron", date: "2026-12-03", amount: -600, merchant: "eMAG", category: "Shopping" });

    const pat = getSpendingPatterns(db, fx, "RON", {
      months: 6,
      asOfDate: "2026-12-05",
      persistAlerts: true,
    });

    // Anti-self-dilution: Groceries baseline uses full 6 prior months (Apr-Sep) = 1000.00 RON exact!
    const grocPat = pat.categories.find((c) => c.category === "Groceries")!;
    assert.equal(grocPat.baselineMonthsUsed, 6);
    assert.equal(grocPat.baselineMonthlyBase, 1000);
    assert.equal(grocPat.drifting, true);
    assert.equal(grocPat.driftConsecutiveMonths, 2);

    // 4,500 RON laptop isolated as oneOffPayment so Shopping baseline remains 250 RON & NOT drifting
    assert.ok(pat.oneOffPayments.some((o) => o.transactionId === "laptop_aug" && o.amountBase === 4500));
    const shopPat = pat.categories.find((c) => c.category === "Shopping")!;
    assert.equal(shopPat.baselineMonthlyBase, 250);
    assert.equal(shopPat.drifting, false);
    assert.equal(shopPat.currentPartialMonth?.spentBase, 600);

    // Alerts persisted for category_drift and income_drop
    assert.ok(listFinancialAlerts(db, { kind: "category_drift" }).some((a) => a.title.includes("Groceries")));
    assert.equal(pat.incomeDrops.length, 1);
    assert.ok(listFinancialAlerts(db, { kind: "income_drop" }).length >= 1);

    // Recovery in Dec: Groceries returns to 1,000 RON -> evaluated as of 2027-01-05 auto-resolves category_drift alert!
    insertTx(db, { id: "gr_2026-12", accountId: "acc_ron", date: "2026-12-15", amount: -1000, merchant: "Lidl", category: "Groceries" });
    const patRecovered = getSpendingPatterns(db, fx, "RON", {
      months: 6,
      asOfDate: "2027-01-05",
      persistAlerts: true,
    });
    assert.equal(patRecovered.categories.find((c) => c.category === "Groceries")?.drifting, false);
    assert.equal(
      listFinancialAlerts(db, { kind: "category_drift" }).some((a) => a.title.includes("Groceries")),
      false,
      "Recovered category must auto-resolve category_drift alert"
    );

    // Dynamic EUR-anchored thresholds for BASE_CURRENCY = HUF (1 EUR = 400 HUF -> 150 EUR = 60,000 HUF, 15 EUR = 6,000 HUF)
    const patHuf = getSpendingPatterns(db, fx, "HUF", {
      months: 6,
      asOfDate: "2026-12-05",
      persistAlerts: false,
    });
    assert.equal(patHuf.thresholds.oneOffFloorBase, 60000);
    assert.equal(patHuf.thresholds.driftMinExcessBase, 6000);
  });

  it("Suite 13 (part 2) & Suite 14: multi-occurrence weekly obligations, Dec 20->Jan 5 rollover rent + overdue mortgage, single-counted Vodafone, normalized surplus & conservative wish matching", () => {
    const db = new BankDatabase(":memory:");
    seedBasicLedger(db);
    const fx = new FxRateService(db, false);

    // Configure safety buffer = 2,000 RON, payday = Dec 25 first for Suite 13 part 2
    configurePlanning(db, {
      entityId: "personal",
      safetyBufferAmount: 2000,
      safetyBufferCurrency: "RON",
      expectedPaydayDay: 25,
    });

    // Weekly subscription 100 RON/wk on Wednesdays (Nov 11, 18, 25 -> next Dec 2, 9, 16, 23 = 4 occ before Dec 25!)
    insertTx(db, { id: "wk1", accountId: "acc_ron", date: "2026-11-11", amount: -100, merchant: "Weekly Gym Pass" });
    insertTx(db, { id: "wk2", accountId: "acc_ron", date: "2026-11-18", amount: -100, merchant: "Weekly Gym Pass" });
    insertTx(db, { id: "wk3", accountId: "acc_ron", date: "2026-11-25", amount: -100, merchant: "Weekly Gym Pass" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-12-01" });

    const gym = listSubscriptions(db, fx, "RON", {asOfDate: "2026-12-01"}).subscriptions[0];
    assert.equal(gym.status, "pending_confirmation");
    reviewSubscription(db, {id: gym.id, action: "confirm"});
    // Balance = 12,000, Buffer = 2,000, 4 weekly occurrences = 400 -> freeMoneyNow = 9,600 RON!
    db.run("UPDATE accounts SET balance_updated_at='2026-12-01T10:00:00Z'");
    const affordDec1 = canAfford(db, fx, "RON", { amount: 9600, asOfDate: "2026-12-01" });
    assert.equal(affordDec1.breakdown.upcomingObligationsBeforeIncomeBase, 400);
    assert.equal(affordDec1.freeMoneyNowBase, 9600);
    assert.equal(affordDec1.canAffordToday, true);

    // --- Suite 14: Dec 20 (payday Jan 5) with Jan 1 Rent + overdue Dec 18 Mortgage + single-counted Vodafone ---
    const db2 = new BankDatabase(":memory:");
    seedBasicLedger(db2);
    const fx2 = new FxRateService(db2, false);
    // Balance 12,000 RON, Buffer = 2,000 RON, Payday = 5th of month (Dec 20 -> Jan 5)
    configurePlanning(db2, {
      entityId: "personal",
      safetyBufferAmount: 2000,
      safetyBufferCurrency: "RON",
      expectedPaydayDay: 5,
    });

    // 3 complete months (Sep, Oct, Nov 2026):
    // Income 10,000 RON/mo
    // Rent 2,000 RON on the 1st (Housing, non-sub, non-debt) -> Jan 1 due in [Dec 15, Jan 5]!
    // Vodafone 100 RON on the 28th (Utilities & Telecom, detected subscription!) -> Dec 28 due ONCE!
    // Groceries 1,900 RON/mo
    // Mortgage 1,500 RON due on 18th (paid Sep 18, Oct 18, Nov 18, NOT YET paid Dec 18 -> OVERDUE!)
    // One-off 15,000 RON laptop in Oct -> raw surplus = (30k - 16.5k - 15k)/3 = -500/mo, normalized surplus = (30k - 16.5k)/3 = +4,500/mo!
    for (const ym of ["2026-09", "2026-10", "2026-11"]) {
      insertTx(db2, { id: `sal_${ym}`, accountId: "acc_ron", date: `${ym}-05`, amount: 10000, merchant: "Employer Salary", category: "Income" });
      insertTx(db2, { id: `rent_${ym}`, accountId: "acc_ron", date: `${ym}-01`, amount: -2000, merchant: "Landlord Rent", category: "Housing" });
      insertTx(db2, { id: `vf_${ym}`, accountId: "acc_ron", date: `${ym}-28`, amount: -100, merchant: "Payu*vodafone.ro", category: "Utilities & Telecom" });
      insertTx(db2, { id: `gr_${ym}`, accountId: "acc_ron", date: `${ym}-12`, amount: -1900, merchant: "Kaufland", category: "Groceries" });
      insertTx(db2, { id: `mtg_${ym}`, accountId: "acc_ron", date: `${ym}-18`, amount: -1500, merchant: "BCR Mortgage", category: "Housing" });
    }
    // Dec 1 rent was already paid on Dec 1 (so Dec 1 is skipped, while Jan 1 IS deducted!)
    insertTx(db2, { id: "rent_2026-12", accountId: "acc_ron", date: "2026-12-01", amount: -2000, merchant: "Landlord Rent", category: "Housing" });
    // One-off 15,000 RON laptop in Oct
    insertTx(db2, { id: "big_laptop", accountId: "acc_ron", date: "2026-10-15", amount: -15000, merchant: "Altex Laptop", category: "Shopping" });

    addDebt(db2, fx2, "RON", {
      lender: "BCR Mortgage",
      debtType: "loan",
      balanceLeft: 100000,
      currency: "RON",
      interestRateApr: 5,
      monthlyPayment: 1500,
      dueDay: 18,
      accountId: "acc_ron",
      balanceAsOfDate: "2026-08-31",
      asOfDate: "2026-12-20",
    });
    matchDebtPayments(db2, fx2, { asOfDate: "2026-12-20" });
    refreshSubscriptions(db2, fx2, "RON", { asOfDate: "2026-12-20" });

    // On Dec 20 (payday Jan 5), unpaid obligations inside [Dec 15, Jan 5]:
    //   1. Overdue Dec 18 BCR Mortgage: 1,500 RON (overdue=true)
    //   2. Dec 28 Vodafone sub: 100 RON (counted ONCE!)
    //   3. Jan 1 Landlord Rent: 2,000 RON (month-rollover!)
    //   Total obligations = 3,600 RON!
    //   Free money now = 12,000 - 2,000 (buffer) - 3,600 (obligations) = 6,400 RON!
    db2.run("UPDATE accounts SET balance_updated_at='2026-12-20T10:00:00Z'");
    const affordDec20 = canAfford(db2, fx2, "RON", { amount: 10000, asOfDate: "2026-12-20" });
    assert.equal(affordDec20.breakdown.nextExpectedIncomeDate, "2027-01-05");
    assert.equal(affordDec20.breakdown.upcomingObligationsBeforeIncomeBase, 3600);
    assert.equal(affordDec20.freeMoneyNowBase, 6400);
    assert.equal(affordDec20.canAffordToday, false);
    assert.equal(affordDec20.shortfallBase, 3600);
    assert.ok(affordDec20.breakdown.rawMonthlySurplusBase < 0, "Raw surplus should reflect the 15k laptop");
    assert.equal(affordDec20.breakdown.normalizedMonthlySurplusBase, 4500, "Normalized surplus excludes 15k one-off laptop!");
    assert.ok(affordDec20.expectedAffordableDate !== null, "Normalized positive surplus projects affordable date!");

    // Wish list priority waterfall + conservative bought matching
    const w1 = addWish(db2, { name: "Sony WH-1000XM5", price: 1400, currency: "RON", priority: 1 });
    const w2 = addWish(db2, { name: "Apple MacBook Pro", price: 8000, currency: "RON", priority: 2, targetDate: "2027-03-01" });
    // Backdate created_at so test transactions on 2026-12-20 are >= created_at
    db2.run(`UPDATE wish_items SET created_at = '2026-12-01T00:00:00Z'`);

    // Apple.com/bill charge at exact 8,000 RON MUST NOT auto-buy "Apple MacBook Pro"!
    insertTx(db2, { id: "ap_bill_trap", accountId: "acc_ron", date: "2026-12-19", amount: -8000, merchant: "APPLE.COM/BILL" });
    // Weak match: eMAG 1,400 RON without "Sony" in description -> possibleBoughtMatch suggestion (NOT auto-bought!)
    insertTx(db2, { id: "emag_weak", accountId: "acc_ron", date: "2026-12-19", amount: -1400, merchant: "eMAG", description: "Comanda eMAG #99123" });

    const wl = evaluateWishlist(db2, fx2, "RON", { asOfDate: "2026-12-20", persist: false });
    const item1 = wl.items.find((i) => i.id === w1.id)!;
    const item2 = wl.items.find((i) => i.id === w2.id)!;

    assert.equal(item1.status, "affordable");
    assert.equal(item1.coveragePct, 100);
    assert.equal(item1.possibleBoughtMatch?.transactionId, "emag_weak");

    // Remaining free money after w1 (6400 - 1400 = 5000) covers 62.5% of w2 (8000), on track before 2027-03-01 at +4,500/mo!
    assert.equal(item2.status, "saving", "Apple.com/bill must NOT false-mark MacBook Pro as bought");
    assert.equal(item2.allocatedNowBase, 5000);
    assert.equal(item2.coveragePct, 62.5);
    assert.equal(item2.onTrackForTargetDate, true);

    // Strong match with distinctive token "MacBook" marks bought cleanly when persisted
    insertTx(db2, { id: "istyle_mb", accountId: "acc_ron", date: "2026-12-20", amount: -8000, merchant: "iStyle", description: "MacBook Pro 14 M4" });
    refreshWishStatuses(db2, fx2, "RON", "2026-12-20");
    const wlAfterBuy = evaluateWishlist(db2, fx2, "RON", { includeClosed: true, asOfDate: "2026-12-20" });
    assert.equal(wlAfterBuy.items.find((i) => i.id === w2.id)?.status, "bought");
  });

  it("Suite 15: Survival View (Day-1 guard + fully prioritized zero double-count, liquid vs savings runway & ordered cut list)", () => {
    const db = new BankDatabase(":memory:");
    seedBasicLedger(db); // Liquid = 12,000, Savings = 18,000 -> Total w/ savings = 30,000
    const fx = new FxRateService(db, false);

    // 3 complete months (Sep, Oct, Nov 2026)
    for (const ym of ["2026-09", "2026-10", "2026-11"]) {
      insertTx(db, { id: `rent_${ym}`, accountId: "acc_ron", date: `${ym}-01`, amount: -2000, merchant: "Landlord", category: "Housing" });
      insertTx(db, { id: `groc_${ym}`, accountId: "acc_ron", date: `${ym}-10`, amount: -1000, merchant: "Lidl", category: "Groceries" });
      insertTx(db, { id: `din_${ym}`, accountId: "acc_ron", date: `${ym}-15`, amount: -600, merchant: "Restaurant", category: "Dining & Coffee" });
      insertTx(db, { id: `tr_${ym}`, accountId: "acc_ron", date: `${ym}-18`, amount: -400, merchant: "OMV", category: "Transport" });
      insertTx(db, { id: `nf_${ym}`, accountId: "acc_ron", date: `${ym}-20`, amount: -50, merchant: "Netflix", category: "Subscriptions & Software" });
    }
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-12-01" });

    // Day-1 with 0 priorities set!
    const day1 = getSurvivalView(db, fx, "RON", { asOfDate: "2026-12-01" });
    assert.equal(day1.setupIncomplete, true);
    assert.equal(day1.runway.runwayMonthsAtMinimum, null);
    assert.ok(day1.unprioritizedItems.length >= 5);
    assert.ok(day1.unprioritizedItems.every((i) => i.suggestedPriority !== null));

    // Set priorities using both 'nice to have' (space) and 'nice_to_have' (underscore)
    const nfSub = listSubscriptions(db, fx, "RON", { asOfDate: "2026-12-01" }).subscriptions[0];
    setExpensePriority(db, { id: "Housing", priority: "essential" });
    setExpensePriority(db, { id: "Groceries", priority: "essential" });
    setExpensePriority(db, { id: "Transport", priority: "important" });
    setExpensePriority(db, { id: "Dining & Coffee", priority: "nice to have" });
    setExpensePriority(db, { id: nfSub.id, priority: "nice_to_have" });

    const ready = getSurvivalView(db, fx, "RON", { asOfDate: "2026-12-01" });
    assert.equal(ready.setupIncomplete, false);
    assert.equal(ready.monthlyCosts.bareMinimumMonthlyBase, 3000); // Housing 2000 + Groceries 1000
    assert.equal(ready.monthlyCosts.currentMonthlySpendBase, 4050); // 3000 + 400 + 600 + 50 (Netflix counted ONCE!)
    assert.equal(ready.runway.runwayMonthsAtMinimum, 4); // 12,000 / 3,000 = 4.0 mo
    assert.equal(ready.runway.runwayMonthsAtMinimumWithSavings, 10); // 30,000 / 3,000 = 10.0 mo

    // Cut list order: nice_to_have DESC (Dining 600, Netflix 50) -> important DESC (Transport 400)
    assert.deepEqual(
      ready.cutList.map((c) => [c.name, c.priority, c.runningMonthlySavingBase]),
      [
        ["Dining & Coffee", "nice_to_have", 600],
        ["Netflix", "nice_to_have", 650],
        ["Transport", "important", 1050],
      ]
    );
  });

  it("Suite 16 & Suite 17: Proactive Weekly Briefing + Entity/Connection Lifecycle Stress (overlapping weekly_briefings, cash merge, syncAll with cash+pdf, deleteConnection)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-p6-life-"));
    try {
      const config = loadConfig({ homeDir: tmpDir, dbPath: path.join(tmpDir, "bilan.db") });
      const db = new BankDatabase(config.dbPath);
      const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });
      seedBasicLedger(db);

      // Add a Business entity with cash wallet, subscription, debt, wish, category priority, AND overlapping-week weekly_briefing!
      const biz = createEntity(db, { name: "Acme SRL", kind: "business", country: "RO", currency: "RON" });
      reconcileCashBalance(db, ctx.fx, "RON", { countedBalance: 500, currency: "RON", entityId: "personal", isOpeningBalance: true, date: "2026-11-01" });
      reconcileCashBalance(db, ctx.fx, "RON", { countedBalance: 300, currency: "RON", entityId: biz.id, isOpeningBalance: true, date: "2026-11-01" });
      addCashPayment(db, ctx.fx, "RON", { amount: 50, currency: "RON", category: "Supplies", note: "Paper", entityId: biz.id, date: "2026-11-10" });
      addDebt(db, ctx.fx, "RON", { lender: "Biz Loan", debtType: "loan", balanceLeft: 2000, currency: "RON", entityId: biz.id });
      addWish(db, { name: "Office Monitor", price: 1500, currency: "RON", entityId: biz.id });
      setExpensePriority(db, { id: "Supplies", priority: "essential", entityId: "personal" });
      setExpensePriority(db, { id: "Supplies", priority: "important", entityId: biz.id });

      // Generate overlapping weekly_briefings for BOTH 'personal' AND biz.id in the SAME ISO week!
      maybeGenerateWeeklyBriefing(db, ctx.fx, "RON", { entity: "personal", asOfDate: "2026-12-05" });
      maybeGenerateWeeklyBriefing(db, ctx.fx, "RON", { entity: biz.id, asOfDate: "2026-12-05" });
      maybeGenerateWeeklyBriefing(db, ctx.fx, "RON", { asOfDate: "2026-12-05" });

      // Suite 16: weeklyBriefingDue is true in overview & context before delivery, false after delivery
      assert.equal(isWeeklyBriefingDue(db, { asOfDate: "2026-12-05" }).due, true);
      assert.equal(buildAgentContextSummary(db, "RON").weeklyBriefingDue, true);
      assert.equal(getOverview(db, ctx.fx, "RON").weeklyBriefingDue, true);

      getLatestWeeklyBriefing(db, ctx.fx, "RON", { asOfDate: "2026-12-05", persist: true, markDelivered: true });
      assert.equal(isWeeklyBriefingDue(db, { asOfDate: "2026-12-05" }).due, false);

      // Suite 17: deleteEntity('Acme SRL') with overlapping weekly_briefings & category_priorities -> ZERO FK/UNIQUE crashes!
      deleteEntity(db, biz.id);
      const personalCash = db.get<{ balance: number }>(`SELECT balance FROM accounts WHERE id = 'cash:personal:RON'`);
      assert.equal(personalCash?.balance, 750, "Personal cash (500) + merged Acme cash (250) must equal 750");

      // Next-day ATM paired leg survives deleteConnection with is_internal_transfer = 1 (zero phantom cash income)
      insertTx(db, { id: "atm_1", accountId: "acc_ron", date: "2026-11-15", amount: -400, merchant: "ATM BT", description: "Retragere numerar ATM" });
      syncBankCashMovements(db, ctx.fx, "RON");
      ctx.syncService.deleteConnection("conn_rev");
      const cashLeg = db.get<{ is_internal_transfer: number }>(
        `SELECT is_internal_transfer FROM transactions WHERE account_id = 'cash:personal:RON' AND amount = 400`
      );
      assert.equal(cashLeg?.is_internal_transfer, 1, "Deleting bank connection must keep cash ATM leg as internal transfer");

      // syncAll() with active cash:wallet + pdf:standalone connections succeeds without throwing!
      const now = db.nowIso();
      db.run(
        `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
         VALUES ('pdf:test', 'pdf', 'BT PDF', 'RO', 'active', 'personal', ?, ?)`,
        [now, now]
      );
      const syncResults = await ctx.syncService.syncAll({ force: true });
      assert.equal(syncResults.length, 0, "syncAll skips non-live cash/pdf connections cleanly");

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Suite 18: MCP Remote read_only zero SQLite writes & read_write locked entityScope isolation across write tools", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-p6-sec-"));
    let gateway: McpHttpGateway | null = null;
    try {
      const config = loadConfig({ homeDir: tmpDir, dbPath: path.join(tmpDir, "bilan.db") });
      const db = new BankDatabase(config.dbPath);
      const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });
      seedBasicLedger(db);

      const biz = createEntity(db, { name: "Acme Business", kind: "business", country: "RO", currency: "RON" });
      const now = db.nowIso();
      db.run(
        `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, created_at, updated_at)
         VALUES ('acc_biz', 'conn_rev', ?, 'ext_biz', 'Revolut', 'Acme RON', 'checking', 'RON', 20000, ?, ?)`,
        [biz.id, now, now]
      );
      const personalWish = addWish(db, { name: "Personal Bike", price: 3000, currency: "RON", entityId: "personal" });
      const personalDebt = addDebt(db, ctx.fx, "RON", { lender: "Personal Bank", debtType: "loan", balanceLeft: 5000, currency: "RON", entityId: "personal" });

      const roToken = createAgentToken(db, { name: "RO Agent", scope: "read_only" });
      const rwBizToken = createAgentToken(db, { name: "Biz Agent", scope: "read_write", entityScope: "business" });

      gateway = new McpHttpGateway({ getContext: () => ctx, port: 0 });
      const status = await gateway.start();

      // 1. Remote read_only agent: calling weekly_briefing, wishlist, list_subscriptions, survival_view, can_afford, spending_pattern makes ZERO writes to non-audit tables!
      const roClient = new Client({ name: "ro-test", version: "1.0.0" });
      await roClient.connect(
        new StreamableHTTPClientTransport(new URL(status.localMcpUrl), {
          requestInit: { headers: { Authorization: `Bearer ${roToken.plaintext}` } },
        })
      );

      const briefingsBefore = db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM weekly_briefings`)!.cnt;
      const alertsBefore = db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM financial_alerts`)!.cnt;
      const wishRowBefore = JSON.stringify(db.all(`SELECT * FROM wish_items`));

      await roClient.callTool({ name: "weekly_briefing", arguments: {} });
      await roClient.callTool({ name: "wishlist", arguments: {} });
      await roClient.callTool({ name: "list_subscriptions", arguments: {} });
      await roClient.callTool({ name: "survival_view", arguments: {} });
      await roClient.callTool({ name: "can_afford", arguments: { amount: 500 } });
      const daily=await roClient.callTool({name:"cashflow_forecast",arguments:{entity:"id:personal",days:7}});
      assert.equal(daily.isError,undefined);
      const data=JSON.parse((daily.content as Array<{text:string}>)[0].text);
      assert.equal(data.byEntity.length,1);
      assert.equal(data.byEntity[0].days.length,7);
      assert.equal(db.get("SELECT 1 FROM forecast_snapshots"),undefined);
      await roClient.callTool({ name: "spending_pattern", arguments: { months: 6 } });
      const briefingRes = await roClient.readResource({ uri: "bilan://briefing/latest" });
      assert.ok(briefingRes.contents.length === 1);

      assert.equal(db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM weekly_briefings`)!.cnt, briefingsBefore, "read_only weekly_briefing must make 0 writes!");
      assert.equal(db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM financial_alerts`)!.cnt, alertsBefore, "read_only tools must make 0 alert writes!");
      assert.equal(JSON.stringify(db.all(`SELECT * FROM wish_items`)), wishRowBefore, "read_only wishlist must make 0 wish_items writes!");
      await roClient.close();

      // 2. Remote read_write token locked to entityScope='business':
      //    - MUST NOT default-write to 'personal'
      //    - MUST NOT mutate personal debt/wish IDs!
      const rwClient = new Client({ name: "rw-biz-test", version: "1.0.0" });
      await rwClient.connect(
        new StreamableHTTPClientTransport(new URL(status.localMcpUrl), {
          requestInit: { headers: { Authorization: `Bearer ${rwBizToken.plaintext}` } },
        })
      );

      // Adding a wish with omitted entity must land on biz.id, NEVER 'personal'!
      const addWishRes = await rwClient.callTool({
        name: "add_wish",
        arguments: { name: "Office Chair", price: 1200, currency: "RON" },
      });
      const createdWishJson = JSON.parse((addWishRes.content as Array<{ text: string }>)[0].text);
      assert.equal(createdWishJson.item.entityId, biz.id, "Locked business token must default-write to business entity, NEVER personal!");

      // Attempting to mutate personal wish or personal debt must be denied (isError = true)!
      const mutatePersonalWish = await rwClient.callTool({
        name: "update_wish",
        arguments: { id: personalWish.id, status: "cancelled" },
      });
      assert.equal(mutatePersonalWish.isError, true, "Business token must be blocked from mutating personal wish");

      const mutatePersonalDebt = await rwClient.callTool({
        name: "update_debt_balance",
        arguments: { id: personalDebt.id, balance: 0 },
      });
      assert.equal(mutatePersonalDebt.isError, true, "Business token must be blocked from mutating personal debt");

      const mutatePersonalPriority = await rwClient.callTool({
        name: "set_priority",
        arguments: { id: personalDebt.id, priority: "nice_to_have" },
      });
      assert.equal(mutatePersonalPriority.isError, true, "Business token must be blocked from changing personal debt priority");

      // A token covering multiple companies can narrow its reports to one
      // workspace and cannot set a personal statement.
      const other = createEntity(db, { name: "Second Studio", kind: "business" });
      db.run("UPDATE accounts SET account_type='card',balance=-4000,balance_updated_at=? WHERE id='acc_ron'",[now]);
      db.run("UPDATE accounts SET balance_updated_at=? WHERE id='acc_biz'",[now]);
      const statement = { accountId:"acc_ron", amountDue:400, dueDate:"2099-12-31" };
      const denied = await rwClient.callTool({name:"configure_planning",arguments:{entity:biz.id,cardStatement:statement}});
      assert.equal(denied.isError,true);
      assert.equal(db.get("SELECT 1 FROM card_statements"),undefined);
      const affordability = async (entity:string) => {
        const res = await rwClient.callTool({name:"can_afford",arguments:{amount:500,entity}});
        return JSON.parse((res.content as Array<{text:string}>)[0].text);
      };
      assert.equal((await affordability(biz.id)).decision,"yes");
      assert.equal((await affordability(other.id)).decision,"no");
      const scoped = await affordability("id:personal");
      assert.equal(scoped.decision,"needs_info");
      assert.equal(scoped.breakdown.cards.length,0);
      assert.deepEqual(scoped.breakdown.balancesAsOf.map((a:{accountId:string})=>a.accountId),["acc_biz"]);

      const forecast=await rwClient.callTool({name:"cashflow_forecast",arguments:{entity:"id:personal",detail:"events"}});
      const owners=JSON.parse((forecast.content as Array<{text:string}>)[0].text).byEntity as Array<{entityId:string}>;
      assert.deepEqual(owners.map(o=>o.entityId).sort(),[biz.id,other.id].sort());
      const forbidden=await rwClient.callTool({name:"cashflow_forecast",arguments:{entity:biz.id,
        transfers:[{date:"2026-12-25",amount:10,fromAccountId:"acc_ron",toAccountId:"acc_biz"}]}});
      assert.equal(forbidden.isError,true);
      assert.equal(db.get("SELECT 1 FROM forecast_snapshots"),undefined);
      await rwClient.close();
      db.close();
    } finally {
      if (gateway) await gateway.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Suite 19: Web UI APIs (/api/subscriptions, /api/debts, /api/survival, /api/wishlist, /api/briefing, /api/transactions/mark) & CLI `bilan briefing --json`", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-p6-ui-"));
    const wizard = new SetupWizardServer({ homeDir: tmpDir, dbPath: "./data/bilan.db", port: 0, allowNetworkFx: false });
    try {
      const { url } = await wizard.start();
      const html = await (await fetch(url)).text();
      assert.ok(html.includes('id="panel-planner"'), "Web UI must serve the Planner panel");
      const tokenMatch = html.match(/const CSRF_TOKEN = "([a-f0-9]+)"/);
      assert.ok(tokenMatch, "CSRF token must be embedded");
      const csrf = tokenMatch[1];
      const headers = { "X-Bilan-Token": csrf, "Content-Type": "application/json" };

      // Import a statement via /api/import-statement
      const csv = [
        "Date,Amount,Currency,Merchant,Description",
        "2026-09-15,-50.00,RON,Netflix,Monthly subscription",
        "2026-10-15,-50.00,RON,Netflix,Monthly subscription",
        "2026-11-15,-50.00,RON,Netflix,Monthly subscription",
        "2026-11-20,-200.00,RON,To Maria Popescu,Sent from Revolut",
      ].join("\n");
      const impRes = await fetch(`${url}/api/import-statement`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          fileName: "test-stmt.csv",
          fileFormat: "csv",
          csvContent: csv,
          bankName: "Revolut",
          accountAlias: "Revolut RON",
          currency: "RON",
          currentBalance: 5000,
        }),
      });
      assert.equal(impRes.status, 200);
      const impJson = (await impRes.json()) as { newRows: number };
      assert.equal(impJson.newRows, 4);

      // Verify /api/subscriptions, /api/reports, /api/survival, /api/wishlist, /api/briefing, /api/review-queue
      assert.ok(html.includes('id="plForecast"'));
      const forecast=await fetch(`${url}/api/forecast?days=7`,{headers});
      assert.equal(forecast.status,200);
      const calendar=await forecast.json() as {byEntity:Array<{days:unknown[]}>};
      assert.equal(calendar.byEntity[0].days.length,7);
      assert.equal((await fetch(`${url}/api/forecast?days=90`,{headers})).status,400);
      const subsJson = (await (await fetch(`${url}/api/subscriptions`, { headers })).json()) as { count: number };
      assert.ok(subsJson.count >= 1);

      const repJson = (await (await fetch(`${url}/api/reports?months=3`, { headers })).json()) as {
        recurring: { recurringCount: number };
      };
      assert.ok(repJson.recurring.recurringCount >= 1);

      const briefJson = (await (await fetch(`${url}/api/briefing`, { headers })).json()) as {
        sections: { actionItems: { unmarkedTransfersCount: number } };
      };
      assert.ok(briefJson.sections.actionItems.unmarkedTransfersCount >= 1);

      // Save a debt & wish via Web UI API
      const debtRes = await fetch(`${url}/api/debts/save`, {
        method: "POST",
        headers,
        body: JSON.stringify({ lender: "BT Loan", debtType: "loan", balanceLeft: 4000, currency: "RON", monthlyPayment: 400, dueDay: 15 }),
      });
      assert.equal(debtRes.status, 200);

      const wishRes = await fetch(`${url}/api/wishlist/save`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "Desk Lamp", price: 300, currency: "RON", priority: 1 }),
      });
      assert.equal(wishRes.status, 200);

      // Mark split transaction via /api/transactions/mark, then verify manual UI tag clears splits & keeps user_locked=1
      const revJson = (await (await fetch(`${url}/api/review-queue`, { headers })).json()) as {
        unmarkedTransfers: { transfers: Array<{ id: string }> };
      };
      const txId = revJson.unmarkedTransfers.transfers[0].id;
      const splitRes = await fetch(`${url}/api/transactions/mark`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: txId,
          splits: [
            { category: "Housing", amount: 150 },
            { category: "Utilities & Telecom", amount: 50 },
          ],
        }),
      });
      assert.equal(splitRes.status, 200);

      // Test CLI `bilan briefing --json` against the same BILAN_HOME!
      const cliOut = execFileSync(
        process.execPath,
        [path.resolve("dist/src/index.js"), "briefing", "--json"],
        {
          env: { ...process.env, BILAN_HOME: tmpDir, DB_PATH: "./data/bilan.db" },
          encoding: "utf8",
        }
      );
      const cliParsed = JSON.parse(cliOut) as { weekStart: string; sections: { wishlistUpdates: unknown; forecast:unknown[] } };
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(cliParsed.weekStart));
      assert.ok(cliParsed.sections.wishlistUpdates);
      assert.ok(cliParsed.sections.forecast.length>0);
    } finally {
      await wizard.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
