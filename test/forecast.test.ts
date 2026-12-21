import assert from "node:assert/strict";
import { it } from "node:test";
import { BankDatabase } from "../src/db/database.js";
import { FxRateService } from "../src/fx/rates.js";
import { createEntity } from "../src/engine/entities.js";
import { addDebt } from "../src/engine/debts.js";
import { configurePlanning } from "../src/engine/wishlist.js";
import {
  cashflowForecast,
  recordForecastSnapshots,
  type ForecastTransfer,
} from "../src/engine/forecast.js";
import { buildWeeklyBriefingPayload } from "../src/engine/briefing.js";
import { addDaysIso } from "../src/utils/dates.js";

const start = "2026-12-21";
function ledger(cash = 5000) {
  const db = new BankDatabase(":memory:");
  const fx = new FxRateService(db, false);
  let today = start;
  db.nowIso = () => today + "T10:00:00Z";
  const now = db.nowIso();
  db.run(
    "INSERT INTO connections (id,provider,bank_name,country,status,created_at,updated_at) VALUES ('fixture','mock','Demo','RO','active',?,?)",
    [now, now]
  );
  function account(id: string, balance: number, owner = "personal", type = "checking", currency = "RON") {
    db.run(
      `INSERT INTO accounts (id,connection_id,entity_id,external_id,bank_name,alias,account_type,currency,balance,balance_updated_at,created_at,updated_at)
      VALUES (?,'fixture',?,?,'Demo',?,?,?,?,?,?,?)`,
      [id, owner, id, id, type, currency, balance, db.nowIso(), now, now]
    );
  }
  account("bank", cash);
  function tx(
    id: string,
    date: string,
    amount: number,
    category: string,
    key = "merchant",
    account = "bank"
  ) {
    db.run(
      `INSERT INTO transactions (id,account_id,booking_date,amount,currency,amount_base,base_currency,status,merchant_name,cleaned_merchant,merchant_key,category,created_at,updated_at)
      VALUES (?,?,?,?,'RON',?,'RON','booked',?,?,?,?,?,?)`,
      [id, account, date, amount, amount, key, key, key, category, now, now]
    );
  }
  function loan(day: number, amount: number, accountId: string | null = "bank") {
    return addDebt(db, fx, "RON", {
      lender: "Demo Loan",
      debtType: "loan",
      balanceLeft: amount * 10,
      currency: "RON",
      monthlyPayment: amount,
      dueDay: day,
      accountId,
      entityId: "personal",
      asOfDate: start,
    });
  }
  const run = (days = 30, transfers?: ForecastTransfer[]) =>
    cashflowForecast(db, fx, "RON", { entity: "id:personal", asOfDate: today, days, transfers })
      .byEntity[0];
  const advance = (offset: number, balance: number) => {
    today = addDaysIso(start, offset);
    db.run("UPDATE accounts SET balance_updated_at=?", [db.nowIso()]);
    db.run("UPDATE accounts SET balance=? WHERE id='bank'", [balance]);
  };
  const save = () => {
    db.run(
      "INSERT INTO sync_runs(connection_id,started_at,finished_at,status,accounts_synced) VALUES ('fixture',?,?,'success',1)",
      [db.nowIso(), db.nowIso()]
    );
    return recordForecastSnapshots(db, fx, "RON", ["fixture"]);
  };
  const changes = () => db.get<{ n: number }>("SELECT total_changes() n")!.n;
  return { db, fx, account, tx, loan, run, advance, save, changes };
}

it("reports the intra-day low before a same-day salary, separately from the closing balance and simple baseline", (t) => {
  const { db, fx, tx, loan, run, changes } = ledger(1000);
  t.after(() => db.close());
  for (const month of ["09", "10", "11"])
    tx("sal" + month, "2026-" + month + "-24", 5000, "Salary", "payroll");
  configurePlanning(db, { safetyBufferAmount: 500 });
  loan(24, 1200);
  const stamp = changes();
  const result = run();
  assert.equal(result.days.length, 30);
  assert.equal(result.days[0].date, "2026-12-22");
  assert.equal(result.days[29].date, "2027-01-20");
  assert.deepEqual(
    result.days[2].events.map((e) => [e.kind, e.certainty, e.balanceAfterBase]),
    [
      ["debt", "confirmed", -200],
      ["income", "estimated", 4800],
    ]
  );
  assert.equal(result.days[2].closingBase, 4800);
  assert.equal(result.days[2].baselineBase, -200);
  assert.equal(result.minimumBalanceBase, -200);
  assert.equal(result.minimumDate, "2026-12-24");
  assert.equal(result.firstBelowReserve?.kind, "debt");
  assert.equal(result.firstBelowReserve?.shortfallBase, 700);
  assert.equal(result.accounts[0].firstShortfall?.shortfallBase, 200);
  assert.equal(result.firstBelowReserve?.sourceId, result.days[2].events[0].sourceId);
  assert.equal(result.status, "deficit");
  assert.deepEqual(run(7).days, result.days.slice(0, 7));
  const b = buildWeeklyBriefingPayload(db, fx, "RON", { entity: "personal", asOfDate: start });
  assert.equal(b.sections.forecast[0].minimumBalanceBase, -200);
  assert.deepEqual(run(), result);
  assert.equal(changes(), stamp);
});

it("keeps a shortage on a specific payment account visible when other cash covers the household", (t) => {
  const { db, fx, loan, account, run } = ledger(50);
  t.after(() => db.close());
  account("other", 4000);
  const biz = createEntity(db, { name: "Acme", kind: "business" });
  account("company", 50000, biz.id);
  account("secret", 10000);
  db.run("UPDATE accounts SET hidden=1 WHERE id='secret'");
  loan(23, 200);
  const f = run();
  assert.equal(f.openingBalanceBase, 4050);
  assert.equal(f.firstBelowReserve, null);
  assert.equal(f.firstAccountShortfall?.accountId, "bank");
  assert.equal(f.firstAccountShortfall?.shortfallBase, 150);
  assert.equal(f.firstAccountShortfall?.date, "2026-12-23");
  assert.equal(f.closingBalanceBase, 3850);
  const all = cashflowForecast(db, fx, "RON", { asOfDate: start });
  assert.equal(all.byEntity.length, 2);
  assert.deepEqual(
    all.byEntity.find((o) => o.entityId === "personal"),
    f
  );
  assert.equal(all.byEntity.find((o) => o.entityId === biz.id)?.closingBalanceBase, 50000);
  const move = { date: "2026-12-22", amount: 150, fromAccountId: "other", toAccountId: "bank" };
  const moved = run(30, [move]);
  assert.equal(moved.firstAccountShortfall, null);
  assert.equal(moved.days[0].closingBase, 4050);
  assert.equal(moved.days[0].accountBalancesBase.bank, 200);
  assert.equal(moved.days[0].accountBalancesBase.other, 3850);
  assert.equal(moved.closingBalanceBase, f.closingBalanceBase);
  assert.deepEqual(run(), f);
  account("foreign", 20, "personal", "checking", "EUR");
  for (const bad of [
    { fromAccountId: "secret" },
    { fromAccountId: "company" },
    { fromAccountId: "foreign" },
    { fromAccountId: "bank" },
    { amount: 0 },
    { date: start },
  ]) {
    assert.throws(() => run(30, [{ ...move, ...bad }]), /transfer/i);
  }
  assert.throws(
    () => cashflowForecast(db, fx, "RON", { transfers: [move], asOfDate: start }),
    /workspace/i
  );
  assert.throws(() => run(90), /30/);
});

it("uses complete months and excludes recurring bills, refunds, transfers and one-offs from variable spending", (t) => {
  const { db, tx, run } = ledger(3000);
  t.after(() => db.close());
  for (const [month, amount] of [
    ["09", 300],
    ["10", 310],
    ["11", 300],
  ] as const) {
    const ym = "2026-" + month;
    tx("food" + month, ym + "-01", -amount, "Groceries", "grocer");
    tx("rent" + month, ym + "-25", -600, "Housing", "rent");
    tx("one" + month, ym + "-10", -120, "Extras", "laptop");
    tx("move" + month, ym + "-15", -200, "Transfer", "savings");
  }
  db.run("UPDATE transactions SET is_internal_transfer=1 WHERE id LIKE 'move%'");
  db.run("UPDATE transactions SET is_one_off=1 WHERE id LIKE 'one%'");
  tx("return", "2026-11-12", -50, "Shopping", "Zara");
  tx("refund", "2026-11-16", 50, "Refunds", "Zara");
  tx("recent", "2026-12-02", -999, "Food", "grocer");
  tx("pending", "2026-12-20", -75, "Shopping", "store");
  db.run("UPDATE transactions SET status='pending' WHERE id='pending'");
  db.run("UPDATE accounts SET available_balance=2925");
  const f = run();
  assert.equal(f.openingBalanceBase, 2925);
  assert.equal(f.variableSpending[0].coveredDays, 91);
  assert.equal(f.variableSpending[0].dailyBase, 10);
  assert.equal(f.days.flatMap((d) => d.events).filter((e) => e.kind === "fixed_bill").length, 1);
  assert.equal(f.days[29].baselineBase, 2325);
  assert.equal(f.closingBalanceBase, 2025);
  assert.equal(f.days[0].events[0].certainty, "estimated");
});

it("limits confirmed card statements to their cycle, distinguishes unknown exposure and avoids inventing salary amounts", (t) => {
  const { db, account, run } = ledger();
  t.after(() => db.close());
  account("visa", -4000, "personal", "card");
  configurePlanning(db, { safetyBufferAmount: 1500, expectedPaydayDay: 27 });
  const unknown = run();
  assert.equal(unknown.status, "needs_info");
  assert.equal(unknown.minimumIfCardsDueBase, 1000);
  assert.equal(unknown.minimumBalanceBase, 5000);
  assert.ok(unknown.issues.some((i) => i.code === "unknown_income_amount"));
  assert.equal(unknown.days.flatMap((d) => d.events).length, 0);
  configurePlanning(db, { cardStatement: { accountId: "visa", amountDue: 400, dueDate: "2026-12-24" } });
  const known = run();
  assert.equal(known.closingBalanceBase, 4600);
  assert.equal(known.days[2].events[0].kind, "card_statement");
  assert.equal(known.days[2].events[0].accountId, null);
  assert.equal(known.days[2].events[0].certainty, "confirmed");
  assert.equal(known.accounts.find((a) => a.accountId === "bank")?.closingBase, 5000);
  assert.equal(known.accounts.find((a) => a.accountId === "visa")?.closingBase, -3600);
  assert.equal(known.unassignedPaymentsBase, 400);
  assert.equal(known.firstBelowReserve, null);
});

it("distinguishes existing deficits, overdue payments and unavailable balances from zero", (t) => {
  const { db, loan, run, account } = ledger(500);
  t.after(() => db.close());
  loan(20, 250);
  configurePlanning(db, { safetyBufferAmount: 400 });
  const overdue = run();
  assert.equal(overdue.today.events[0].dueDate, "2026-12-20");
  assert.equal(overdue.firstBelowReserve?.date, start);
  assert.equal(overdue.days[0].closingBase, 250);
  configurePlanning(db, { safetyBufferAmount: 550 });
  assert.equal(run().firstBelowReserve?.kind, "opening");
  account("exotic", 10, "personal", "checking", "XYZ");
  const incomplete = run();
  assert.equal(incomplete.status, "needs_info");
  assert.equal(incomplete.minimumBalanceBase, null);
  assert.equal(incomplete.days[0].closingBase, null);
  assert.equal(incomplete.firstBelowReserve, null);
  db.run("UPDATE accounts SET hidden=1 WHERE id='exotic'");
  db.run("UPDATE connections SET status='error'");
  assert.equal(run().closingBalanceBase, null);
  db.run("UPDATE connections SET status='active'");
  db.run("UPDATE accounts SET balance_updated_at='2026-10-10'");
  assert.equal(run().status, "needs_info");
});

it("compares only observed dates and matching account coverage at 7 and 30 days, preserving the original threshold", (t) => {
  const { db, run, account, advance, save } = ledger(1000);
  t.after(() => db.close());
  configurePlanning(db, { safetyBufferAmount: 500 });
  assert.equal(save(), 1);
  save();
  assert.equal(run().accuracy.snapshots, 1);
  assert.equal(run().accuracy.at7Days.medianAbsoluteErrorBase, null);
  advance(7, 400);
  configurePlanning(db, { safetyBufferAmount: 200 });
  save();
  assert.equal(run().accuracy.at7Days.missedDeficits, 1);
  assert.equal(run().accuracy.at7Days.medianAbsoluteErrorBase, 600);
  assert.equal(run().accuracy.at7Days.baselineMedianAbsoluteErrorBase, 600);
  advance(14, 800);
  save();
  assert.equal(run().accuracy.at7Days.compared, 2);
  assert.equal(run().accuracy.at7Days.medianAbsoluteErrorBase, 500);
  advance(30, 750);
  save();
  assert.equal(run().accuracy.at30Days.compared, 1);
  assert.equal(run().accuracy.at30Days.medianAbsoluteErrorBase, 250);
  account("new", 1000);
  advance(37, 750);
  save();
  assert.equal(run().accuracy.at30Days.compared, 1);
  assert.equal(run().accuracy.at7Days.compared, 2);
  db.run("UPDATE connections SET status='error'");
  advance(44, 1000);
  assert.equal(save(), 0);
  db.run("UPDATE connections SET status='active'");
  db.run("UPDATE accounts SET balance_updated_at='2026-12-21'");
  assert.equal(save(), 0);
  assert.equal(recordForecastSnapshots(db, new FxRateService(db, false), "RON", []), 0);
  assert.equal(run().accuracy.snapshots, 5);
});

it("applies a card payment to the chosen account and drops its assignment if the account leaves the workspace", (t) => {
  const { db, account, run } = ledger(100);
  t.after(() => db.close());
  account("backup", 2000);
  account("card", -900, "personal", "card");
  const firm = createEntity(db, { name: "Business", kind: "business" });
  account("office", 1500, firm.id);
  const statement = { accountId: "card", paymentAccountId: "bank", amountDue: 400, dueDate: "2026-12-23" };
  configurePlanning(db, { cardStatement: statement });
  const f = run();
  assert.equal(f.closingBalanceBase, 1700);
  assert.equal(f.unassignedPaymentsBase, 0);
  assert.equal(f.firstAccountShortfall?.accountId, "bank");
  assert.equal(f.firstAccountShortfall?.shortfallBase, 300);
  assert.equal(f.days[1].accountBalancesBase.card, -500);
  for (const paymentAccountId of ["office", "card", "missing"]) {
    assert.throws(
      () => configurePlanning(db, { cardStatement: { ...statement, paymentAccountId } }),
      /account/i
    );
  }
  db.run("UPDATE accounts SET entity_id=? WHERE id='bank'", [firm.id]);
  const moved = run();
  assert.equal(moved.unassignedPaymentsBase, 400);
  assert.equal(moved.firstAccountShortfall, null);
  assert.equal(moved.days[1].events[0].accountId, null);
  assert.equal(moved.days[1].accountBalancesBase.bank, undefined);
});

it("tracks false alarms separately from missed deficits and compares the payments-only forecast", (t) => {
  const { db, tx, run, advance, save } = ledger(600);
  t.after(() => db.close());
  for (const month of ["09", "10", "11"])
    tx("groceries" + month, "2026-" + month + "-01", -600, "Groceries");
  configurePlanning(db, { safetyBufferAmount: 500 });
  save();
  advance(7, 600);
  save();
  const score = run().accuracy.at7Days;
  assert.equal(score.compared, 1);
  assert.equal(score.falseAlarms, 1);
  assert.equal(score.baselineFalseAlarms, 0);
  assert.equal(score.baselineMedianAbsoluteErrorBase, 0);
  assert.ok(score.medianAbsoluteErrorBase! > 100);
  advance(60, 0);
  save();
  assert.equal(run().accuracy.at30Days.compared, 0);
  assert.equal(run().accuracy.at30Days.missingObservations, 2);
});

it("credits only the principal to a linked loan and retains the full payment in cash", (t) => {
  const { db, fx, account, run } = ledger(1000);
  t.after(() => db.close());
  account("loan", -1000, "personal", "loan");
  addDebt(db, fx, "RON", {
    lender: "Demo Loan",
    debtType: "loan",
    balanceLeft: 1000,
    monthlyPayment: 100,
    currency: "RON",
    interestRateApr: 12,
    dueDay: 24,
    linkedLiabilityAccountId: "loan",
    accountId: "bank",
    asOfDate: start,
  });
  const f = run();
  assert.equal(f.closingBalanceBase, 900);
  assert.equal(f.days[2].accountBalancesBase.loan, -910);
});

it("keeps matched renewals and debt repayments out of the daily spending rate and converts native charges", (t) => {
  const { db, account, tx, run, loan } = ledger(1000);
  t.after(() => db.close());
  const now = db.nowIso();
  account("euro", 100, "personal", "checking", "EUR");
  db.run(
    "INSERT INTO fx_rates(rate_date,from_currency,to_currency,rate,source,fetched_at) VALUES (?,'EUR','RON',5,'fixture',?)",
    [start, now]
  );
  db.run(
    `INSERT INTO subscriptions(id,entity_id,account_id,merchant_clean,merchant_key,amount_native,currency,cadence,status,source,next_expected_date,created_at,updated_at)
   VALUES ('sub','personal','euro','Example','example',10,'EUR','monthly','active','manual','2026-12-27',?,?)`,
    [now, now]
  );
  loan(24, 100);
  for (const month of ["09", "10", "11"]) {
    const ym = "2026-" + month;
    tx("food" + month, ym + "-01", -30, "Groceries", "groceries");
    tx("sub" + month, ym + "-27", -50, "Utilities & Telecom", "example", "euro");
    tx("debt" + month, ym + "-24", -100, "Housing", "loan");
    db.run("UPDATE transactions SET amount=-10,currency='EUR' WHERE id=?", ["sub" + month]);
    db.run(
      "INSERT INTO subscription_transactions(subscription_id,transaction_id,amount_native,charge_date) VALUES ('sub',?,10,?)",
      ["sub" + month, ym + "-27"]
    );
    db.run(
      `INSERT INTO debt_payments(debt_id,transaction_id,payment_date,amount_tx_native,tx_currency,amount_debt_currency,principal_portion,interest_portion,balance_after,created_at)
     SELECT id,?,?,100,'RON',100,100,0,1000,? FROM debts`,
      ["debt" + month, ym + "-24", now]
    );
  }
  const f = run();
  assert.equal(f.openingBalanceBase, 1500);
  assert.equal(
    f.variableSpending.reduce((n, r) => n + r.totalBase, 0),
    90
  );
  assert.equal(f.days[29].baselineBase, 1350);
  const sub = f.days[5].events.find((e) => e.kind === "subscription")!;
  assert.equal(sub.amountBase, -50);
  assert.equal(sub.sourceAmount, 10);
  assert.equal(sub.sourceCurrency, "EUR");
  assert.equal(sub.accountBalanceAfterBase, 450);
  assert.equal(f.closingBalanceBase, 1320.33);
  db.run("DELETE FROM fx_rates");
  assert.equal(run().closingBalanceBase, null);
  assert.equal(run().status, "needs_info");
});

it("respects configured payday, month-end clamping and a calendar window that crosses a leap day", (t) => {
  const { db, fx, tx } = ledger(500);
  t.after(() => db.close());
  const date = "2028-02-20";
  db.run("UPDATE accounts SET balance_updated_at=?", [date]);
  tx("dec", "2027-12-27", 1000, "Salary", "payroll");
  tx("jan", "2028-01-27", 1000, "Salary", "payroll");
  configurePlanning(db, { expectedPaydayDay: 31 });
  const f = cashflowForecast(db, fx, "RON", { entity: "personal", asOfDate: date }).byEntity[0];
  assert.deepEqual(
    f.days
      .flatMap((d) => d.events)
      .filter((e) => e.kind === "income")
      .map((e) => e.date),
    ["2028-02-29"]
  );
  assert.equal(f.closingBalanceBase, 1500);
});
