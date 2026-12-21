import assert from "node:assert/strict";
import { it } from "node:test";
import { BankDatabase } from "../src/db/database.js";
import { listFinancialAlerts, upsertFinancialAlert } from "../src/engine/alerts.js";
import { getSpendingPatterns } from "../src/engine/patterns.js";
import { buildWeeklyBriefingPayload, getLatestWeeklyBriefing } from "../src/engine/briefing.js";

function fixture() {
  const db = new BankDatabase(":memory:");
  db.db.exec(`
    INSERT INTO entities(id,name,kind,created_at,updated_at) VALUES('co','Company','business','','');
    INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at)
      VALUES('m','enable_banking','Test','GB','','');
    INSERT INTO accounts(id,connection_id,entity_id,external_id,bank_name,alias,currency,created_at,updated_at)
      VALUES('old','m','personal','a','A','A','GBP','',''), ('new','m','personal','b','B','B','GBP','',''),
            ('co','m','co','c','C','C','GBP','',''), ('hidden','m','personal','h','H','H','GBP','','');
    UPDATE accounts SET hidden=1 WHERE id='hidden';
  `);
  function tx(
    account: string,
    date: string,
    amount: number,
    merchant: string,
    category: string | null,
    p2p = 0
  ) {
    db.run(
      `INSERT INTO transactions(id, account_id, booking_date, amount, amount_base, currency,
      merchant_name, merchant_key, category, is_person_transfer, created_at, updated_at)
      VALUES(lower(hex(randomblob(8))),?,?,?,?,'GBP',?,lower(?),?,?,'','')`,
      [account, date, amount, amount, merchant, merchant, category, p2p]
    );
  }
  return { db, tx };
}
const opts = { entity: "personal", months: 6, asOfDate: "2026-12-10", persistAlerts: true };

it("uses common history for each category and preserves genuine drift on established accounts", () => {
  const { db, tx } = fixture();
  for (const month of ["04", "05", "06", "07", "08", "09", "10", "11"]) {
    const date = "2026-" + month + "-01";
    tx("old", date, month >= "10" ? -140 : -100, "Rent", "Housing");
    tx("old", date, -10, "Food", "Groceries");
    if (month >= "10") tx("new", date, -100, "Food", "Groceries");
  }
  tx("new", "2026-09-28", -8, "Food", "Groceries");
  tx("co", "2026-11-15", -400, "Rent", "Housing");
  tx("hidden", "2026-11-20", -800, "Rent", "Housing");
  const report = getSpendingPatterns(db, null, "GBP", opts);
  assert.deepEqual(
    report.driftingCategories.map((c) => c.category),
    ["Housing"]
  );
  const food = report.categories.find((c) => c.category === "Groceries")!;
  assert.equal(food.baselineMonthlyBase, 110);
  assert.deepEqual(
    food.monthly.map((m) => m.month),
    ["2026-10", "2026-11"]
  );
  assert.equal(listFinancialAlerts(db, { kind: "category_drift" }).length, 1);
  // Backfilling genuine history makes the new baseline usable again.
  tx("new", "2026-06-01", -20, "Food", "Groceries");
  const after = getSpendingPatterns(db, null, "GBP", opts);
  assert.ok(after.driftingCategories.some((c) => c.category === "Groceries"));
  db.close();
});

it("filters funding, one-offs and balanced personal transfers without suppressing a real income drop", () => {
  const { db, tx } = fixture();
  for (const month of ["07", "08", "09", "10"]) {
    const date = "2026-" + month + "-05";
    tx("old", date, 100, "Mary-Jane Smith", "Shared expenses", 1);
    tx("old", date, -95, "Mary Jane Smith", "Shared expenses", 1);
    tx("old", date, 50, "Card Top-Up", null);
    tx("old", date, 120, "One-off", null);
    tx("old", date, 2000, "Employer", "Income");
  }
  tx("old", "2026-11-01", 50, "Expenses", null);
  db.run("UPDATE transactions SET description='Trip reimbursement' WHERE merchant_name='Expenses'");
  tx("old", "2026-11-05", 1000, "Employer", "Income");
  db.run("UPDATE transactions SET is_one_off=1 WHERE merchant_name='One-off'");
  upsertFinancialAlert(db, {
    kind: "income_drop",
    title: "Old",
    message: "Old",
    relatedType: "income_source",
    relatedId: "card top-up",
    dedupKey: "pattern:income_drop:personal:card top-up",
  });
  const report = getSpendingPatterns(db, null, "GBP", opts);
  assert.deepEqual(
    report.incomeSources.map((i) => i.sourceKey),
    ["employer"]
  );
  assert.deepEqual(
    report.incomeDrops.map((i) => i.sourceKey),
    ["employer"]
  );
  assert.equal(listFinancialAlerts(db, { kind: "income_drop" }).length, 1);
  db.close();
});

it("keeps one-way unmarked person transfers out of income but includes explicitly marked salary", () => {
  const { db, tx } = fixture();
  for (const month of ["04", "05", "06", "07", "08", "09", "10"]) {
    const date = "2026-" + month + "-01";
    tx("old", date, 300, "Alice Smith", null, 1);
    tx("old", date, 2000, "Mary Jane", "Salary", 1);
  }
  tx("old", "2026-11-02", 2000, "Mary Jane", "Salary", 1);
  upsertFinancialAlert(db, {
    kind: "income_drop",
    title: "Old",
    message: "Old",
    relatedType: "income_source",
    relatedId: "alice smith",
    dedupKey: "pattern:income_drop:personal:alice smith",
  });
  const report = getSpendingPatterns(db, null, "GBP", opts);
  assert.deepEqual(
    report.incomeSources.map((i) => i.sourceKey),
    ["mary jane"]
  );
  assert.equal(report.incomeDrops.length, 0);
  assert.equal(listFinancialAlerts(db, { kind: "income_drop" }).length, 0);
  const sections = buildWeeklyBriefingPayload(db, null, "GBP", opts).sections;
  assert.equal(sections.incomeChanges.sourcesCount, 1);
  assert.equal(sections.incomeChanges.dropsCount, 0);
  assert.equal(sections.actionItems.unmarkedTransfersCount, 7);
  db.close();
});

it("counts all visible alerts and separates yearly, pending and due confirmations without changing totals", () => {
  const { db } = fixture();
  for (let i = 0; i < 207; i++)
    upsertFinancialAlert(db, {
      kind: "new_subscription",
      title: "New",
      message: "New",
      dedupKey: "sub" + i,
    });
  upsertFinancialAlert(db, {
    kind: "new_subscription",
    title: "Hidden",
    message: "Hidden",
    dedupKey: "hidden",
    relatedType: "account",
    relatedId: "hidden",
  });
  upsertFinancialAlert(db, {
    kind: "new_subscription",
    title: "Business",
    message: "Business",
    dedupKey: "other",
    entityId: "co",
  });
  for (const [id, cadence, date] of [
    ["a", "yearly", "2026-12-17"],
    ["b", "monthly", "2026-12-10"],
    ["c", "monthly", "2026-12-18"],
  ]) {
    db.run(
      `INSERT INTO subscriptions(id, account_id, merchant_clean, merchant_key, amount_native, currency, cadence,
      status, source, next_expected_date, created_at, updated_at)
      VALUES(?,'old',?,?,30,'GBP',?,'pending_confirmation','manual',?,'','')`,
      [id, id, id, cadence, date]
    );
  }
  db.run(
    "INSERT INTO statement_imports(id,account_id,file_name,file_format,file_hash,created_at) VALUES('i','old','test','csv','a','')"
  );
  for (let i = 0; i < 55; i++)
    db.run(`INSERT INTO import_review_queue
    (import_id,account_id,booking_date,amount,currency,match_reason,created_at)
    VALUES('i','old','2026-11-11',-1,'GBP','possible duplicate','')`);
  const changes = () => db.get("SELECT total_changes() AS cnt");
  const before = changes();
  const { actionItems, upcomingNext7Days } = buildWeeklyBriefingPayload(db, null, "GBP", opts).sections;
  assert.deepEqual(changes(), before);
  assert.equal(actionItems.openAlertsCount, 207);
  assert.equal(actionItems.pendingImportReviewsCount, 55);
  assert.equal(actionItems.openAlerts.length, 10);
  assert.equal(actionItems.pendingYearlyConfirmationsCount, 1);
  assert.equal(actionItems.pendingSubscriptionConfirmationsCount, 3);
  assert.equal(upcomingNext7Days.pendingConfirmationCount, 2);
  assert.equal(upcomingNext7Days.chargeCount, 0);
  assert.equal(upcomingNext7Days.totalExpectedBase, 0);
  db.close();
});

it("keeps read-only briefing counts current without modifying the saved weekly snapshot", () => {
  const { db, tx } = fixture();
  tx("old", "2026-12-09", -10, "Shop", null);
  const original = getLatestWeeklyBriefing(db, null, "GBP", {
    ...opts,
    persist: true,
    markDelivered: true,
  });
  assert.equal(original.sections.actionItems.uncategorizedTransactionsCount, 1);
  db.run("UPDATE transactions SET category='Food' WHERE merchant_name='Shop'");
  upsertFinancialAlert(db, { kind: "new_subscription", title: "New", message: "New", dedupKey: "new" });
  const before = db.get("SELECT total_changes() AS cnt");
  const latest = getLatestWeeklyBriefing(db, null, "GBP", { ...opts, persist: false });
  assert.deepEqual(db.get("SELECT total_changes() AS cnt"), before);
  assert.equal(latest.id, original.id);
  assert.equal(latest.deliveredAt, original.deliveredAt);
  assert.equal(latest.sections.actionItems.uncategorizedTransactionsCount, 0);
  assert.equal(latest.sections.actionItems.openAlertsCount, 1);
  db.close();
});

it("keeps actual spending visible when no complete month has common coverage yet", () => {
  const { db, tx } = fixture();
  tx("old", "2026-01-01", -20, "Food", "Groceries");
  tx("new", "2026-11-27", -120, "Food", "Groceries");
  const category = getSpendingPatterns(db, null, "GBP", opts).categories[0];
  assert.equal(category.latestMonthBase, 120);
  assert.equal(category.baselineMonthsUsed, 0);
  assert.equal(category.drifting, false);
  db.close();
});
