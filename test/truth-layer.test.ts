import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.js";
import { BankDatabase } from "../src/db/database.js";
import {
  acknowledgeAlert,
  listFinancialAlerts,
  resolveAlertByDedupKey,
  upsertFinancialAlert,
} from "../src/engine/alerts.js";
import {
  getCashflowReport,
  getEntityPeriodBreakdown,
  getOverview,
  listKnownCategories,
  queryTransactions,
} from "../src/engine/analytics.js";
import { evaluateBudgets, upsertBudget } from "../src/engine/budgets.js";
import { createEntity, deleteEntity } from "../src/engine/entities.js";
import {
  listUnmarkedTransfers,
  markTransaction,
  prorateAmountsExact,
  prorateSplitBaseAmounts,
} from "../src/engine/marking.js";
import {
  isAtmWithdrawal,
  isCashDeposit,
  isLikelyPersonTransfer,
  isProcessorPayout,
  merchantsMatchForDedup,
  normalizeMerchant,
} from "../src/engine/merchants.js";
import { computeRefundAttribution } from "../src/engine/refunds.js";
import { applyRules, createRule, tagTransactions } from "../src/engine/rules.js";
import { SyncService } from "../src/engine/sync.js";
import { FxRateService } from "../src/fx/rates.js";
import {
  calendarDaysBetween,
  expandOccurrencesInWindow,
  matchesDayOfMonthWithTolerance,
} from "../src/utils/dates.js";

function seedBasicAccount(db: BankDatabase, accountId = "eb:rev-ron", currency = "RON", entityId = "personal") {
  const now = db.nowIso();
  db.run(
    `INSERT OR IGNORE INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
     VALUES ('eb:conn1', 'enable_banking', 'Revolut', 'RO', 'active', ?, ?, ?)`,
    [entityId, now, now]
  );
  db.run(
    `INSERT OR IGNORE INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, available_balance, created_at, updated_at)
     VALUES (?, 'eb:conn1', ?, ?, 'Revolut', ?, 'checking', ?, 10000, 10000, ?, ?)`,
    [accountId, entityId, accountId, `Revolut ${currency}`, currency, now, now]
  );
}

function insertTx(
  db: BankDatabase,
  params: {
    id: string;
    accountId: string;
    date: string;
    amount: number;
    currency?: string;
    amountBase?: number | null;
    baseCurrency?: string;
    merchant?: string | null;
    desc?: string | null;
    category?: string | null;
    isInternal?: number;
    source?: string;
  }
) {
  const now = db.nowIso();
  const norm = normalizeMerchant(params.merchant, params.desc);
  const isPerson = isLikelyPersonTransfer({
    merchantName: params.merchant,
    description: params.desc,
    isInternalTransfer: params.isInternal ?? 0,
    amount: params.amount,
  })
    ? 1
    : 0;
  db.run(
    `INSERT INTO transactions (
      id, account_id, booking_date, value_date, amount, currency,
      amount_base, base_currency, fx_rate, merchant_name, cleaned_merchant, merchant_key,
      description, status, category, is_internal_transfer, source, is_person_transfer,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'booked', ?, ?, ?, ?, ?, ?)`,
    [
      params.id,
      params.accountId,
      params.date,
      params.date,
      params.amount,
      params.currency ?? "RON",
      params.amountBase === undefined ? params.amount : params.amountBase,
      params.baseCurrency ?? "RON",
      params.merchant ?? null,
      norm.cleanedMerchant,
      norm.merchantKey,
      params.desc ?? null,
      params.category ?? null,
      params.isInternal ?? 0,
      params.source ?? "open_banking",
      isPerson,
      now,
      now,
    ]
  );
}

describe("Phase 1: Truth Layer (Merchants, Splits, P2P Guards, Refunds, Alerts)", () => {
  it("normalizes real RO/EU/UK bank merchant chaos while preserving distinct platform sub-services", () => {
    assert.deepEqual(normalizeMerchant("Google *google*one 14m"), {
      cleanedMerchant: "Google One",
      merchantKey: "google one",
    });
    assert.deepEqual(normalizeMerchant("Google*youtubepremium"), {
      cleanedMerchant: "YouTube Premium",
      merchantKey: "youtube premium",
    });
    assert.deepEqual(normalizeMerchant("Apple.com/bill"), {
      cleanedMerchant: "Apple.com/bill",
      merchantKey: "apple.com/bill",
    });
    assert.equal(normalizeMerchant("Payu*vodafone.ro").merchantKey, "vodafone");
    assert.equal(normalizeMerchant("Payu*emag.ro").merchantKey, normalizeMerchant("EMAG").merchantKey);
    assert.equal(normalizeMerchant("Lidl Ro 0340").merchantKey, normalizeMerchant("Lidl Ro-340").merchantKey);
    assert.equal(normalizeMerchant("Omv 1544").merchantKey, normalizeMerchant("Omv 1548").merchantKey);
    assert.equal(normalizeMerchant("Kaufland 3600 Arad").merchantKey, "kaufland");
    assert.equal(normalizeMerchant("Mcd 104 Arad Dt").merchantKey, "mcdonalds");
    assert.equal(normalizeMerchant("Www.orange.ro/yoxo").merchantKey, "orange yoxo");

    assert.equal(merchantsMatchForDedup("Lidl Ro 0340", "POS Lidl Ro 0340", "Lidl Ro-340", "Lidl Arad"), true);
    assert.equal(isProcessorPayout("Stripe Technology Europe", "Stripe payout"), true);
    assert.equal(isProcessorPayout("STRIPE*NOTION", "Notion Pro"), false);

    // ATM withdrawal fee MUST NEVER match isAtmWithdrawal
    assert.equal(isAtmWithdrawal(-500, "ATM BT ARAD", "Retragere numerar ATM"), true);
    assert.equal(isAtmWithdrawal(-5, "Banca Transilvania", "Comision retragere ATM"), false);
    assert.equal(isCashDeposit(500, "ATM BT", "Depunere numerar"), true);
    assert.equal(isCashDeposit(5, "Bank", "Fee cash deposit reversal"), false);
  });

  it("accurately classifies P2P transfers (RO diacritics + Revolut) without false positives on pockets/institutions", () => {
    // True person transfers
    assert.equal(isLikelyPersonTransfer({ merchantName: "ELIZA MOLER", description: "To ELIZA M" }), true);
    assert.equal(isLikelyPersonTransfer({ merchantName: "Mircea Bacanu", description: "To Mircea B" }), true);
    assert.equal(isLikelyPersonTransfer({ merchantName: "POPESCU ȘTEFAN", description: "Plata OP chirie" }), true);
    assert.equal(isLikelyPersonTransfer({ merchantName: null, description: "BT Pay către Andrei Ionescu" }), true);

    // Non-person false positives rejected
    assert.equal(isLikelyPersonTransfer({ merchantName: "To Bills", description: "To Bills" }), false);
    assert.equal(isLikelyPersonTransfer({ merchantName: "To Car Loan", description: "To Car Loan" }), false);
    assert.equal(isLikelyPersonTransfer({ merchantName: "To EUR", description: "To EUR" }), false);
    assert.equal(isLikelyPersonTransfer({ merchantName: "ANAF", description: "To ANAF" }), false);
    assert.equal(isLikelyPersonTransfer({ merchantName: "Trezoreria Statului", description: "Plata OP taxe" }), false);
    assert.equal(isLikelyPersonTransfer({ merchantName: "Elm Street Burgers Srl", description: "Plata OP" }), false);
  });

  it("enforces splits, exact cent proration, P2P rule guards, and user_locked immutability across ALL reports", () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);
    seedBasicAccount(db, "eb:rev-ron", "RON");

    // Two transfers to Eliza Moler + one retail tx
    insertTx(db, {
      id: "tx-eliza-1",
      accountId: "eb:rev-ron",
      date: "2026-12-01",
      amount: -1200,
      merchant: "ELIZA MOLER",
      desc: "To ELIZA M",
    });
    insertTx(db, {
      id: "tx-eliza-2",
      accountId: "eb:rev-ron",
      date: "2026-12-03",
      amount: -300,
      merchant: "ELIZA MOLER",
      desc: "To ELIZA M",
    });
    insertTx(db, {
      id: "tx-eliza-rent",
      accountId: "eb:rev-ron",
      date: "2026-12-01",
      amount: -2000,
      merchant: "ELIZA MOLER",
      desc: "To ELIZA M | chirie decembrie",
    });

    // Initially all 3 show up in unmarked_transfers
    assert.equal(listUnmarkedTransfers(db).totalUnmarked, 3);

    // Bare recipient-name rule MUST BE REJECTED
    assert.throws(
      () =>
        createRule(db, {
          name: "Bad Eliza Rule",
          matchMerchant: "ELIZA MOLER",
          setCategory: "Housing",
        }),
      /recipient name alone/i
    );

    // Sneaky bypass using matchDescription = recipient name MUST ALSO BE REJECTED
    assert.throws(
      () =>
        createRule(db, {
          name: "Sneaky Eliza Bypass",
          matchMerchant: "ELIZA MOLER",
          matchDescription: "ELIZA MOLER",
          setCategory: "Housing",
        }),
      /recipient name alone/i
    );

    // Specific rule with reference keyword 'chirie' SUCCEEDS and matches ONLY tx-eliza-rent
    createRule(db, {
      name: "Eliza Chirie",
      matchMerchant: "ELIZA MOLER",
      matchDescription: "chirie",
      setCategory: "Housing",
    });
    const applied = applyRules(db);
    assert.equal(applied.matched, 1);
    assert.equal(listUnmarkedTransfers(db).totalUnmarked, 2);

    // Split tx-eliza-1 into 800 Utilities & Telecom + 400 Groceries
    const splitRes = markTransaction(db, {
      transactionId: "tx-eliza-1",
      note: "Household bills & groceries",
      splits: [
        { category: "Utilities & Telecom", amount: 800, note: "Electric + gas" },
        { category: "Groceries", amount: 400, note: "Market" },
      ],
    });
    assert.equal(splitRes.userLocked, true);
    assert.equal(splitRes.splits.length, 2);
    assert.equal(listUnmarkedTransfers(db).totalUnmarked, 1); // Only tx-eliza-2 remains!

    // Check budgets, cashflow, overview, queryTransactions, listKnownCategories all agree
    upsertBudget(db, { name: "Utilities", targetType: "category", targetValue: "Utilities & Telecom", monthlyLimit: 1000, currency: "RON" });
    upsertBudget(db, { name: "Groceries", targetType: "category", targetValue: "Groceries", monthlyLimit: 1000, currency: "RON" });

    const budgets = evaluateBudgets(db, fx, "RON", "2026-12");
    const utilBudget = budgets.find((b) => b.name === "Utilities")!;
    const grocBudget = budgets.find((b) => b.name === "Groceries")!;
    assert.equal(utilBudget.spentBase, 800);
    assert.equal(utilBudget.transactionCount, 1);
    assert.equal(grocBudget.spentBase, 400);
    assert.equal(grocBudget.transactionCount, 1);

    const cashflow = getCashflowReport(db, "RON", { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    assert.equal(cashflow.totals.expensesBase, 3500);
    assert.equal(cashflow.monthly[0].transactionCount, 3); // COUNT(DISTINCT transaction_id) == 3, NOT 4!
    assert.equal(cashflow.expensesByCategory.find((c) => c.category === "Utilities & Telecom")?.spentBase, 800);
    assert.equal(cashflow.expensesByCategory.find((c) => c.category === "Groceries")?.spentBase, 400);
    assert.equal(cashflow.expensesByCategory.find((c) => c.category === "Transfers to people")?.spentBase, 300);

    const entityBreakdown = getEntityPeriodBreakdown(db, { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    assert.equal(entityBreakdown[0].transactionCount, 3);
    assert.equal(entityBreakdown[0].uncategorizedCount, 0); // P2P is 'Transfers to people', split is categorized!

    const overview = getOverview(db, fx, "RON");
    assert.equal(overview.unmarkedTransfersCount, 1);

    const qGroc = queryTransactions(db, { category: "Groceries" });
    assert.equal(qGroc.totalMatches, 1);
    assert.equal(qGroc.transactions[0].splits.length, 2);

    const qP2p = queryTransactions(db, { category: "Transfers to people" });
    assert.equal(qP2p.totalMatches, 1);
    assert.equal(qP2p.transactions[0].id, "tx-eliza-2");

    const qUncat = queryTransactions(db, { onlyUncategorized: true });
    assert.equal(qUncat.totalMatches, 0); // Neither split tx-eliza-1 nor P2P tx-eliza-2!

    assert.ok(listKnownCategories(db).includes("Transfers to people"));

    // AI tagTransactions MUST skip user_locked rows AND P2P rows
    const aiTagRes = tagTransactions(db, [
      { transactionId: "tx-eliza-1", category: "Shopping", source: "ai" },
      { transactionId: "tx-eliza-2", category: "Shopping", source: "ai" },
    ]);
    assert.deepEqual(aiTagRes.skippedLocked, ["tx-eliza-1"]);
    assert.deepEqual(aiTagRes.skippedPersonTransfer, ["tx-eliza-2"]);
    assert.equal(aiTagRes.updated, 0);

    // applyRules with overwriteManual=true STILL preserves user_locked=1!
    applyRules(db, { overwriteManual: true });
    const afterRules = queryTransactions(db, { category: "Groceries" });
    assert.equal(afterRules.totalMatches, 1);

    // EXPLAIN QUERY PLAN sanity on v_transaction_lines
    const plan = db.all<{ detail: string }>(
      `EXPLAIN QUERY PLAN SELECT * FROM v_transaction_lines WHERE booking_date >= '2026-12-01'`
    );
    assert.ok(plan.length > 0);
    db.close();
  });

  it("recalculates transaction_splits.amount_base cleanly on BASE_CURRENCY switch and preserves null on missing FX", async () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);
    const now = db.nowIso();
    // Seed EUR -> RON rate = 4.98
    db.run(
      `INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
       VALUES ('2026-11-15', 'EUR', 'RON', 4.98, 'bnr', ?),
              ('2026-11-15', 'RON', 'EUR', 0.200803, 'bnr', ?)`,
      [now, now]
    );
    seedBasicAccount(db, "eb:rev-eur", "EUR");
    seedBasicAccount(db, "eb:rev-mdl", "MDL");

    insertTx(db, {
      id: "tx-eur-split",
      accountId: "eb:rev-eur",
      date: "2026-11-15",
      amount: -100,
      currency: "EUR",
      amountBase: -498,
      baseCurrency: "RON",
      merchant: "Carrefour",
    });
    markTransaction(db, {
      transactionId: "tx-eur-split",
      splits: [
        { category: "Groceries", amount: 60 },
        { category: "Utilities & Telecom", amount: 40 },
      ],
    });

    // Switch BASE_CURRENCY from RON -> EUR
    const cfg = loadConfig({ dbPath: ":memory:", baseCurrency: "EUR" });
    const sync = new SyncService(db, fx, cfg, []);
    await sync.recalculateBaseAmounts("EUR");

    const lines = db.all<{ category: string; amount: number; amount_base: number; base_currency: string }>(
      `SELECT category, amount, amount_base, base_currency FROM v_transaction_lines WHERE transaction_id = 'tx-eur-split' ORDER BY category`
    );
    assert.equal(lines.length, 2);
    assert.equal(lines[0].base_currency, "EUR");
    assert.equal(lines[0].amount_base, -60);
    assert.equal(lines[1].amount_base, -40);

    // Unsupported currency MDL -> amount_base MUST be null on splits, NEVER 0!
    insertTx(db, {
      id: "tx-mdl-split",
      accountId: "eb:rev-mdl",
      date: "2026-11-15",
      amount: -100,
      currency: "MDL",
      amountBase: null,
      baseCurrency: "EUR",
      merchant: "Local Shop",
    });
    const mdlSplit = markTransaction(db, {
      transactionId: "tx-mdl-split",
      splits: [
        { category: "Groceries", amount: 70 },
        { category: "Shopping", amount: 30 },
      ],
    });
    assert.equal(mdlSplit.splits[0].amountBase, null);
    assert.equal(mdlSplit.splits[1].amountBase, null);

    // Exact cent remainder check (100 / 3)
    const thirds = prorateAmountsExact(-100, [1, 1, 1]);
    assert.equal(Number(thirds.reduce((a, b) => a + b, 0).toFixed(2)), -100);
    assert.deepEqual(prorateSplitBaseAmounts(null, [{ amount: 50 }, { amount: 50 }]), [null, null]);
    db.close();
  });

  it("attributes cross-month refunds back to the original debit's month & category and excludes non-income cash inflows", () => {
    const db = new BankDatabase(":memory:");
    seedBasicAccount(db, "eb:rev-ron", "RON");

    // May 30 Zara purchase -1200 RON, June 3 Zara refund +1200 RON
    insertTx(db, {
      id: "tx-zara-buy",
      accountId: "eb:rev-ron",
      date: "2026-05-30",
      amount: -1200,
      merchant: "ZARA BUCURESTI",
      category: "Shopping",
    });
    insertTx(db, {
      id: "tx-zara-refund",
      accountId: "eb:rev-ron",
      date: "2026-06-03",
      amount: 1200,
      merchant: "ZARA ONLINE RO",
      category: null,
    });
    // Non-income cash gift & cash overage must NEVER look like refunds OR income
    insertTx(db, {
      id: "tx-cash-gift",
      accountId: "eb:rev-ron",
      date: "2026-05-15",
      amount: 1000,
      merchant: "Birthday gift",
      category: "Cash Received (Non-Income)",
      source: "cash",
    });
    insertTx(db, {
      id: "tx-cash-overage",
      accountId: "eb:rev-ron",
      date: "2026-05-20",
      amount: 200,
      merchant: "Cash count adjustment",
      category: "Cash Balance Adjustment",
      source: "cash",
    });

    const ref = computeRefundAttribution(db, { dateFrom: "2026-05-01", dateTo: "2026-06-30" });
    assert.equal(ref.refundTransactionIds.has("tx-zara-refund"), true);
    assert.equal(ref.refundTransactionIds.has("tx-cash-gift"), false);
    assert.equal(ref.refundTransactionIds.has("tx-cash-overage"), false);
    // Attributed to MAY (original debit's month), NOT June!
    assert.equal(ref.offsetByMonthCategory.get("2026-05||shopping"), 1200);
    assert.equal(ref.offsetByMonthCategory.get("2026-06||shopping"), undefined);

    // Cashflow excludes non-cashflow inflows from income!
    const cf = getCashflowReport(db, "RON", { dateFrom: "2026-05-01", dateTo: "2026-05-31" });
    assert.equal(cf.totals.incomeBase, 0);
    db.close();
  });

  it("handles DST-safe calendar helpers, multi-occurrence expansion, alerts deduplication, and deleteEntity cleanup", () => {
    // DST transition in RO/EU (March last Sunday 2026-03-29)
    assert.equal(calendarDaysBetween("2026-03-28", "2026-03-30"), 2);
    assert.equal(matchesDayOfMonthWithTolerance("2026-02-01", 31, 2), true);

    // Multi-occurrence expansion: 90 days of weekly & monthly charges
    const weekly90 = expandOccurrencesInWindow({
      windowStart: "2026-12-01",
      windowEnd: "2027-02-28",
      cadence: "weekly",
      startDate: "2026-12-04",
    });
    assert.equal(weekly90.length, 13);

    const monthly90 = expandOccurrencesInWindow({
      windowStart: "2026-12-01",
      windowEnd: "2027-02-28",
      cadence: "monthly",
      startDate: "2026-12-31",
    });
    assert.deepEqual(monthly90, ["2026-12-31", "2027-01-31", "2027-02-28"]);

    // Alerts dedup, acknowledge, auto-resolve, and deleteEntity without FK/UNIQUE errors
    const db = new BankDatabase(":memory:");
    const biz = createEntity(db, { name: "Acme SRL", kind: "business", country: "RO" });
    const a1 = upsertFinancialAlert(db, {
      entityId: biz.id,
      kind: "new_subscription",
      title: "Hetzner detected",
      message: "15 EUR/mo",
      dedupKey: "sub:hetzner:new",
    });
    const a1Dup = upsertFinancialAlert(db, {
      entityId: biz.id,
      kind: "new_subscription",
      title: "Hetzner detected updated",
      message: "15 EUR/mo",
      dedupKey: "sub:hetzner:new",
    });
    assert.equal(a1.id, a1Dup.id);

    upsertFinancialAlert(db, {
      entityId: biz.id,
      kind: "category_drift",
      title: "Drift",
      message: "Drifting",
      dedupKey: `drift:${biz.id}:dining`,
    });
    assert.equal(listFinancialAlerts(db, { entity: biz.id }).length, 2);

    assert.equal(resolveAlertByDedupKey(db, "sub:hetzner:new"), true);
    assert.equal(listFinancialAlerts(db, { entity: biz.id, status: "open" }).length, 1);

    // Deleting business entity cleans drift alerts and reassigns remaining alerts cleanly
    const del = deleteEntity(db, biz.id);
    assert.equal(del.deletedId, biz.id);
    const remaining = listFinancialAlerts(db, { status: "all" });
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].entityId, "personal");

    acknowledgeAlert(db, remaining[0].id, "dismissed");
    assert.equal(listFinancialAlerts(db, { status: "dismissed" }).length, 1);
    db.close();
  });
});
