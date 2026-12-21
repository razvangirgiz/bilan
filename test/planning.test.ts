import assert from "node:assert/strict";
import { it } from "node:test";
import { BankDatabase } from "../src/db/database.js";
import { FxRateService } from "../src/fx/rates.js";
import { createEntity } from "../src/engine/entities.js";
import { monthlyIncomes } from "../src/engine/income.js";
import { addDebt } from "../src/engine/debts.js";
import { buildWeeklyBriefingPayload } from "../src/engine/briefing.js";
import { computeAvailableBalances } from "../src/engine/survival.js";
import {
  addWish,
  canAfford,
  configurePlanning,
  estimateNextIncomeDate,
  evaluateWishlist,
  refreshWishStatuses,
} from "../src/engine/wishlist.js";

const entity = "personal",
  asOfDate = "2026-12-21",
  opt = { entity, asOfDate };

function fixture(cash = 5000, cardDebt = 4000) {
  const db = new BankDatabase(":memory:");
  const fx = new FxRateService(db, false);
  const now = asOfDate + "T08:00:00Z";
  db.nowIso = () => now;
  db.run(
    "INSERT INTO connections (id,provider,bank_name,country,status,default_entity_id,created_at,updated_at) VALUES ('fixture','mock','Demo','RO','active','personal',?,?)",
    [now, now]
  );
  function account(id: string, owner: string, type: string, balance: number) {
    db.run(
      `INSERT INTO accounts (id,connection_id,entity_id,external_id,bank_name,alias,account_type,currency,balance,balance_updated_at,created_at,updated_at)
      VALUES (?,'fixture',?,?,'Demo',?,?,'RON',?,?,?,?)`,
      [id, owner, id, id, type, balance, now, now, now]
    );
  }
  account("bank", entity, "checking", cash);
  account("card", entity, "card", -cardDebt);
  addWish(db, { entityId: entity, name: "Bicycle", price: 3000, currency: "RON" });
  function receipt(id: string, date: string, sum: number, oneOff: number, p2p: number, salary = false) {
    db.run(
      `INSERT INTO transactions (id,account_id,booking_date,amount,currency,amount_base,base_currency,status,merchant_name,merchant_key,category,is_person_transfer,is_one_off,created_at,updated_at)
      VALUES (?,'bank',?,?,'RON',?,'RON','booked',?,?,?,?,?,?,?)`,
      [
        id,
        date,
        sum,
        sum,
        salary ? "Payroll" : "Other",
        salary ? "payroll" : "other",
        salary ? "Salary" : null,
        p2p,
        oneOff,
        now,
        now,
      ]
    );
  }
  const decision = (amount = 3000, currency = "RON") =>
    canAfford(db, fx, "RON", { ...opt, amount, currency });
  const wishes = (filter?: string) => evaluateWishlist(db, fx, "RON", { entity: filter, asOfDate });
  const briefing = () => buildWeeklyBriefingPayload(db, fx, "RON", opt).sections.wishlistUpdates;
  function stored() {
    refreshWishStatuses(db, fx, "RON", asOfDate);
    return [
      db.get<{ status: string }>("SELECT status FROM wish_items WHERE entity_id='personal'")!.status,
      db.get<{ n: number }>(
        "SELECT COUNT(*) n FROM financial_alerts WHERE entity_id='personal' AND kind='wish_affordable' AND status='open'"
      )!.n,
    ];
  }
  function schedule(day: number, amount = 4000) {
    return addDebt(db, fx, "RON", {
      lender: "Demo",
      debtType: "credit_card",
      balanceLeft: 4000,
      currency: "RON",
      monthlyPayment: amount,
      dueDay: day,
      linkedLiabilityAccountId: "card",
      accountId: "bank",
      entityId: entity,
      asOfDate,
    });
  }
  return { db, fx, account, receipt, decision, wishes, briefing, stored, schedule };
}

it("does not pool company cash or wish priorities across owners, even in aggregate reports and automatic refreshes", (t) => {
  const { db, account, decision, stored, wishes, briefing } = fixture(1000, 0);
  t.after(() => db.close());
  const firm = createEntity(db, { name: "Studio", kind: "business" });
  const other = createEntity(db, { name: "Other", kind: "business" });
  assert.deepEqual(stored(), ["saving", 0]);
  account("company", firm.id, "checking", 10000);
  account("other", other.id, "checking", 300);
  addWish(db, { name: "Office", price: 9500, currency: "RON", priority: 2, entityId: firm.id });
  addWish(db, { name: "Tractor", price: 400, currency: "RON", priority: 1, entityId: other.id });
  assert.equal(decision().canAffordToday, false);
  assert.deepEqual(stored(), ["saving", 0]);
  assert.deepEqual(stored(), ["saving", 0]);
  assert.equal(briefing().newlyAffordableCount, 0);
  assert.equal(wishes().items.find((i) => i.entityId === entity)?.status, "saving");
  assert.equal(wishes("business").items.find((i) => i.entityId === firm.id)?.status, "affordable");
  assert.equal(wishes("business").items.find((i) => i.entityId === other.id)?.status, "saving");
  assert.equal(
    canAfford(db, new FxRateService(db, false), "RON", { amount: 3000, asOfDate }).canAffordToday,
    false
  );
  db.run("UPDATE accounts SET balance=0 WHERE id='company'");
  assert.deepEqual(stored(), ["saving", 0]);
  assert.equal(
    db.get<{ n: number }>(
      "SELECT COUNT(*) n FROM financial_alerts WHERE status='open' AND kind='wish_affordable'"
    )!.n,
    0
  );
});

for (const [label, oneOff, p2p] of [
  ["one-off", 1, 0],
  ["unclassified personal payment", 0, 1],
] as const) {
  it("does not infer payday or monthly savings from a large " + label, (t) => {
    const { db, receipt, decision, schedule, wishes, briefing } = fixture();
    t.after(() => db.close());
    for (const month of ["09", "10", "11"])
      receipt("salary" + month, "2026-" + month + "-28", 5000, 0, 0, true);
    schedule(24);
    const check = () => {
      const before = db.get<{ n: number }>("SELECT total_changes() n")!.n;
      const a = decision();
      assert.equal(a.breakdown.nextExpectedIncomeDate, "2026-12-28");
      assert.equal(a.freeMoneyNowBase, 1000);
      assert.equal(a.canAffordToday, false);
      assert.equal(a.breakdown.normalizedMonthlySurplusBase, 5000);
      assert.equal(wishes(entity).items[0].status, "saving");
      assert.equal(briefing().newlyAffordableCount, 0);
      assert.equal(db.get<{ n: number }>("SELECT total_changes() n")!.n, before);
    };
    check();
    receipt("extra", "2026-11-22", 20000, oneOff, p2p);
    check();
    configurePlanning(db, { entityId: entity, expectedPaydayDay: 28 });
    check();
  });
}

it("uses recurring receipts, accepts a confirmed person salary and respects a configured payday", (t) => {
  const { db, receipt } = fixture();
  t.after(() => db.close());
  receipt("a", "2026-10-15", 4000, 0, 1, true);
  assert.equal(estimateNextIncomeDate(db, entity, asOfDate).source, "default_next_month");
  receipt("b", "2026-11-15", 4000, 0, 1, true);
  assert.equal(estimateNextIncomeDate(db, entity, asOfDate).nextIncomeDate, "2027-01-15");
  configurePlanning(db, { expectedPaydayDay: 26 });
  assert.equal(estimateNextIncomeDate(db, entity, asOfDate).nextIncomeDate, "2026-12-26");
});

it("distinguishes an unknown card payment from a full statement or a smaller installment", (t) => {
  const { db, fx, decision, stored, schedule } = fixture();
  t.after(() => db.close());
  configurePlanning(db, { expectedPaydayDay: 28 });
  assert.equal(computeAvailableBalances(db, fx, "RON", entity).netLiquidAfterCardsBase, 1000);
  assert.equal(decision().canAffordToday, false);
  assert.equal(decision(6000).canAffordToday, false);
  assert.equal(decision(1000).canAffordToday, true);
  assert.deepEqual(stored(), ["saving", 0]);
  schedule(24);
  assert.equal(decision().freeMoneyNowBase, 1000);
  assert.deepEqual(stored(), ["saving", 0]);
  assert.deepEqual(stored(), ["saving", 0]);
  db.run("UPDATE debts SET monthly_payment=400");
  configurePlanning(db, { safetyBufferAmount: 500 });
  assert.equal(decision().freeMoneyNowBase, 4100);
  assert.equal(decision().canAffordToday, true);
  assert.deepEqual(stored(), ["affordable", 1]);
});

const statement = { accountId: "card", dueDate: "2026-12-24", amountDue: 400 };

it("bounds card uncertainty, applies only the current statement and never counts a linked schedule twice", (t) => {
  const { db, fx, decision, stored, wishes, schedule } = fixture();
  t.after(() => db.close());
  configurePlanning(db, { safetyBufferAmount: 500, expectedPaydayDay: 28 });
  assert.equal(decision().decision, "needs_info");
  assert.equal(decision(4501).decision, "no");
  assert.equal(decision(500).decision, "yes");
  assert.equal(decision().maximumFreeMoneyBase, 4500);
  assert.equal(decision().freeMoneyNowBase, 500);
  configurePlanning(db, { cardStatement: statement }, { fx, baseCurrency: "RON" });
  assert.equal(decision().freeMoneyNowBase, 4100);
  assert.deepEqual(stored(), ["affordable", 1]);
  assert.equal(wishes().items[0].decision, "yes");
  configurePlanning(db, { cardStatement: { ...statement, dueDate: "2027-01-03" } });
  assert.equal(decision().freeMoneyNowBase, 4500);
  configurePlanning(db, { cardStatement: { ...statement, amountDue: 0 } });
  assert.equal(decision().freeMoneyNowBase, 4500);
  db.run("UPDATE accounts SET balance_updated_at='2026-12-25'");
  const expired = canAfford(db, fx, "RON", { ...opt, asOfDate: "2026-12-25", amount: 3000 });
  assert.equal(expired.decision, "needs_info");
  assert.equal(expired.breakdown.upcomingObligations.length, 0);
  schedule(24, 700);
  assert.throws(() => configurePlanning(db, { cardStatement: statement }), /schedule/i);
  assert.equal(decision().freeMoneyNowBase, 3800);
  db.run("UPDATE debts SET end_date='2026-12-10'");
  assert.equal(decision().freeMoneyNowBase, 4500);
  db.run("DELETE FROM card_statements");
  assert.equal(decision().decision, "needs_info");
  assert.deepEqual(stored(), ["saving", 0]);
  assert.equal(
    db.get<{ status: string }>("SELECT status FROM financial_alerts WHERE kind='wish_affordable'")!.status,
    "resolved"
  );
});

it("nets a later paired payment but not a retail refund or a payment included in the stated amount", (t) => {
  const { db, fx, receipt } = fixture();
  t.after(() => db.close());
  configurePlanning(db, { cardStatement: statement });
  const read = () =>
    canAfford(db, fx, "RON", { ...opt, amount: 3000, asOfDate: "2026-12-22" }).breakdown.cards[0].amountDue;
  receipt("refund", "2026-12-22", 50, 0, 0);
  db.run("UPDATE transactions SET account_id='card' WHERE id='refund'");
  assert.equal(read(), 400);
  for (const [i, date] of ["2026-12-20", "2026-12-22"].entries()) {
    receipt("out" + i, date, -125, 0, 0);
    receipt("in" + i, date, 125, 0, 0);
    db.run("UPDATE transactions SET is_internal_transfer=1,transfer_pair_id=? WHERE id=?", [
      "in" + i,
      "out" + i,
    ]);
    db.run(
      "UPDATE transactions SET account_id='card',is_internal_transfer=1,transfer_pair_id=? WHERE id=?",
      ["out" + i, "in" + i]
    );
  }
  assert.equal(read(), 275);
  db.run("UPDATE accounts SET balance=-100 WHERE id='card'");
  assert.equal(read(), 100);
});

it("reserves the unpaid portion of the linked debt and accounts for pending debits exactly once", (t) => {
  const { db, receipt, decision, schedule } = fixture();
  t.after(() => db.close());
  schedule(24, 400);
  receipt("paid", asOfDate, -150, 0, 0);
  db.run(
    `INSERT INTO debt_payments(debt_id,transaction_id,payment_date,amount_tx_native,tx_currency,amount_debt_currency,principal_portion,interest_portion,balance_after,created_at)
    SELECT id,'paid',?,150,'RON',150,150,0,3850,? FROM debts`,
    [asOfDate, asOfDate]
  );
  assert.equal(decision().freeMoneyNowBase, 4750);
  db.run("UPDATE debt_payments SET amount_debt_currency=400");
  assert.equal(decision().freeMoneyNowBase, 5000);
  receipt("hold", asOfDate, -100, 0, 0);
  db.run("UPDATE transactions SET status='pending' WHERE id='hold'");
  for (const available of [null, 5000, 4950, 4900]) {
    db.run("UPDATE accounts SET available_balance=? WHERE id='bank'", [available]);
    assert.equal(decision().freeMoneyNowBase, 4900);
  }
  db.run("UPDATE accounts SET available_balance=9000 WHERE id='bank'");
  assert.equal(decision().freeMoneyNowBase, 4900);
});

it("marks stale, partial or unpriced data as uncertain without leaving a positive wish alert", (t) => {
  const { db, decision, stored, wishes, briefing } = fixture(5000, 0);
  t.after(() => db.close());
  assert.deepEqual(stored(), ["affordable", 1]);
  db.run("UPDATE connections SET status='error'");
  assert.equal(decision().decision, "needs_info");
  assert.equal(briefing().needsInfoCount, 1);
  assert.deepEqual(stored(), ["saving", 0]);
  db.run("UPDATE connections SET status='active'");
  db.run("UPDATE accounts SET balance_updated_at='2026-12-15' WHERE id='bank'");
  assert.equal(decision().decision, "needs_info");
  assert.ok(decision().issues.some((x) => x.code === "stale_balance"));
  db.run("UPDATE connections SET provider='enable_banking'");
  db.run("UPDATE accounts SET balance_updated_at=NULL WHERE id='bank'");
  assert.equal(decision().decision, "needs_info");
  assert.ok(decision().issues.some((x) => x.code === "stale_balance"));
  db.run("UPDATE accounts SET balance_updated_at=? WHERE id='bank'", [asOfDate]);
  assert.equal(decision(20, "XYZ").decision, "needs_info");
  assert.equal(decision(20, "XYZ").requestedAmountBase, null);
  addWish(db, { name: "Unknown", price: 10, currency: "XYZ", priority: 1 });
  assert.deepEqual(
    wishes().items.map((i) => i.decision),
    ["needs_info", "needs_info"]
  );
  assert.deepEqual(stored(), ["saving", 0]);
  db.run("UPDATE accounts SET currency='XYZ' WHERE id='bank'");
  assert.equal(decision().decision, "needs_info");
  assert.equal(decision().maximumFreeMoneyBase, null);
});

it("validates the workspace and rolls all settings, the statement and alerts back on failure", (t) => {
  const { db, fx, decision } = fixture();
  t.after(() => db.close());
  const firm = createEntity(db, { name: "Company", kind: "business" });
  for (const bad of [
    { amountDue: -1 },
    { amountDue: 4001 },
    { dueDate: "2026-02-31" },
    { dueDate: "2026-12-20" },
    { accountId: "bank" },
  ]) {
    assert.throws(() => configurePlanning(db, { cardStatement: { ...statement, ...bad } }));
  }
  assert.throws(() => configurePlanning(db, { entityId: firm.id, cardStatement: statement }));
  db.run("UPDATE accounts SET hidden=1 WHERE id='card'");
  assert.throws(() => configurePlanning(db, { cardStatement: statement }));
  assert.equal(decision().decision, "yes");
  db.run("UPDATE accounts SET hidden=0 WHERE id='card'");
  db.run(
    `CREATE TRIGGER stop_alert BEFORE INSERT ON financial_alerts BEGIN SELECT RAISE(ABORT,'interrupted'); END`
  );
  assert.throws(
    () =>
      configurePlanning(
        db,
        { cardStatement: statement, safetyBufferAmount: 100 },
        { fx, baseCurrency: "RON" }
      ),
    /interrupted/
  );
  assert.equal(db.get("SELECT 1 FROM card_statements"), undefined);
  assert.equal(decision().breakdown.safetyBufferBase, 0);
  assert.equal(decision().decision, "needs_info");
  assert.equal(db.get<{ status: string }>("SELECT status FROM wish_items")!.status, "saving");
});

it("keeps two personal profiles separate even if their filter is ambiguous", (t) => {
  const { db, fx, account, stored } = fixture(1000, 0);
  t.after(() => db.close());
  const second = createEntity(db, { name: "Second", kind: "personal" });
  account("other", second.id, "checking", 9000);
  const a = (filter: string) => canAfford(db, fx, "RON", { entity: filter, asOfDate, amount: 3000 });
  assert.equal(a("personal").decision, "needs_info");
  assert.equal(a("id:personal").decision, "no");
  assert.equal(a("id:" + second.id).decision, "yes");
  assert.deepEqual(stored(), ["saving", 0]);
});

it("uses only the eligible lines of split income and never projects a salary twice in the current month", (t) => {
  const { db, receipt } = fixture();
  t.after(() => db.close());
  for (const date of ["2026-10-24", "2026-11-24", "2026-12-21"]) {
    receipt(date, date, 6000, 0, 1, true);
    for (const [category, amount] of [
      ["Salary", 2000],
      ["Salary", 3000],
      ["Transfers to People", 1000],
    ] as const) {
      db.run(
        "INSERT INTO transaction_splits(transaction_id,category,amount,amount_base,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        [date, category, amount, amount, date, date]
      );
    }
  }
  assert.equal(monthlyIncomes(db, entity, asOfDate)[0].amountBase, 5000);
  assert.equal(estimateNextIncomeDate(db, entity, asOfDate).nextIncomeDate, "2027-01-24");
});

it("excludes only refunded split lines from recurring income and the normalized monthly surplus", (t) => {
  const { db, receipt, decision } = fixture(5000, 0);
  t.after(() => db.close());
  for (const date of ["2026-10-25", "2026-11-25"]) {
    receipt(date, date, 1500, 0, 0);
    for (const [category, amount] of [
      ["Salary", 500],
      ["Refunds", 1000],
    ] as const) {
      db.run(
        "INSERT INTO transaction_splits(transaction_id,category,amount,amount_base,created_at,updated_at) VALUES (?,?,?,?,?,?)",
        [date, category, amount, amount, date, date]
      );
    }
  }
  assert.deepEqual(
    monthlyIncomes(db, entity, asOfDate).map((i) => i.amountBase),
    [500]
  );
  assert.equal(decision().breakdown.normalizedMonthlySurplusBase, 500);
});
