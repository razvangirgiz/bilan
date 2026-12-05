import crypto from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import type { AccountRow, BankDatabase, TransactionRow } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import {
  redactSensitivePatterns,
  sanitizeBankText,
  UNTRUSTED_BANK_DATA_WARNING,
} from "../security/sanitize.js";
import { assertValidCurrencyCode } from "../setup/env-writer.js";
import { formatLocalDate, isValidIsoDate } from "../utils/dates.js";
import { buildEntityScope, DEFAULT_ENTITY_ID, resolveEntity } from "./entities.js";
import { isAtmWithdrawal, isCashDeposit, normalizeMerchant } from "./merchants.js";
import { purgeOrphanDetectedSubscriptions } from "./subscriptions.js";

export const CASH_CONNECTION_ID = "cash:wallet";

export function cashAccountIdFor(entityId: string, currency: string): string {
  return `cash:${entityId}:${currency.toUpperCase()}`;
}

/**
 * Lazily creates the local `cash:wallet` connection, the entity/currency cash account
 * (`account_type = 'cash'`, `include_in_net_worth = 1`, `include_in_available_cash = 1`),
 * and marks `entity_settings.cash_wallet_enabled = 1`.
 */
export function ensureCashWalletAccount(
  db: BankDatabase,
  entityId: string,
  currency: string
): AccountRow {
  const ccy = assertValidCurrencyCode(currency);
  const accId = cashAccountIdFor(entityId, ccy);
  const existing = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [accId]);
  const now = db.nowIso();

  if (existing) {
    if (existing.entity_id !== entityId || existing.connection_id !== CASH_CONNECTION_ID) {
      throw new Error(
        `Cash wallet '${accId}' ownership mismatch (owned by '${existing.entity_id}', expected '${entityId}').`
      );
    }
    db.run(
      `INSERT INTO entity_settings (entity_id, cash_wallet_enabled, updated_at)
       VALUES (?, 1, ?)
       ON CONFLICT(entity_id) DO UPDATE SET cash_wallet_enabled = 1, updated_at = excluded.updated_at`,
      [entityId, now]
    );
    return existing;
  }

  const ent = db.get<{ name: string }>(`SELECT name FROM entities WHERE id = ?`, [entityId]);
  const alias = ent && entityId !== DEFAULT_ENTITY_ID
    ? `Cash ${ccy} (${ent.name})`
    : `Cash ${ccy}`;

  db.transaction(() => {
    db.run(
      `INSERT OR IGNORE INTO connections (
        id, provider, bank_name, country, status, default_entity_id, created_at, updated_at
      ) VALUES (?, 'cash', 'Cash Wallet', 'LOCAL', 'active', 'personal', ?, ?)`,
      [CASH_CONNECTION_ID, now, now]
    );

    db.run(
      `INSERT INTO accounts (
        id, connection_id, entity_id, external_id, bank_name, alias, account_type,
        currency, balance, available_balance, balance_updated_at,
        include_in_net_worth, include_in_available_cash, hidden, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'Cash Wallet', ?, 'cash', ?, 0, 0, ?, 1, 1, 0, ?, ?)`,
      [accId, CASH_CONNECTION_ID, entityId, `${entityId}:${ccy}`, alias, ccy, now, now, now]
    );

    db.run(
      `INSERT INTO entity_settings (entity_id, cash_wallet_enabled, updated_at)
       VALUES (?, 1, ?)
       ON CONFLICT(entity_id) DO UPDATE SET cash_wallet_enabled = 1, updated_at = excluded.updated_at`,
      [entityId, now]
    );
  });

  return db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [accId])!;
}

function getLatestOpeningDate(db: BankDatabase, accountId: string): string | null {
  return (
    db.get<{ max_date: string | null }>(
      `SELECT MAX(booking_date) AS max_date FROM transactions WHERE account_id = ? AND source = 'cash_opening'`,
      [accountId]
    )?.max_date ?? null
  );
}

function adjustCashAccountBalance(db: BankDatabase, accountId: string, delta: number, now: string): number {
  const acc = db.get<{ balance: number }>(`SELECT balance FROM accounts WHERE id = ?`, [accountId])!;
  const next = Number((acc.balance + delta).toFixed(2));
  db.run(
    `UPDATE accounts SET balance = ?, available_balance = ?, balance_updated_at = ?, updated_at = ? WHERE id = ?`,
    [next, next, now, now, accountId]
  );
  return next;
}

export function addCashPayment(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  input: {
    amount: number;
    category: string;
    note?: string | null;
    date?: string;
    currency?: string;
    entityId?: string;
  }
) {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error("Cash payment amount must be a positive number.");
  }
  const category = input.category?.trim();
  if (!category) {
    throw new Error("Category is required for a cash payment.");
  }
  const date = input.date?.trim() || formatLocalDate();
  if (!isValidIsoDate(date)) {
    throw new Error(`Invalid date '${date}'. Expected YYYY-MM-DD.`);
  }

  const entityId = input.entityId ?? DEFAULT_ENTITY_ID;
  const currency = assertValidCurrencyCode(input.currency ?? baseCurrency);
  const now = db.nowIso();
  const signedAmount = -Number(Math.abs(input.amount).toFixed(2));
  const cleanNote = input.note?.trim() ? sanitizeBankText(input.note, 300) : null;
  const merchantDisplay = cleanNote ? sanitizeBankText(cleanNote, 80) ?? "Cash payment" : `Cash: ${category}`;
  const norm = normalizeMerchant(merchantDisplay, cleanNote);
  const fxConv = fx.tryConvert(signedAmount, currency, baseCurrency, date);

  let txId = "";
  let newBalance = 0;
  let accountId = "";
  let beforeOpeningAnchor = false;

  db.transaction(() => {
    const acc = ensureCashWalletAccount(db, entityId, currency);
    accountId = acc.id;
    txId = `${acc.id}::cash_${crypto.randomBytes(6).toString("hex")}`;

    db.run(
      `INSERT INTO transactions (
        id, account_id, booking_date, value_date, amount, currency,
        amount_base, base_currency, fx_rate, merchant_name, cleaned_merchant, merchant_key,
        description, status, category, notes, is_internal_transfer,
        categorized_by, source, user_locked, is_person_transfer, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'booked', ?, ?, 0, 'manual', 'cash', 1, 0, ?, ?)`,
      [
        txId,
        acc.id,
        date,
        date,
        signedAmount,
        currency,
        fxConv.amount,
        baseCurrency,
        fxConv.rate,
        merchantDisplay,
        norm.cleanedMerchant,
        norm.merchantKey,
        cleanNote ?? `Cash payment (${category})`,
        category,
        cleanNote,
        now,
        now,
      ]
    );
    const latestOpening = getLatestOpeningDate(db, acc.id);
    if (latestOpening && date < latestOpening) {
      beforeOpeningAnchor = true;
      newBalance = Number(acc.balance.toFixed(2));
    } else {
      newBalance = adjustCashAccountBalance(db, acc.id, signedAmount, now);
    }
  });

  return {
    transactionId: txId,
    accountId,
    entityId,
    date,
    amount: signedAmount,
    currency,
    amountBase: fxConv.amount,
    baseCurrency,
    category,
    note: cleanNote,
    cashBalanceAfter: newBalance,
    ...(beforeOpeningAnchor
      ? {
          noteBalance:
            "Logged prior to your cash opening balance date; current physical cash balance was left unchanged.",
        }
      : {}),
    ...(newBalance < 0
      ? {
          warning: `Cash wallet ${currency} balance is now negative (${newBalance.toFixed(2)} ${currency}). Record an opening balance, ATM withdrawal, or cash received to bring it up to date.`,
        }
      : {}),
  };
}

export function addCashReceived(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  input: {
    amount: number;
    source: string;
    note?: string | null;
    isIncome?: boolean;
    date?: string;
    currency?: string;
    entityId?: string;
  }
) {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error("Cash received amount must be a positive number.");
  }
  const sourceLabel = sanitizeBankText(input.source, 120);
  if (!sourceLabel) {
    throw new Error("Source is required when recording cash received (e.g. 'Client payment', 'Sale', 'Gift').");
  }
  const date = input.date?.trim() || formatLocalDate();
  if (!isValidIsoDate(date)) {
    throw new Error(`Invalid date '${date}'. Expected YYYY-MM-DD.`);
  }

  const entityId = input.entityId ?? DEFAULT_ENTITY_ID;
  const currency = assertValidCurrencyCode(input.currency ?? baseCurrency);
  const countsAsIncome = input.isIncome !== false;
  const category = countsAsIncome ? "Income" : "Cash Received (Non-Income)";
  const now = db.nowIso();
  const signedAmount = Number(Math.abs(input.amount).toFixed(2));
  const cleanNote = input.note?.trim() ? sanitizeBankText(input.note, 300) : null;
  const norm = normalizeMerchant(sourceLabel, cleanNote);
  const fxConv = fx.tryConvert(signedAmount, currency, baseCurrency, date);

  let txId = "";
  let newBalance = 0;
  let accountId = "";
  let beforeOpeningAnchor = false;

  db.transaction(() => {
    const acc = ensureCashWalletAccount(db, entityId, currency);
    accountId = acc.id;
    txId = `${acc.id}::cash_${crypto.randomBytes(6).toString("hex")}`;

    db.run(
      `INSERT INTO transactions (
        id, account_id, booking_date, value_date, amount, currency,
        amount_base, base_currency, fx_rate, merchant_name, cleaned_merchant, merchant_key,
        description, status, category, notes, is_internal_transfer,
        categorized_by, source, user_locked, is_person_transfer, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'booked', ?, ?, 0, 'manual', 'cash', 1, 0, ?, ?)`,
      [
        txId,
        acc.id,
        date,
        date,
        signedAmount,
        currency,
        fxConv.amount,
        baseCurrency,
        fxConv.rate,
        sourceLabel,
        norm.cleanedMerchant,
        norm.merchantKey,
        cleanNote ?? `Cash received from ${sourceLabel}`,
        category,
        cleanNote,
        now,
        now,
      ]
    );
    const latestOpening = getLatestOpeningDate(db, acc.id);
    if (latestOpening && date < latestOpening) {
      beforeOpeningAnchor = true;
      newBalance = Number(acc.balance.toFixed(2));
    } else {
      newBalance = adjustCashAccountBalance(db, acc.id, signedAmount, now);
    }
  });

  return {
    transactionId: txId,
    accountId,
    entityId,
    date,
    amount: signedAmount,
    currency,
    amountBase: fxConv.amount,
    baseCurrency,
    source: sourceLabel,
    countsAsIncome,
    category,
    note: cleanNote,
    cashBalanceAfter: newBalance,
    ...(beforeOpeningAnchor
      ? {
          noteBalance:
            "Logged prior to your cash opening balance date; current physical cash balance was left unchanged.",
        }
      : {}),
  };
}

/**
 * Corrects Cash Wallet balance by counting physical cash in hand:
 * - Zero-diff (`|diff| <= 0.005`) -> no-op (no 0.00 tx created).
 * - Opening balance (fresh wallet or `isOpeningBalance: true`) -> `source = 'cash_opening'`, `is_internal_transfer = 1` (zero phantom income).
 * - Mid-stream shortfall (`diff < 0`) -> uncategorized cash spending (`category = NULL`).
 * - Mid-stream overage (`diff > 0`) -> `category = 'Cash Balance Adjustment'` (`is_non_cashflow_inflow = 1`, excluded from income & refund netting).
 */
export function reconcileCashBalance(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  input: {
    countedBalance: number;
    currency?: string;
    entityId?: string;
    isOpeningBalance?: boolean;
    date?: string;
    note?: string | null;
  }
) {
  if (!Number.isFinite(input.countedBalance) || input.countedBalance < 0) {
    throw new Error("countedBalance must be a non-negative number.");
  }
  const date = input.date?.trim() || formatLocalDate();
  if (!isValidIsoDate(date)) {
    throw new Error(`Invalid date '${date}'. Expected YYYY-MM-DD.`);
  }
  const entityId = input.entityId ?? DEFAULT_ENTITY_ID;
  const currency = assertValidCurrencyCode(input.currency ?? baseCurrency);
  const now = db.nowIso();

  let result: {
    accountId: string;
    adjusted: boolean;
    mode: "noop" | "opening_balance" | "shortfall_spending" | "overage_adjustment";
    previousBalance: number;
    countedBalance: number;
    diff: number;
    currency: string;
    transactionId: string | null;
    note?: string;
  } | null = null;

  db.transaction(() => {
    const acc = ensureCashWalletAccount(db, entityId, currency);
    const prevBal = Number(acc.balance.toFixed(2));
    const targetBal = Number(input.countedBalance.toFixed(2));
    const diff = Number((targetBal - prevBal).toFixed(2));

    const priorEntryCount =
      db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM transactions WHERE account_id = ?`, [
        acc.id,
      ])?.cnt ?? 0;

    if (Math.abs(diff) <= 0.005 && (priorEntryCount > 0 || !input.isOpeningBalance)) {
      result = {
        accountId: acc.id,
        adjusted: false,
        mode: "noop",
        previousBalance: prevBal,
        countedBalance: targetBal,
        diff: 0,
        currency,
        transactionId: null,
      };
      return;
    }

    const isOpening = Boolean(input.isOpeningBalance) || (priorEntryCount === 0 && prevBal === 0 && diff > 0);
    const txId = `${acc.id}::${isOpening ? "open" : "adj"}_${crypto.randomBytes(6).toString("hex")}`;
    const cleanNote = input.note?.trim() ? sanitizeBankText(input.note, 300) : null;

    if (isOpening) {
      // Compute balance as-of `date` so backdated opening balances account for entries dated AFTER `date` cleanly
      const postDateSum =
        db.get<{ s: number }>(
          `SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE account_id = ? AND booking_date > ?`,
          [acc.id, date]
        )?.s ?? 0;
      const asOfBal = Number((prevBal - postDateSum).toFixed(2));
      const openingDelta = Number((targetBal - asOfBal).toFixed(2));
      if (openingDelta < 0) {
        throw new Error(
          `Opening balance (${targetBal.toFixed(2)} ${currency}) cannot be lower than existing as-of balance (${asOfBal.toFixed(2)} ${currency}). Use a regular balance reconciliation instead.`
        );
      }
      const openFx = fx.tryConvert(openingDelta, currency, baseCurrency, date);
      db.run(
        `INSERT INTO transactions (
          id, account_id, booking_date, value_date, amount, currency,
          amount_base, base_currency, fx_rate, merchant_name, cleaned_merchant, merchant_key,
          description, status, category, notes, is_internal_transfer,
          categorized_by, source, user_locked, is_person_transfer, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Cash Opening Balance', 'Cash Opening Balance', 'cash opening balance', ?, 'booked', 'Cash Opening Balance', ?, 1, 'manual', 'cash_opening', 1, 0, ?, ?)`,
        [
          txId,
          acc.id,
          date,
          date,
          openingDelta,
          currency,
          openFx.amount,
          baseCurrency,
          openFx.rate,
          cleanNote ?? "Initial cash in hand",
          cleanNote ?? "Initial cash in hand",
          now,
          now,
        ]
      );
      const nextBal = adjustCashAccountBalance(db, acc.id, openingDelta, now);
      result = {
        accountId: acc.id,
        adjusted: true,
        mode: "opening_balance",
        previousBalance: prevBal,
        countedBalance: nextBal,
        diff: openingDelta,
        currency,
        transactionId: txId,
      };
      return;
    }

    const fxConv = fx.tryConvert(diff, currency, baseCurrency, date);

    if (diff < 0) {
      // Spec: "The difference is recorded as cash spending with no category."
      db.run(
        `INSERT INTO transactions (
          id, account_id, booking_date, value_date, amount, currency,
          amount_base, base_currency, fx_rate, merchant_name, cleaned_merchant, merchant_key,
          description, status, category, notes, is_internal_transfer,
          categorized_by, source, user_locked, is_person_transfer, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Cash count adjustment', 'Cash Count Adjustment', 'cash count adjustment', ?, 'booked', NULL, ?, 0, 'manual', 'cash', 1, 0, ?, ?)`,
        [
          txId,
          acc.id,
          date,
          date,
          diff,
          currency,
          fxConv.amount,
          baseCurrency,
          fxConv.rate,
          cleanNote ?? "Untracked cash spending (from cash count)",
          cleanNote ?? "Balance correction from cash count",
          now,
          now,
        ]
      );
      adjustCashAccountBalance(db, acc.id, diff, now);
      result = {
        accountId: acc.id,
        adjusted: true,
        mode: "shortfall_spending",
        previousBalance: prevBal,
        countedBalance: targetBal,
        diff,
        currency,
        transactionId: txId,
      };
      return;
    }

    // Overage (diff > 0): excluded from income & refund netting
    db.run(
      `INSERT INTO transactions (
        id, account_id, booking_date, value_date, amount, currency,
        amount_base, base_currency, fx_rate, merchant_name, cleaned_merchant, merchant_key,
        description, status, category, notes, is_internal_transfer,
        categorized_by, source, user_locked, is_person_transfer, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Cash count adjustment', 'Cash Count Adjustment', 'cash count adjustment', ?, 'booked', 'Cash Balance Adjustment', ?, 0, 'manual', 'cash', 1, 0, ?, ?)`,
      [
        txId,
        acc.id,
        date,
        date,
        diff,
        currency,
        fxConv.amount,
        baseCurrency,
        fxConv.rate,
        cleanNote ?? "Unrecorded cash surplus (from cash count)",
        cleanNote ?? "Balance correction from cash count",
        now,
        now,
      ]
    );
    adjustCashAccountBalance(db, acc.id, diff, now);
    result = {
      accountId: acc.id,
      adjusted: true,
      mode: "overage_adjustment",
      previousBalance: prevBal,
      countedBalance: targetBal,
      diff,
      currency,
      transactionId: txId,
      note: "Recorded as 'Cash Balance Adjustment' (excluded from income). If this cash was actual income, delete this entry and call add_cash_received instead.",
    };
  });

  return result!;
}

/**
 * Deletes a mistyped cash entry (`source IN ('cash', 'cash_opening')`) and atomically
 * reverses its balance impact on the Cash Wallet.
 */
export function deleteCashEntry(
  db: BankDatabase,
  transactionId: string
): { deleted: boolean; accountId: string; amountReversed: number; newBalance: number } {
  const tx = db.get<TransactionRow>(`SELECT * FROM transactions WHERE id = ?`, [transactionId]);
  if (!tx) {
    throw new Error(`Cash entry not found: ${transactionId}`);
  }
  if (tx.source !== "cash" && tx.source !== "cash_opening") {
    throw new Error(
      `Transaction '${transactionId}' is not a Cash Wallet entry (source='${tx.source}'). Only cash entries can be deleted with delete_cash_entry.`
    );
  }
  const now = db.nowIso();
  let newBalance = 0;

  db.transaction(() => {
    if (tx.transfer_pair_id) {
      // Lock the unpaired bank leg (user_locked = 1) so syncBankCashMovements will NEVER resurrect the deleted cash leg!
      db.run(
        `UPDATE transactions
         SET is_internal_transfer = 0, transfer_pair_id = NULL,
             category = CASE WHEN category = 'Internal Transfer' THEN NULL ELSE category END,
             categorized_by = CASE WHEN categorized_by = 'auto_transfer' THEN NULL ELSE categorized_by END,
             user_locked = 1,
             updated_at = ?
         WHERE id = ?`,
        [now, tx.transfer_pair_id]
      );
    }
    const latestOpening = tx.source === "cash" ? getLatestOpeningDate(db, tx.account_id) : null;
    db.run(`DELETE FROM transactions WHERE id = ?`, [tx.id]);
    purgeOrphanDetectedSubscriptions(db);
    if (latestOpening && tx.booking_date < latestOpening) {
      newBalance = Number(
        (db.get<{ balance: number }>(`SELECT balance FROM accounts WHERE id = ?`, [tx.account_id])?.balance ?? 0).toFixed(2)
      );
    } else {
      newBalance = adjustCashAccountBalance(db, tx.account_id, -tx.amount, now);
    }
  });

  return {
    deleted: true,
    accountId: tx.account_id,
    amountReversed: tx.amount,
    newBalance,
  };
}

/**
 * Manually pairs a bank transaction (ATM withdrawal or bank cash deposit, including
 * foreign-currency ATMs) with the Cash Wallet as a zero-sum internal transfer.
 */
export function linkCashTransfer(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  input: {
    transactionId: string;
    cashAmount?: number;
    cashCurrency?: string;
  }
) {
  const bankTx = db.get<TransactionRow & { entity_id: string; account_type: string }>(
    `SELECT t.*, a.entity_id, a.account_type
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     WHERE t.id = ?`,
    [input.transactionId]
  );
  if (!bankTx) {
    throw new Error(`Bank transaction not found: ${input.transactionId}`);
  }
  if (bankTx.account_type === "cash") {
    throw new Error("Target transaction is already on a Cash Wallet.");
  }
  if (bankTx.status === "pending") {
    throw new Error("Cannot pair a pending bank transaction with Cash Wallet until it settles as booked.");
  }
  if (Math.abs(bankTx.amount) < 0.01) {
    throw new Error("Cannot pair a zero-amount bank transaction with Cash Wallet.");
  }
  if (bankTx.transfer_pair_id) {
    throw new Error(`Transaction '${bankTx.id}' is already paired as an internal transfer.`);
  }

  const cashCurrency = assertValidCurrencyCode(input.cashCurrency ?? bankTx.currency);
  const cashMag =
    input.cashAmount !== undefined
      ? Math.abs(input.cashAmount)
      : cashCurrency === bankTx.currency.toUpperCase()
        ? Math.abs(bankTx.amount)
        : (() => {
            const conv = fx.tryConvert(Math.abs(bankTx.amount), bankTx.currency, cashCurrency, bankTx.booking_date);
            if (conv.amount === null) {
              throw new Error(`Missing FX rate ${bankTx.currency}->${cashCurrency}; pass explicit cashAmount.`);
            }
            return conv.amount;
          })();
  if (!Number.isFinite(cashMag) || cashMag <= 0) {
    throw new Error("cashAmount must be a positive finite number.");
  }

  // Bank debit (-500 ATM withdrawal) -> Cash credit (+500); Bank credit (+500 deposit) -> Cash debit (-500)
  const cashSigned = bankTx.amount < 0 ? Number(cashMag.toFixed(2)) : -Number(cashMag.toFixed(2));
  const fxConv = fx.tryConvert(cashSigned, cashCurrency, baseCurrency, bankTx.booking_date);
  const now = db.nowIso();

  let cashTxId = "";
  let cashAccountId = "";
  let cashBalanceAfter = 0;

  db.transaction(() => {
    const cashAcc = ensureCashWalletAccount(db, bankTx.entity_id, cashCurrency);
    cashAccountId = cashAcc.id;
    cashTxId = `${cashAcc.id}::xfer_${crypto.randomBytes(6).toString("hex")}`;
    const label = bankTx.amount < 0 ? "ATM Cash Withdrawal" : "Bank Cash Deposit";

    // Clear any stale splits on the bank leg when turning it into an internal cash transfer
    db.run(`DELETE FROM transaction_splits WHERE transaction_id = ?`, [bankTx.id]);

    db.run(
      `INSERT INTO transactions (
        id, account_id, booking_date, value_date, amount, currency,
        amount_base, base_currency, fx_rate, merchant_name, cleaned_merchant, merchant_key,
        description, status, category, notes, is_internal_transfer, transfer_pair_id,
        categorized_by, source, user_locked, is_person_transfer, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'booked', 'Internal Transfer', ?, 1, ?, 'auto_transfer', 'cash', 1, 0, ?, ?)`,
      [
        cashTxId,
        cashAcc.id,
        bankTx.booking_date,
        bankTx.value_date ?? bankTx.booking_date,
        cashSigned,
        cashCurrency,
        fxConv.amount,
        baseCurrency,
        fxConv.rate,
        label,
        label,
        label.toLowerCase(),
        `${label} (${bankTx.merchant_name ?? bankTx.description ?? bankTx.account_id})`,
        `Paired with bank tx ${bankTx.id}`,
        bankTx.id,
        now,
        now,
      ]
    );

    db.run(
      `UPDATE transactions
       SET is_internal_transfer = 1,
           is_person_transfer = 0,
           transfer_pair_id = ?,
           category = 'Internal Transfer',
           categorized_by = 'auto_transfer',
           updated_at = ?
       WHERE id = ?`,
      [cashTxId, now, bankTx.id]
    );

    cashBalanceAfter = adjustCashAccountBalance(db, cashAcc.id, cashSigned, now);
  });

  return {
    bankTransactionId: bankTx.id,
    cashTransactionId: cashTxId,
    cashAccountId,
    cashAmount: cashSigned,
    cashCurrency,
    cashBalanceAfter,
  };
}

/**
 * Post-sync hook: automatically pairs fee-free bank ATM withdrawals & cash deposits
 * into enabled entity Cash Wallets as internal transfers (zero double-counting).
 * Respects `cash_opening` date cutoff (`booking_date > openingDate`) so same-day
 * pre-count ATM withdrawals are never double-counted!
 */
export function syncBankCashMovements(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string
): { paired: number } {
  const enabledEntities = db.all<{ entity_id: string }>(
    `SELECT entity_id FROM entity_settings WHERE cash_wallet_enabled = 1`
  );
  if (enabledEntities.length === 0) return { paired: 0 };

  let paired = 0;

  for (const { entity_id } of enabledEntities) {
    const wallets = db.all<AccountRow>(
      `SELECT * FROM accounts
       WHERE entity_id = ?
         AND connection_id = ?
         AND account_type = 'cash'
         AND hidden = 0`,
      [entity_id, CASH_CONNECTION_ID]
    );
    for (const wallet of wallets) {
      const openingDate = getLatestOpeningDate(db, wallet.id);
      const createdMs = Date.parse(wallet.created_at);
      const createdDate = Number.isFinite(createdMs)
        ? formatLocalDate(new Date(createdMs))
        : wallet.created_at.slice(0, 10);

      // Strict > openingDate when opening balance exists; >= local createdDate otherwise!
      const datePredicate = openingDate ? `t.booking_date > ?` : `t.booking_date >= ?`;
      const cutoffParam = openingDate ?? createdDate;

      const bankTxs = db.all<TransactionRow>(
        `SELECT t.*
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         JOIN connections c ON c.id = a.connection_id
         WHERE a.entity_id = ?
           AND a.connection_id != ?
           AND a.account_type != 'cash'
           AND a.hidden = 0
           AND c.provider != 'mock'
           AND UPPER(t.currency) = UPPER(?)
           AND t.status != 'pending'
           AND t.is_internal_transfer = 0
           AND t.transfer_pair_id IS NULL
           AND t.user_locked = 0
           AND (
             t.categorized_by IS NULL
             OR (t.categorized_by NOT IN ('manual', 'ai') AND t.categorized_by NOT LIKE 'rule:%')
           )
           AND ${datePredicate}
         ORDER BY t.booking_date ASC`,
        [entity_id, CASH_CONNECTION_ID, wallet.currency, cutoffParam]
      );

      for (const btx of bankTxs) {
        const isAtm = isAtmWithdrawal(btx.amount, btx.merchant_name, btx.description);
        const isDep = isCashDeposit(btx.amount, btx.merchant_name, btx.description);
        if (!isAtm && !isDep) continue;
        // Skip foreign-currency ATM withdrawals (e.g. EUR mentioned on a RON bank debit) so user can link_cash_transfer into EUR wallet
        const descText = `${btx.merchant_name ?? ""} ${btx.description ?? ""}`;
        const mentionedCcy = descText.match(/\b(EUR|USD|GBP|CHF|HUF|PLN|RON)\b/i)?.[1]?.toUpperCase();
        if (mentionedCcy && mentionedCcy !== wallet.currency.toUpperCase()) continue;

        linkCashTransfer(db, fx, baseCurrency, {
          transactionId: btx.id,
          cashAmount: Math.abs(btx.amount),
          cashCurrency: wallet.currency,
        });
        paired++;
      }
    }
  }

  return { paired };
}

export function getCashBalance(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  options: { entity?: string; currency?: string; limit?: number } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const conds: string[] = [`a.account_type = 'cash'`, `a.hidden = 0`];
  const params: SQLInputValue[] = [];
  if (scope.sql) {
    conds.push(scope.sql);
    params.push(...scope.params);
  }
  if (options.currency) {
    conds.push(`UPPER(a.currency) = UPPER(?)`);
    params.push(options.currency.trim());
  }

  const wallets = db.all<AccountRow & { entity_name: string }>(
    `SELECT a.*, e.name AS entity_name
     FROM accounts a
     JOIN entities e ON e.id = a.entity_id
     WHERE ${conds.join(" AND ")}
     ORDER BY e.is_default DESC, a.currency ASC`,
    params
  );

  let totalBase = 0;
  const fxWarnings: string[] = [];
  const walletSummaries = wallets.map((w) => {
    const conv = fx.tryConvert(w.balance, w.currency, baseCurrency);
    if (conv.amount !== null) totalBase += conv.amount;
    if (conv.warning) fxWarnings.push(conv.warning);
    return {
      accountId: w.id,
      entityId: w.entity_id,
      entityName: w.entity_name,
      alias: w.alias,
      currency: w.currency,
      balance: Number(w.balance.toFixed(2)),
      balanceBase: conv.amount,
      updatedAt: w.balance_updated_at,
    };
  });

  const walletIds = wallets.map((w) => w.id);
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  let recentEntries: Array<{
    id: string;
    accountId: string;
    date: string;
    amount: number;
    currency: string;
    amountBase: number | null;
    category: string | null;
    merchant: string | null;
    note: string | null;
    source: string;
    isInternalTransfer: boolean;
  }> = [];

  if (walletIds.length > 0) {
    const placeholders = walletIds.map(() => "?").join(",");
    const rows = db.all<TransactionRow>(
      `SELECT * FROM transactions
       WHERE account_id IN (${placeholders})
       ORDER BY booking_date DESC, created_at DESC
       LIMIT ?`,
      [...walletIds, limit]
    );
    recentEntries = rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      date: r.booking_date,
      amount: Number(r.amount.toFixed(2)),
      currency: r.currency,
      amountBase: r.amount_base !== null ? Number(r.amount_base.toFixed(2)) : null,
      category: r.category,
      merchant: redactSensitivePatterns(r.merchant_name),
      note: redactSensitivePatterns(r.notes),
      source: r.source,
      isInternalTransfer: Boolean(r.is_internal_transfer),
    }));
  }

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    entityScope: scope.label,
    baseCurrency,
    totalCashBase: Number(totalBase.toFixed(2)),
    ...(fxWarnings.length > 0 ? { fxWarnings } : {}),
    wallets: walletSummaries,
    recentEntries,
  };
}
