import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BankDatabase } from "../src/db/database.js";
import { listFinancialAlerts } from "../src/engine/alerts.js";
import {
  addDebt,
  getMonthlyOutgoings,
  listDebts,
  matchDebtPayments,
  updateDebtBalance,
} from "../src/engine/debts.js";
import { createEntity, deleteEntity } from "../src/engine/entities.js";
import { normalizeMerchant } from "../src/engine/merchants.js";
import {
  getUpcomingCharges,
  listSubscriptions,
  refreshSubscriptions,
} from "../src/engine/subscriptions.js";
import { detectInternalTransfers } from "../src/engine/transfers.js";
import { FxRateService } from "../src/fx/rates.js";

function seedFixtures(db: BankDatabase) {
  const now = db.nowIso();
  db.run(
    `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
     VALUES ('conn_main', 'enable_banking', 'Revolut', 'RO', 'active', 'personal', ?, ?)`,
    [now, now]
  );
  db.run(
    `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, created_at, updated_at)
     VALUES
       ('acc_ron', 'conn_main', 'personal', 'ext_ron', 'Revolut', 'Revolut RON', 'checking', 'RON', 25000, ?, ?),
       ('acc_pocket_loan', 'conn_main', 'personal', 'ext_pock', 'Revolut', 'Loan Pocket', 'pocket', 'RON', 3000, ?, ?),
       ('acc_cc_revolving', 'conn_main', 'personal', 'ext_cc1', 'BT', 'BT Star Revolving', 'card', 'RON', -4000, ?, ?),
       ('acc_cc_full', 'conn_main', 'personal', 'ext_cc2', 'ING', 'ING Pay-in-Full CC', 'card', 'RON', -1200, ?, ?),
       ('acc_cc_hybrid', 'conn_main', 'personal', 'ext_cc3', 'BCR', 'BCR Hybrid CC', 'card', 'RON', -3000, ?, ?)`,
    [now, now, now, now, now, now, now, now, now, now]
  );
  db.run(
    `INSERT OR REPLACE INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
     VALUES
       ('2026-01-01', 'EUR', 'RON', 5.0, 'test', ?),
       ('2026-01-01', 'RON', 'EUR', 0.2, 'test', ?)`,
    [now, now]
  );
}

function insertTx(
  db: BankDatabase,
  tx: {
    id: string;
    accountId: string;
    date: string;
    amount: number;
    currency: string;
    merchant: string;
    description?: string;
    category?: string | null;
    isInternal?: number;
    isPerson?: number;
  }
) {
  const now = db.nowIso();
  const norm = normalizeMerchant(tx.merchant, tx.description ?? null);
  const amountBase = tx.currency === "RON" ? tx.amount : tx.amount * 5.0;
  db.run(
    `INSERT INTO transactions (
      id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate,
      merchant_name, cleaned_merchant, merchant_key, description, status, category,
      is_internal_transfer, is_person_transfer, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'RON', ?, ?, ?, ?, ?, 'booked', ?, ?, ?, 'open_banking', ?, ?)`,
    [
      tx.id,
      tx.accountId,
      tx.date,
      tx.amount,
      tx.currency,
      amountBase,
      tx.currency === "RON" ? 1 : 5,
      tx.merchant,
      norm.cleanedMerchant,
      norm.merchantKey,
      tx.description ?? tx.merchant,
      tx.category ?? null,
      tx.isInternal ?? 0,
      tx.isPerson ?? 0,
      now,
      now,
    ]
  );
}

describe("Phase 5: Debts, Cross-FX Matching, Funding Pockets vs Connected Credit Cards & monthly_outgoings", () => {
  it("Suite 9: EUR leasing paid from RON checking, variable rate alert, missed payment + auto-resolve, balance override, negative amortization, informal person debt & zero duplicate sub", () => {
    const db = new BankDatabase(":memory:");
    seedFixtures(db);
    const fx = new FxRateService(db, false);

    // 1. Add EUR auto leasing (10,000 EUR left, 6% APR, variable, 500 EUR/mo due on 10th) paid from RON checking
    const leasing = addDebt(db, fx, "RON", {
      lender: "BT Leasing",
      debtType: "leasing",
      originalAmount: 15000,
      balanceLeft: 10000,
      currency: "EUR",
      interestRateApr: 6,
      rateType: "variable",
      monthlyPayment: 500,
      dueDay: 10,
      accountId: "acc_ron",
      balanceAsOfDate: "2026-08-31",
      asOfDate: "2026-09-01",
    });
    assert.equal(leasing.balanceLeft, 10000);
    assert.ok(leasing.amortization.paymentsLeft && leasing.amortization.paymentsLeft > 20);
    assert.ok(leasing.amortization.interestRemaining && leasing.amortization.interestRemaining > 0);
    assert.equal(leasing.amortization.negativeAmortization, false);

    // First payment on Sep 10 in RON: -2,500 RON = 500 EUR exact
    // Monthly interest on 10,000 @ 6% APR = 50 EUR -> principal = 450 EUR -> balance = 9,550 EUR!
    insertTx(db, {
      id: "ls_sep",
      accountId: "acc_ron",
      date: "2026-09-10",
      amount: -2500,
      currency: "RON",
      merchant: "BT LEASING TRANSILVANIA IFN",
      description: "Plata rata leasing auto",
    });

    // Second payment on Oct 10 in RON: -2,600 RON = 520 EUR (+4% variable rate hike!)
    // Monthly interest on 9,550 @ 6% APR = 47.75 EUR -> principal = 472.25 EUR -> balance = 9,077.75 EUR!
    insertTx(db, {
      id: "ls_oct",
      accountId: "acc_ron",
      date: "2026-10-10",
      amount: -2600,
      currency: "RON",
      merchant: "BT LEASING TRANSILVANIA IFN",
      description: "Plata rata leasing auto",
    });

    // Simulate someone running subscriptions BEFORE debts once, then debts BEFORE subscriptions!
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-10-12" });
    assert.equal(
      listSubscriptions(db, fx, "RON", { asOfDate: "2026-10-12" }).subscriptions.some((s) =>
        s.merchantKey.includes("bt leasing")
      ),
      true,
      "Precondition: before debt match, raw recurring engine saw 2 monthly payments"
    );

    // Now run matchDebtPayments followed by refreshSubscriptions (exact post-sync order)
    const matchRes = matchDebtPayments(db, fx, { asOfDate: "2026-10-12" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-10-12" });

    assert.equal(matchRes.paymentsMatched, 2);
    assert.equal(matchRes.amountChangedAlerts, 1, "Expected +4% variable repayment alert on Oct 10");
    assert.ok(matchRes.subscriptionsDeconflicted >= 2, "Accidental subscription links must be removed");

    // Verify ZERO duplicate subscription remains for BT Leasing!
    assert.equal(
      listSubscriptions(db, fx, "RON", { asOfDate: "2026-10-12" }).subscriptions.some((s) =>
        s.merchantKey.includes("bt leasing")
      ),
      false,
      "BT Leasing repayment MUST NOT remain as a duplicate subscription"
    );

    const afterOct = listDebts(db, fx, "RON", { asOfDate: "2026-10-12" }).debts.find(
      (d) => d.id === leasing.id
    )!;
    assert.equal(afterOct.balanceLeft, 9077.75);
    assert.equal(afterOct.paymentsRecorded, 2);
    assert.ok(
      listFinancialAlerts(db, { kind: "debt_amount_changed" }).some((a) => a.relatedId === leasing.id)
    );

    // Advance to Nov 18 (due_day=10 + 5d passed without Nov payment) -> missed payment alert!
    const missedRes = matchDebtPayments(db, fx, { asOfDate: "2026-11-18" });
    assert.equal(missedRes.missedPaymentAlerts, 1);
    assert.ok(
      listFinancialAlerts(db, { kind: "debt_missed_payment" }).some((a) => a.relatedId === leasing.id)
    );

    // Late payment lands on Nov 19 -> auto-resolves debt_missed_payment alert!
    insertTx(db, {
      id: "ls_nov",
      accountId: "acc_ron",
      date: "2026-11-19",
      amount: -2500,
      currency: "RON",
      merchant: "BT LEASING TRANSILVANIA IFN",
    });
    const lateRes = matchDebtPayments(db, fx, { asOfDate: "2026-11-20" });
    assert.equal(lateRes.paymentsMatched, 1);
    assert.ok(lateRes.missedAlertsResolved >= 1);
    assert.equal(
      listFinancialAlerts(db, { kind: "debt_missed_payment" }).some((a) => a.relatedId === leasing.id),
      false,
      "Late payment must auto-resolve debt_missed_payment alert"
    );

    // Statement override via update_debt_balance resets balance & balance_as_of_date cleanly
    const overridden = updateDebtBalance(db, fx, "RON", {
      id: leasing.id,
      balanceLeft: 8500,
      asOfDate: "2026-11-25",
      notes: "Official Nov statement balance",
    });
    assert.equal(overridden.balanceLeft, 8500);
    assert.equal(overridden.balanceAsOfDate, "2026-11-25");

    // 2. Negative amortization guard: 10,000 RON @ 24% APR (monthly interest = 200 RON) with 150 RON payment
    const negDebt = addDebt(db, fx, "RON", {
      lender: "High APR Card",
      debtType: "credit_card",
      balanceLeft: 10000,
      currency: "RON",
      interestRateApr: 24,
      monthlyPayment: 150,
      dueDay: 15,
      asOfDate: "2026-11-25",
    });
    assert.equal(negDebt.amortization.negativeAmortization, true);
    assert.equal(negDebt.amortization.paymentsLeft, null);
    assert.ok(negDebt.amortization.warning?.includes("does not exceed monthly interest"));

    // 3. Informal 'person' debt (0% APR, null monthlyPayment & dueDay) -> no missed alerts, matches ad-hoc P2P transfer!
    const friendDebt = addDebt(db, fx, "RON", {
      lender: "Andrei Popescu",
      debtType: "person",
      balanceLeft: 1500,
      currency: "RON",
      interestRateApr: 0,
      monthlyPayment: null,
      dueDay: null,
      balanceAsOfDate: "2026-11-01",
      asOfDate: "2026-11-01",
    });
    assert.equal(friendDebt.amortization.flexibleSchedule, true);

    // Advance 40 days without payment -> zero missed payment alerts on informal person debt!
    matchDebtPayments(db, fx, { asOfDate: "2026-12-10" });
    assert.equal(
      listFinancialAlerts(db, { kind: "debt_missed_payment" }).some(
        (a) => a.relatedId === friendDebt.id
      ),
      false
    );

    // Ad-hoc P2P repayment of 600 RON reduces balance from 1,500 -> 900 RON!
    insertTx(db, {
      id: "p2p_andrei",
      accountId: "acc_ron",
      date: "2026-12-11",
      amount: -600,
      currency: "RON",
      merchant: "To Andrei Popescu",
      description: "To Andrei Popescu | inapoi din datorie",
      isPerson: 1,
    });
    matchDebtPayments(db, fx, { asOfDate: "2026-12-12" });
    const friendAfter = listDebts(db, fx, "RON", { asOfDate: "2026-12-12" }).debts.find(
      (d) => d.id === friendDebt.id
    )!;
    assert.equal(friendAfter.balanceLeft, 900);

    // Verify upcoming_charges includes fixed-schedule debts (BT Leasing Dec 10)
    const upcoming = getUpcomingCharges(db, fx, "RON", { days: 15, asOfDate: "2026-12-01" });
    assert.ok(
      upcoming.charges.some((c) => c.kind === "debt" && c.name === "BT Leasing" && c.expectedDate === "2026-12-10")
    );
  });

  it("Suite 10: Revolut Loan Pocket vs Connected Credit Cards (revolving, pay-in-full, hybrid) + monthly_outgoings zero double-count + deleteEntity", () => {
    const db = new BankDatabase(":memory:");
    seedFixtures(db);
    const fx = new FxRateService(db, false);

    // Guard: passing a funding pocket as linkedLiabilityAccountId MUST throw!
    assert.throws(
      () =>
        addDebt(db, fx, "RON", {
          lender: "BCR Loan",
          debtType: "loan",
          balanceLeft: 20000,
          currency: "RON",
          monthlyPayment: 1500,
          dueDay: 5,
          linkedLiabilityAccountId: "acc_pocket_loan",
        }),
      /Funding pockets and checking accounts.*MUST be set via accountId/i
    );

    // Case 1: Revolut Loan Pocket (account_id = acc_pocket_loan, linked_liability_account_id = NULL)
    // Internal transfer Checking -> Pocket + external debit Pocket -> BCR Loan
    const loanPocketDebt = addDebt(db, fx, "RON", {
      lender: "BCR Personal Loan",
      debtType: "loan",
      balanceLeft: 20000,
      currency: "RON",
      interestRateApr: 0,
      monthlyPayment: 1500,
      dueDay: 5,
      accountId: "acc_pocket_loan",
      linkedLiabilityAccountId: null,
      balanceAsOfDate: "2026-08-31",
      asOfDate: "2026-12-01",
    });

    // Seed 3 complete months (Sep, Oct, Nov 2026) of real-world activity:
    for (const [m, ym] of [
      ["sep", "2026-09"],
      ["oct", "2026-10"],
      ["nov", "2026-11"],
    ] as const) {
      // Top-up checking -> Loan Pocket (internal transfer) + external debit out of pocket to BCR
      insertTx(db, { id: `top_out_${m}`, accountId: "acc_ron", date: `${ym}-04`, amount: -1500, currency: "RON", merchant: "To Loan Pocket" });
      insertTx(db, { id: `top_in_${m}`, accountId: "acc_pocket_loan", date: `${ym}-04`, amount: 1500, currency: "RON", merchant: "From Revolut RON" });
      insertTx(db, {
        id: `bcr_loan_${m}`,
        accountId: "acc_pocket_loan",
        date: `${ym}-05`,
        amount: -1500,
        currency: "RON",
        merchant: "BCR Personal Loan",
        category: "Housing", // even if tagged Housing, debt_payments excludes it from residual Housing!
      });

      // Fixed bill: Rent 2,000 RON/mo (Housing, non-sub, non-debt)
      insertTx(db, {
        id: `rent_${m}`,
        accountId: "acc_ron",
        date: `${ym}-01`,
        amount: -2000,
        currency: "RON",
        merchant: "Landlord Rent",
        category: "Housing",
      });

      // Subscription: Netflix 50 RON/mo
      insertTx(db, {
        id: `nf_${m}`,
        accountId: "acc_ron",
        date: `${ym}-15`,
        amount: -50,
        currency: "RON",
        merchant: "Netflix",
        category: "Subscriptions & Software",
      });

      // Case 2: Connected Revolving CC (`acc_cc_revolving`) — 0 new spend, 800 RON payment
      insertTx(db, { id: `cc1_out_${m}`, accountId: "acc_ron", date: `${ym}-20`, amount: -800, currency: "RON", merchant: "BT Star Payment" });
      insertTx(db, { id: `cc1_in_${m}`, accountId: "acc_cc_revolving", date: `${ym}-20`, amount: 800, currency: "RON", merchant: "Payment Received" });

      // Case 3: Connected Pay-in-Full CC (`acc_cc_full`) — 1,200 RON spend + 1,200 RON payment
      insertTx(db, { id: `cc2_sp_${m}`, accountId: "acc_cc_full", date: `${ym}-10`, amount: -1200, currency: "RON", merchant: "Carrefour", category: "Groceries" });
      insertTx(db, { id: `cc2_out_${m}`, accountId: "acc_ron", date: `${ym}-22`, amount: -1200, currency: "RON", merchant: "ING CC Payment" });
      insertTx(db, { id: `cc2_in_${m}`, accountId: "acc_cc_full", date: `${ym}-22`, amount: 1200, currency: "RON", merchant: "ING CC Repayment" });

      // Case 4: Connected Hybrid CC (`acc_cc_hybrid`) — 300 RON spend + 800 RON payment
      insertTx(db, { id: `cc3_sp_${m}`, accountId: "acc_cc_hybrid", date: `${ym}-12`, amount: -300, currency: "RON", merchant: "Mega Image", category: "Groceries" });
      insertTx(db, { id: `cc3_out_${m}`, accountId: "acc_ron", date: `${ym}-24`, amount: -800, currency: "RON", merchant: "BCR CC Payment" });
      insertTx(db, { id: `cc3_in_${m}`, accountId: "acc_cc_hybrid", date: `${ym}-24`, amount: 800, currency: "RON", merchant: "BCR CC Repayment" });
    }

    // Add the 3 connected credit cards
    const ccRev = addDebt(db, fx, "RON", {
      lender: "BT Star Revolving",
      debtType: "credit_card",
      balanceLeft: 6400,
      currency: "RON",
      interestRateApr: 0,
      monthlyPayment: 800,
      dueDay: 20,
      accountId: "acc_ron",
      linkedLiabilityAccountId: "acc_cc_revolving",
      balanceAsOfDate: "2026-08-31",
      asOfDate: "2026-12-01",
    });
    const ccFull = addDebt(db, fx, "RON", {
      lender: "ING Pay-in-Full CC",
      debtType: "credit_card",
      balanceLeft: 5000,
      currency: "RON",
      interestRateApr: 0,
      monthlyPayment: 1200,
      dueDay: 22,
      accountId: "acc_ron",
      linkedLiabilityAccountId: "acc_cc_full",
      balanceAsOfDate: "2026-08-31",
      asOfDate: "2026-12-01",
    });
    const ccHybrid = addDebt(db, fx, "RON", {
      lender: "BCR Hybrid CC",
      debtType: "credit_card",
      balanceLeft: 5400,
      currency: "RON",
      interestRateApr: 0,
      monthlyPayment: 800,
      dueDay: 24,
      accountId: "acc_ron",
      linkedLiabilityAccountId: "acc_cc_hybrid",
      balanceAsOfDate: "2026-08-31",
      asOfDate: "2026-12-01",
    });

    // Run full ordered pipeline: transfers -> debts -> subscriptions
    detectInternalTransfers(db);
    matchDebtPayments(db, fx, { asOfDate: "2026-12-01" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-12-01" });

    const debtsView = listDebts(db, fx, "RON", { asOfDate: "2026-12-01" });
    const dPocket = debtsView.debts.find((d) => d.id === loanPocketDebt.id)!;
    const dRev = debtsView.debts.find((d) => d.id === ccRev.id)!;
    const dFull = debtsView.debts.find((d) => d.id === ccFull.id)!;
    const dHybrid = debtsView.debts.find((d) => d.id === ccHybrid.id)!;

    // Loan Pocket matched 3 external debits (20,000 - 3*1,500 = 15,500), 0 coveredByCardSpend
    assert.equal(dPocket.paymentsRecorded, 3);
    assert.equal(dPocket.balanceLeft, 15500);
    assert.equal(dPocket.coveredByCardSpendBase, 0);
    assert.equal(dPocket.incrementalDebtPaydownBase, 1500);

    // Revolving CC: 0 spend -> incremental = 800
    assert.equal(dRev.paymentsRecorded, 3);
    assert.equal(dRev.coveredByCardSpendBase, 0);
    assert.equal(dRev.incrementalDebtPaydownBase, 800);

    // Pay-in-Full CC: 1,200 spend, 1,200 payment -> incremental = 0, covered = 1,200
    assert.equal(dFull.paymentsRecorded, 3);
    assert.equal(dFull.coveredByCardSpendBase, 1200);
    assert.equal(dFull.incrementalDebtPaydownBase, 0);

    // Hybrid CC: 300 spend, 800 payment -> incremental = 500, covered = 300
    assert.equal(dHybrid.paymentsRecorded, 3);
    assert.equal(dHybrid.coveredByCardSpendBase, 300);
    assert.equal(dHybrid.incrementalDebtPaydownBase, 500);

    // Unified monthly_outgoings():
    //   Subscriptions: Netflix 50
    //   Debts incremental: 1500 (Loan Pocket) + 800 (Rev CC) + 0 (Full CC) + 500 (Hybrid CC) = 2800
    //   Other fixed bills: Rent 2000 (Loan Pocket Housing debit excluded via debt_payments!)
    //   Total = 4850 RON EXACT!
    const outgoings = getMonthlyOutgoings(db, fx, "RON", { asOfDate: "2026-12-01" });
    assert.equal(outgoings.breakdown.subscriptions.monthlyBase, 50);
    assert.equal(outgoings.breakdown.debts.monthlyIncrementalBase, 2800);
    assert.equal(outgoings.breakdown.debts.coveredByCardSpendBase, 1500);
    assert.equal(outgoings.breakdown.otherFixedBills.monthlyBase, 2000);
    assert.equal(outgoings.totalMonthlyOutgoingsBase, 4850);

    // Entity deletion safely reassigns business debts to Personal without FK crash
    const biz = createEntity(db, { name: "Firma SRL", kind: "business", country: "RO", currency: "RON" });
    const bizDebt = addDebt(db, fx, "RON", {
      lender: "Biz Leasing",
      debtType: "leasing",
      balanceLeft: 5000,
      currency: "RON",
      monthlyPayment: 500,
      dueDay: 15,
      entityId: biz.id,
      asOfDate: "2026-12-01",
    });
    deleteEntity(db, biz.id);
    const reassigned = listDebts(db, fx, "RON", { asOfDate: "2026-12-01" }).debts.find(
      (d) => d.id === bizDebt.id
    );
    assert.equal(reassigned?.entityId, "personal");
  });
});
