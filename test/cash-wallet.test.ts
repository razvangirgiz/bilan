import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.js";
import { BankDatabase, type AccountRow, type ConnectionRow } from "../src/db/database.js";
import { getCashflowReport, getMoneyFlowReport, getOverview } from "../src/engine/analytics.js";
import {
  addCashPayment,
  addCashReceived,
  deleteCashEntry,
  getCashBalance,
  linkCashTransfer,
  reconcileCashBalance,
  syncBankCashMovements,
} from "../src/engine/cash.js";
import { createEntity, deleteEntity } from "../src/engine/entities.js";
import { computeRefundAttribution } from "../src/engine/refunds.js";
import { SyncService } from "../src/engine/sync.js";
import { FxRateService } from "../src/fx/rates.js";
import type { BankProvider, NormalizedAccount, NormalizedTransaction } from "../src/providers/types.js";

class FakeBank implements BankProvider {
  public readonly name = "enable_banking";
  public accounts: NormalizedAccount[] = [];
  public txs: NormalizedTransaction[] = [];
  async fetchAccounts(_conn: ConnectionRow) {
    return this.accounts;
  }
  async fetchTransactions(_conn: ConnectionRow, _acc: AccountRow, _from: string) {
    return this.txs;
  }
}

describe("Phase 3: Cash Wallet, ATM/Deposit Pairing & Lifecycle Protections", () => {
  it("handles opening balance (0 phantom income, same-day ATM cutoff), next-day ATM pairing, ATM fee rejection, foreign ATM, non-income receipts, count reconciliation & undo", async () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);
    const now = db.nowIso();
    db.run(
      `INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
       VALUES ('2026-12-03', 'EUR', 'RON', 5.0, 'bnr', ?),
              ('2026-12-03', 'RON', 'EUR', 0.2, 'bnr', ?)`,
      [now, now]
    );
    const config = loadConfig({ dbPath: ":memory:", baseCurrency: "RON", minSyncIntervalMinutes: 0 });
    const fake = new FakeBank();
    const sync = new SyncService(db, fx, config, [fake]);

    db.run(
      `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
       VALUES ('eb:bt', 'enable_banking', 'BT', 'RO', 'active', 'personal', ?, ?)`,
      [now, now]
    );
    fake.accounts = [
      {
        externalId: "bt-ron",
        bankName: "BT",
        defaultAlias: "BT RON",
        accountType: "checking",
        ibanLast4: "1111",
        currency: "RON",
        balance: 5000,
        availableBalance: 5000,
      },
    ];

    // 1. User counts 500 RON cash in pocket on 2026-12-01 -> sets cash_opening = 500 (ZERO phantom income!)
    const openRes = reconcileCashBalance(db, fx, "RON", {
      countedBalance: 500,
      currency: "RON",
      date: "2026-12-01",
    });
    assert.equal(openRes.mode, "opening_balance");
    assert.equal(openRes.adjusted, true);

    // Zero-diff recount is a clean no-op (no 0.00 row inserted!)
    const noopRes = reconcileCashBalance(db, fx, "RON", {
      countedBalance: 500,
      currency: "RON",
      date: "2026-12-01",
    });
    assert.equal(noopRes.adjusted, false);
    assert.equal(noopRes.mode, "noop");

    // 2. Bank sync brings:
    // - 2026-12-01 ATM withdrawal -500 RON (SAME day as opening count -> MUST NOT double-count!)
    // - 2026-12-02 ATM withdrawal -1000 RON (day AFTER opening -> MUST auto-pair as internal transfer!)
    // - 2026-12-02 Comision retragere ATM -5 RON (FEE -> MUST NOT be hijacked into Cash Wallet!)
    // - 2026-12-03 Foreign ATM -515 RON (will link manually to +100 EUR Cash Wallet)
    // - 2026-12-04 Bank cash deposit +300 RON (MUST auto-pair Cash -> Bank!)
    fake.txs = [
      {
        externalId: "ATM_SAME_DAY",
        bookingDate: "2026-12-01",
        valueDate: "2026-12-01",
        amount: -500,
        currency: "RON",
        merchantName: "ATM BT ARAD",
        description: "Retragere numerar ATM",
        status: "booked",
      },
      {
        externalId: "ATM_NEXT_DAY",
        bookingDate: "2026-12-02",
        valueDate: "2026-12-02",
        amount: -1000,
        currency: "RON",
        merchantName: "ATM BT ARAD",
        description: "Retragere numerar ATM",
        status: "booked",
      },
      {
        externalId: "ATM_FEE",
        bookingDate: "2026-12-02",
        valueDate: "2026-12-02",
        amount: -5,
        currency: "RON",
        merchantName: "Banca Transilvania",
        description: "Comision retragere ATM",
        status: "booked",
      },
      {
        externalId: "FOREIGN_ATM",
        bookingDate: "2026-12-03",
        valueDate: "2026-12-03",
        amount: -515,
        currency: "RON",
        merchantName: "Euronet Vienna",
        description: "POS EUR withdrawal",
        status: "booked",
      },
      {
        externalId: "CASH_DEP",
        bookingDate: "2026-12-04",
        valueDate: "2026-12-04",
        amount: 300,
        currency: "RON",
        merchantName: "ATM BT",
        description: "Depunere numerar",
        status: "booked",
      },
    ];
    await sync.syncAll({ force: true }); // Also proves syncAll skips cash:wallet without throwing!

    // Balance after: 500 (opening) + 1000 (Dec 2 ATM) - 300 (Dec 4 deposit) = 1200 RON!
    // Same-day ATM (Dec 1) was NOT double-counted; ATM fee (-5) was NOT credited!
    const bal1 = getCashBalance(db, fx, "RON");
    assert.equal(bal1.wallets.length, 1);
    assert.equal(bal1.wallets[0].balance, 1200);

    // Verify ATM fee remained a real expense (is_internal_transfer = 0)
    const feeRow = db.get<{ is_internal_transfer: number }>(
      `SELECT is_internal_transfer FROM transactions WHERE external_id = 'ATM_FEE'`
    )!;
    assert.equal(feeRow.is_internal_transfer, 0);

    // 3. Link foreign ATM (-515 RON) -> +100 EUR Cash Wallet
    const foreignTxId = db.get<{ id: string }>(
      `SELECT id FROM transactions WHERE external_id = 'FOREIGN_ATM'`
    )!.id;
    const foreignRes = linkCashTransfer(db, fx, "RON", {
      transactionId: foreignTxId,
      cashAmount: 100,
      cashCurrency: "EUR",
    });
    assert.equal(foreignRes.cashCurrency, "EUR");
    assert.equal(foreignRes.cashBalanceAfter, 100);

    // 4. Cash payment, cash received (income & non-income), shortfall & overage count, undo
    const pay = addCashPayment(db, fx, "RON", {
      amount: 250,
      category: "Personal Care",
      note: "Haircut",
      date: "2026-12-03",
      currency: "RON",
    });
    assert.equal(pay.cashBalanceAfter, 950); // 1200 - 250

    const clientCash = addCashReceived(db, fx, "RON", {
      amount: 600,
      source: "Client cash payment",
      isIncome: true,
      date: "2026-12-03",
      currency: "RON",
    });
    assert.equal(clientCash.cashBalanceAfter, 1550);

    const giftCash = addCashReceived(db, fx, "RON", {
      amount: 1000,
      source: "Birthday gift",
      isIncome: false,
      date: "2026-12-03",
      currency: "RON",
    });
    assert.equal(giftCash.cashBalanceAfter, 2550);

    // Physical count shortfall: user counts 2480 instead of 2550 -> -70 RON uncategorized cash spending!
    const shortfall = reconcileCashBalance(db, fx, "RON", {
      countedBalance: 2480,
      currency: "RON",
      date: "2026-12-04",
    });
    assert.equal(shortfall.mode, "shortfall_spending");
    assert.equal(shortfall.diff, -70);

    // Physical count overage: user finds extra +200 -> 2680 (Cash Balance Adjustment, excluded from income & refunds!)
    const overage = reconcileCashBalance(db, fx, "RON", {
      countedBalance: 2680,
      currency: "RON",
      date: "2026-12-04",
    });
    assert.equal(overage.mode, "overage_adjustment");
    assert.equal(overage.diff, 200);

    // Mistyped entry + delete_cash_entry undo + negative warning check
    const mistyped = addCashPayment(db, fx, "RON", {
      amount: 5000,
      category: "Shopping",
      note: "Typo extra zero",
      date: "2026-12-04",
      currency: "RON",
    });
    assert.ok(mistyped.warning?.includes("negative"));
    const undone = deleteCashEntry(db, mistyped.transactionId);
    assert.equal(undone.newBalance, 2680);

    // Verify income in cashflow & overview: ONLY +600 client cash counts as income (NOT 500 opening, NOT 1000 gift, NOT 200 overage!)
    const cf = getCashflowReport(db, "RON", { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    assert.equal(cf.totals.incomeBase, 600);
    // Refunds do NOT misclassify Cash Balance Adjustment or Gift!
    const ref = computeRefundAttribution(db, { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    assert.equal(ref.refundTransactionIds.size, 0);

    // Verify overview includes Cash Wallet in netWorthBase & byRole['cash']
    const ov = getOverview(db, fx, "RON");
    // 5000 BT + 2680 Cash RON + 100*5 Cash EUR = 8180 RON
    assert.equal(ov.netWorthBase, 8180);
    assert.ok(ov.byRole.some((r) => r.role === "cash"));

    // Verify getMoneyFlowReport excludes cash_opening from manualInternalLegs and classifies cash corridors!
    const mf = getMoneyFlowReport(db, fx, "RON", { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    assert.equal(mf.deduplication.manualInternalLegs, 0);
    assert.ok(mf.corridors.some((c) => c.kind === "cash_withdrawal"));
    assert.ok(mf.corridors.some((c) => c.kind === "cash_deposit"));

    // Deleting the bank connection MUST keep surviving Cash Wallet ATM leg as is_internal_transfer = 1 (0 phantom income!)
    sync.deleteConnection("eb:bt");
    const cfAfterDel = getCashflowReport(db, "RON", { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    assert.equal(cfAfterDel.totals.incomeBase, 600); // Still 600, NOT 1600!

    db.close();
  });

  it("merges business entity Cash Wallet cleanly into Personal Cash Wallet during deleteEntity without duplicate accounts", () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);
    const biz = createEntity(db, { name: "Acme SRL", kind: "business", country: "RO" });

    reconcileCashBalance(db, fx, "RON", { countedBalance: 200, currency: "RON", entityId: "personal" });
    reconcileCashBalance(db, fx, "RON", { countedBalance: 350, currency: "RON", entityId: biz.id });
    addCashPayment(db, fx, "RON", { amount: 50, category: "Office & Equipment", entityId: biz.id });

    // Before delete: personal has 200 RON, biz has 300 RON
    deleteEntity(db, biz.id);

    const bal = getCashBalance(db, fx, "RON");
    assert.equal(bal.wallets.length, 1);
    assert.equal(bal.wallets[0].accountId, "cash:personal:RON");
    assert.equal(bal.wallets[0].balance, 500); // 200 + 300 merged!
    db.close();
  });
});
