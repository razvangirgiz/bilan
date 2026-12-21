import type { AccountRow, BankDatabase } from "../db/database.js";
import { redactSensitivePatterns } from "../security/sanitize.js";
import type { FxRateService } from "../fx/rates.js";
import { calendarDaysBetween, formatLocalDate, isValidIsoDate } from "../utils/dates.js";
import { buildEntityScope } from "./entities.js";

export type Decision = "yes" | "no" | "needs_info";
export interface PlanningIssue {
  code:
    | "select_entity"
    | "card_statement"
    | "missing_fx"
    | "stale_balance"
    | "incomplete_sync"
    | "unknown_payday";
  message: string;
  accountId?: string;
}

export function planningOwners(db: BankDatabase, entity?: string) {
  const scope = buildEntityScope(db, entity);
  return db.all<{ id: string; name: string }>(
    `SELECT e.id,e.name FROM entities e WHERE ${scope.sql ?? "1=1"}
      ORDER BY e.is_default DESC, e.id`,
    scope.params
  );
}

export function cashAccount(a: AccountRow) {
  if (a.include_in_available_cash !== null) return a.include_in_available_cash === 1;
  return ["checking", "pocket", "cash"].includes(a.account_type);
}

export function availableAmount(a: AccountRow) {
  const available = a.available_balance ?? a.balance;
  return a.account_type === "card" || a.account_type === "checking"
    ? Math.min(available, a.balance)
    : available;
}

export function planningAmount(
  fx: FxRateService | null,
  amount: number,
  from: string,
  to: string,
  date: string
): number | null {
  if (from.toUpperCase() === to.toUpperCase() || amount === 0) return Number(amount.toFixed(2));
  const conversion = fx?.tryConvert(amount, from, to, date);
  // A hardcoded offline price is not a basis for a purchase notification.
  return !conversion || conversion.source === "fallback" ? null : conversion.amount;
}

export interface CardStatementInput {
  paymentAccountId?: string | null;
  accountId: string;
  amountDue: number;
  dueDate: string;
}

export function setCardStatement(db: BankDatabase, entityId: string, input: CardStatementInput) {
  if (typeof input.accountId !== "string" || typeof input.dueDate !== "string") {
    throw new Error("Choose a visible card and a valid due date.");
  }
  const today = formatLocalDate(new Date(db.nowIso()));
  const a = db.get<AccountRow>(
    "SELECT * FROM accounts WHERE id=? AND entity_id=? AND account_type='card' AND hidden=0",
    [input.accountId, entityId]
  );
  if (!a || a.balance >= 0)
    throw new Error("Choose a visible card with a negative balance in this entity.");
  if (
    !Number.isFinite(input.amountDue) ||
    input.amountDue < 0 ||
    input.amountDue > -a.balance ||
    !isValidIsoDate(input.dueDate) ||
    input.dueDate < today
  ) {
    throw new Error(
      "Enter the remaining amount (0 to the outstanding balance) and a current or future due date."
    );
  }
  if (input.paymentAccountId != null) {
    const payer =
      typeof input.paymentAccountId === "string" &&
      db.get<AccountRow>("SELECT * FROM accounts WHERE id=? AND entity_id=? AND hidden=0", [
        input.paymentAccountId,
        entityId,
      ]);
    if (!payer || !cashAccount(payer) || payer.account_type === "card" || payer.account_type === "loan") {
      throw new Error("Choose an account included in available cash in the same workspace.");
    }
  }
  if (hasSchedule(db, a, today))
    throw new Error("This card already has a payment schedule. Edit the linked debt instead.");
  db.run(
    `INSERT INTO card_statements(account_id,entity_id,currency,amount_due,due_date,updated_at,payment_account_id)
       VALUES (?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET entity_id=excluded.entity_id,
       currency=excluded.currency,amount_due=excluded.amount_due,due_date=excluded.due_date,updated_at=excluded.updated_at,
       payment_account_id=excluded.payment_account_id`,
    [
      a.id,
      entityId,
      a.currency,
      Number(input.amountDue.toFixed(2)),
      input.dueDate,
      db.nowIso(),
      input.paymentAccountId ?? null,
    ]
  );
}

function hasSchedule(db: BankDatabase, a: AccountRow, asOfDate: string) {
  return !!db.get(
    `SELECT 1 FROM debts d LEFT JOIN accounts pay ON pay.id=d.account_id
      WHERE d.entity_id=? AND d.linked_liability_account_id=? AND d.status='active'
        AND d.balance_left>0 AND d.monthly_payment>0 AND d.due_day BETWEEN 1 AND 31
        AND (d.start_date IS NULL OR d.start_date<=?) AND (d.end_date IS NULL OR d.end_date>=?)
        AND (d.account_id IS NULL OR (pay.hidden=0 AND pay.entity_id=d.entity_id))`,
    [a.entity_id, a.id, asOfDate, asOfDate]
  );
}

interface PlanningAccount extends AccountRow {
  provider: string;
  bank_status: string;
  last_synced_at: string | null;
  pending: number;
}

export interface CardPayment {
  paymentAccountId: string | null;
  accountId: string;
  currency: string;
  outstanding: number;
  dueDate: string | null;
  amountDue: number | null;
  amountBase: number | null;
}

// A statement describes a single cycle. Only count later confirmed payments,
// not refunds or an unverified claim that the entire card balance falls due.
function cardPayment(
  db: BankDatabase,
  a: AccountRow,
  asOfDate: string,
  fx: FxRateService | null,
  base: string
): CardPayment {
  const row = db.get<{
    payment_account_id: string | null;
    due_date: string;
    amount_due: number;
    updated_at: string;
  }>(
    `SELECT payment_account_id,due_date,amount_due,updated_at FROM card_statements
     WHERE account_id=? AND entity_id=? AND currency=? AND due_date>=? AND date(updated_at,'localtime')<=?`,
    [a.id, a.entity_id, a.currency, asOfDate, asOfDate]
  );
  const paid = row
    ? db.get<{ total: number }>(
        `SELECT COALESCE(SUM(t.amount),0) total FROM transactions t
      JOIN transactions debit ON debit.id=t.transfer_pair_id AND debit.transfer_pair_id=t.id
      JOIN accounts payer ON payer.id=debit.account_id
      WHERE t.account_id=? AND t.amount>0 AND t.status='booked' AND t.is_internal_transfer=1
        AND debit.status='booked' AND debit.amount<0 AND payer.entity_id=? AND payer.hidden=0
        AND t.booking_date>? AND t.booking_date<=?`,
        [a.id, a.entity_id, formatLocalDate(new Date(row.updated_at)), asOfDate]
      )!.total
    : 0;
  const amountDue = row
    ? Number(Math.max(0, Math.min(-a.balance, row.amount_due - paid)).toFixed(2))
    : null;
  return {
    accountId: a.id,
    currency: a.currency,
    paymentAccountId: row?.payment_account_id ?? null,
    outstanding: -a.balance,
    dueDate: row?.due_date ?? null,
    amountDue,
    amountBase: planningAmount(fx, amountDue ?? -a.balance, a.currency, base, asOfDate),
  };
}

export function planningAccounts(
  db: BankDatabase,
  fx: FxRateService | null,
  base: string,
  entity: string,
  asOfDate: string
) {
  const scope = buildEntityScope(db, entity);
  const rows = db.all<PlanningAccount>(
    `SELECT a.*, c.provider,c.status bank_status,c.last_synced_at,
       COALESCE((SELECT SUM(-t.amount) FROM transactions t
         WHERE t.account_id=a.id AND t.status='pending' AND t.amount<0),0) pending
     FROM accounts a JOIN entities e ON e.id=a.entity_id JOIN connections c ON c.id=a.connection_id
     WHERE a.hidden=0 AND ${scope.sql ?? "1=1"} ORDER BY a.id`,
    scope.params
  );
  const issues: PlanningIssue[] = [];
  const cards: CardPayment[] = [];
  let pendingBase = 0;
  const accounts = rows.map((a) => {
    const card = a.account_type === "card" && a.balance < 0;
    const liquid = !card && cashAccount(a);
    const available = availableAmount(a);
    // Holds already reflected in available cash must not be reserved a second time.
    const extra = liquid ? Math.max(0, a.pending - Math.max(0, a.balance - available)) : 0;
    const pending = planningAmount(fx, extra, a.currency, base, asOfDate);
    const opening = planningAmount(fx, available, a.currency, base, asOfDate);
    const issue = (code: PlanningIssue["code"], message: string) =>
      issues.push({ code, accountId: a.id, message });
    if (liquid || card || (a.account_type === "checking" && a.balance < 0)) {
      if (a.bank_status === "error" || a.bank_status === "expired" || a.bank_status === "revoked") {
        issue("incomplete_sync", "Refresh the incomplete bank connection.");
      }
      const updated = a.balance_updated_at || a.last_synced_at;
      const bank = a.provider === "enable_banking" || a.provider === "monzo";
      if (bank && !a.balance_updated_at) {
        issue("stale_balance", "No bank balance timestamp. Refresh this account.");
      } else if (
        a.provider !== "cash" &&
        updated &&
        (!isValidIsoDate(updated.slice(0, 10)) || calendarDaysBetween(updated, asOfDate) > 2)
      ) {
        issue("stale_balance", "Refresh this balance. Its date is invalid or over two days old.");
      }
      if (opening === null || pending === null)
        issue("missing_fx", "A stored exchange rate is needed for this account.");
    }
    if (card && !hasSchedule(db, a, asOfDate)) {
      const payment = cardPayment(db, a, asOfDate, fx, base);
      if (
        !rows.some(
          (p) =>
            p.id === payment.paymentAccountId &&
            p.entity_id === a.entity_id &&
            cashAccount(p) &&
            p.account_type !== "card" &&
            p.account_type !== "loan"
        )
      )
        payment.paymentAccountId = null;
      cards.push(payment);
      if (payment.amountDue === null)
        issue("card_statement", "What is the outstanding payment for this cycle and when is it due?");
    }
    pendingBase += pending ?? 0;
    return {
      accountId: a.id,
      alias: redactSensitivePatterns(a.alias) || "Account",
      currency: a.currency,
      liquid,
      type: a.account_type,
      updatedAt: a.balance_updated_at || a.last_synced_at,
      openingBase: opening,
      pendingBase: pending,
    };
  });
  return { accounts, cards, issues, pendingBase: Number(pendingBase.toFixed(2)) };
}
