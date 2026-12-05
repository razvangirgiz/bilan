import crypto from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import type {
  AccountRow,
  BankDatabase,
  DebtPaymentRow,
  DebtRow,
} from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import { redactSensitivePatterns, sanitizeBankText, UNTRUSTED_BANK_DATA_WARNING } from "../security/sanitize.js";
import { assertValidCurrencyCode } from "../setup/env-writer.js";
import {
  addDaysIso,
  addMonthsIso,
  calendarDaysBetween,
  daysInYearMonth,
  formatLocalDate,
  isValidIsoDate,
  lastDayOfMonth,
  listCompleteCalendarMonths,
} from "../utils/dates.js";
import {
  resolveAlertByDedupKey,
  resolveAlertsByRelated,
  upsertFinancialAlert,
} from "./alerts.js";
import { buildEntityScope, DEFAULT_ENTITY_ID, resolveEntity } from "./entities.js";
import { merchantsMatchForDedup, normalizeMerchant } from "./merchants.js";
import { computeRefundAttribution } from "./refunds.js";
import { listSubscriptions, purgeOrphanDetectedSubscriptions } from "./subscriptions.js";

export const DEBT_TYPES = ["loan", "leasing", "credit_card", "bnpl", "person"] as const;
export type DebtType = (typeof DEBT_TYPES)[number];
export const DEBT_RATE_TYPES = ["fixed", "variable"] as const;
export type DebtRateType = (typeof DEBT_RATE_TYPES)[number];
export const DEBT_PRIORITIES = ["essential", "important", "nice_to_have"] as const;
export type DebtPriority = (typeof DEBT_PRIORITIES)[number];
export const DEBT_STATUSES = ["active", "paid_off"] as const;

const GENERIC_LENDER_STOPWORDS = new Set([
  "srl",
  "sa",
  "ltd",
  "inc",
  "ifn",
  "bt",
  "ing",
  "bcr",
  "brd",
  "cec",
  "revolut",
  "wise",
  "bank",
  "banca",
  "card",
  "loan",
  "rata",
  "plata",
  "credit",
  "debit",
  "pos",
  "payment",
  "transfer",
]);

const FIXED_BILL_CATEGORIES = new Set([
  "housing",
  "utilities & telecom",
  "rent",
  "bills",
  "insurance",
  "childcare",
  "education",
]);

const EUR_FALLBACK_RATES: Record<string, number> = {
  EUR: 1,
  RON: 4.98,
  GBP: 0.85,
  USD: 1.08,
  CHF: 0.95,
  HUF: 395,
  PLN: 4.3,
};

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function convertWithRate(
  fx: FxRateService | null,
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  dateIso: string
): { amount: number; rate: number } | null {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return { amount: round2(amount), rate: 1 };
  if (fx) {
    const conv = fx.tryConvert(amount, from, to, dateIso);
    if (conv.amount !== null && conv.rate !== null) {
      return { amount: round2(conv.amount), rate: conv.rate };
    }
  }
  const f = EUR_FALLBACK_RATES[from];
  const t = EUR_FALLBACK_RATES[to];
  if (f && t) {
    const rate = t / f;
    return { amount: round2(amount * rate), rate };
  }
  return null;
}

export interface DebtAmortizationResult {
  paymentsLeft: number | null;
  interestRemaining: number | null;
  expectedPayoffDate: string | null;
  negativeAmortization: boolean;
  flexibleSchedule: boolean;
  warning: string | null;
}

/**
 * Simulates month-by-month amortization up to 600 months, guarding against
 * negative amortization (payment <= monthly interest) and flexible/null schedules.
 */
export function computeDebtAmortization(params: {
  balanceLeft: number;
  interestRateApr: number;
  monthlyPayment: number | null;
  dueDay: number | null;
  endDate?: string | null;
  asOfDate?: string;
}): DebtAmortizationResult {
  const asOfDate =
    params.asOfDate && isValidIsoDate(params.asOfDate) ? params.asOfDate : formatLocalDate();

  if (params.balanceLeft <= 0.01) {
    return {
      paymentsLeft: 0,
      interestRemaining: 0,
      expectedPayoffDate: asOfDate,
      negativeAmortization: false,
      flexibleSchedule: false,
      warning: null,
    };
  }

  if (params.monthlyPayment === null || params.monthlyPayment <= 0) {
    return {
      paymentsLeft: null,
      interestRemaining: null,
      expectedPayoffDate: params.endDate ?? null,
      negativeAmortization: false,
      flexibleSchedule: true,
      warning: null,
    };
  }

  const monthlyRate = Math.max(0, params.interestRateApr) / 100 / 12;
  const firstMonthInterest = params.balanceLeft * monthlyRate;

  if (monthlyRate > 0 && params.monthlyPayment <= firstMonthInterest + 0.005) {
    return {
      paymentsLeft: null,
      interestRemaining: null,
      expectedPayoffDate: null,
      negativeAmortization: true,
      flexibleSchedule: false,
      warning: `Monthly payment (${params.monthlyPayment.toFixed(2)}) does not exceed monthly interest (${firstMonthInterest.toFixed(2)}); balance will not amortize.`,
    };
  }

  let balance = params.balanceLeft;
  let totalInterest = 0;
  let months = 0;
  const maxMonths = 600;

  while (balance > 0.01 && months < maxMonths) {
    const interest = balance * monthlyRate;
    const principal = Math.min(balance, params.monthlyPayment - interest);
    if (principal <= 0) break;
    totalInterest += interest;
    balance = Math.max(0, balance - principal);
    months++;
  }

  const capped = balance > 0.01;
  if (capped) {
    return {
      paymentsLeft: null,
      interestRemaining: null,
      expectedPayoffDate: null,
      negativeAmortization: false,
      flexibleSchedule: false,
      warning: "Payoff exceeds 50 years at the current monthly payment.",
    };
  }

  const [asY, asM] = asOfDate.split("-").map(Number);
  const anchorDay = params.dueDay ?? Number(asOfDate.split("-")[2]);
  let monthsOffset = months;
  if (params.dueDay !== null && params.dueDay !== undefined && months >= 1) {
    const clampedThisMonth = Math.min(Math.max(1, Math.round(params.dueDay)), daysInYearMonth(asY, asM));
    const thisMonthDue = `${String(asY).padStart(4, "0")}-${String(asM).padStart(2, "0")}-${String(clampedThisMonth).padStart(2, "0")}`;
    if (thisMonthDue >= asOfDate) {
      monthsOffset = Math.max(0, months - 1);
    }
  }
  const payoffDate = addMonthsIso(asOfDate, monthsOffset, anchorDay);

  return {
    paymentsLeft: months,
    interestRemaining: round2(totalInterest),
    expectedPayoffDate: payoffDate,
    negativeAmortization: false,
    flexibleSchedule: false,
    warning: null,
  };
}

function validatePayingAccount(
  db: BankDatabase,
  accountId: string | null | undefined,
  entityId: string,
  linkedLiabilityAccountId?: string | null
): AccountRow | null {
  if (!accountId) return null;
  if (typeof accountId !== "string" || !accountId.trim()) {
    throw new Error("Invalid accountId.");
  }
  const acc = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [accountId.trim()]);
  if (!acc) {
    throw new Error(`Paying account not found: ${accountId}`);
  }
  if (acc.entity_id !== entityId) {
    throw new Error(
      `Paying account '${acc.alias}' belongs to another entity and cannot be attached here.`
    );
  }
  if (linkedLiabilityAccountId && acc.id === linkedLiabilityAccountId) {
    throw new Error("Paying accountId and linkedLiabilityAccountId cannot be the same account.");
  }
  return acc;
}

function validateLiabilityLink(
  db: BankDatabase,
  linkedLiabilityAccountId: string | null | undefined,
  entityId: string,
  currentDebtId?: string
): AccountRow | null {
  if (!linkedLiabilityAccountId) return null;
  if (typeof linkedLiabilityAccountId !== "string" || !linkedLiabilityAccountId.trim()) {
    throw new Error("Invalid linkedLiabilityAccountId.");
  }
  const acc = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [
    linkedLiabilityAccountId.trim(),
  ]);
  if (!acc) {
    throw new Error(`Linked liability account not found: ${linkedLiabilityAccountId}`);
  }
  if (acc.entity_id !== entityId) {
    throw new Error(
      `Linked liability account '${acc.alias}' belongs to another entity and cannot be attached here.`
    );
  }
  if (acc.account_type !== "card" && acc.account_type !== "loan") {
    throw new Error(
      `Account '${acc.alias}' has account_type='${acc.account_type}'. Funding pockets and checking accounts (such as a Revolut Loan Pocket) MUST be set via accountId, not linkedLiabilityAccountId. linkedLiabilityAccountId is strictly for true connected liability accounts ('card' or negative-balance 'loan').`
    );
  }
  const dupActive = db.get<{ id: string }>(
    `SELECT id FROM debts
     WHERE status = 'active'
       AND linked_liability_account_id = ?
       ${currentDebtId ? "AND id != ?" : ""}
     LIMIT 1`,
    currentDebtId ? [acc.id, currentDebtId] : [acc.id]
  );
  if (dupActive) {
    throw new Error(
      `Linked liability account '${acc.alias}' is already linked to active debt '${dupActive.id}'.`
    );
  }
  return acc;
}

export function addDebt(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  input: {
    lender: string;
    debtType: DebtType;
    originalAmount?: number;
    balanceLeft: number;
    currency?: string;
    interestRateApr?: number;
    rateType?: DebtRateType;
    monthlyPayment?: number | null;
    dueDay?: number | null;
    accountId?: string | null;
    linkedLiabilityAccountId?: string | null;
    entityId?: string;
    startDate?: string | null;
    endDate?: string | null;
    balanceAsOfDate?: string;
    priority?: DebtPriority;
    notes?: string | null;
    asOfDate?: string;
  }
) {
  if (typeof input.lender !== "string") {
    throw new Error("Lender name is required.");
  }
  const lender = redactSensitivePatterns(sanitizeBankText(input.lender, 120));
  if (!lender) throw new Error("Lender name is required.");

  if (!DEBT_TYPES.includes(input.debtType)) {
    throw new Error(`Invalid debtType '${String(input.debtType)}'.`);
  }
  const rateType: DebtRateType = input.rateType ?? "fixed";
  if (!DEBT_RATE_TYPES.includes(rateType)) {
    throw new Error(`Invalid rateType '${String(rateType)}'.`);
  }
  const priority: DebtPriority = input.priority ?? "essential";
  if (!DEBT_PRIORITIES.includes(priority)) {
    throw new Error(`Invalid priority '${String(priority)}'.`);
  }

  if (typeof input.balanceLeft !== "number" || !Number.isFinite(input.balanceLeft) || input.balanceLeft < 0) {
    throw new Error("balanceLeft must be a non-negative number.");
  }

  const originalAmount = input.originalAmount ?? input.balanceLeft;
  if (typeof originalAmount !== "number" || !Number.isFinite(originalAmount) || originalAmount <= 0) {
    throw new Error("originalAmount must be a positive number.");
  }

  const apr = input.interestRateApr ?? 0;
  if (typeof apr !== "number" || !Number.isFinite(apr) || apr < 0 || apr > 200) {
    throw new Error("interestRateApr must be between 0 and 200.");
  }

  let monthlyPayment: number | null = null;
  if (input.monthlyPayment !== undefined && input.monthlyPayment !== null) {
    if (
      typeof input.monthlyPayment !== "number" ||
      !Number.isFinite(input.monthlyPayment) ||
      input.monthlyPayment <= 0
    ) {
      throw new Error("monthlyPayment must be positive or null.");
    }
    monthlyPayment = round2(input.monthlyPayment);
  }

  let dueDay: number | null = null;
  if (input.dueDay !== undefined && input.dueDay !== null) {
    if (
      typeof input.dueDay !== "number" ||
      !Number.isInteger(input.dueDay) ||
      input.dueDay < 1 ||
      input.dueDay > 31
    ) {
      throw new Error("dueDay must be an integer between 1 and 31, or null.");
    }
    dueDay = input.dueDay;
  }

  if (input.startDate !== undefined && input.startDate !== null) {
    if (typeof input.startDate !== "string" || !isValidIsoDate(input.startDate)) {
      throw new Error("startDate must be a valid YYYY-MM-DD date.");
    }
  }
  if (input.endDate !== undefined && input.endDate !== null) {
    if (typeof input.endDate !== "string" || !isValidIsoDate(input.endDate)) {
      throw new Error("endDate must be a valid YYYY-MM-DD date.");
    }
  }
  if (input.asOfDate !== undefined) {
    if (typeof input.asOfDate !== "string" || !isValidIsoDate(input.asOfDate)) {
      throw new Error("asOfDate must be a valid YYYY-MM-DD date.");
    }
  }
  if (input.balanceAsOfDate !== undefined) {
    if (typeof input.balanceAsOfDate !== "string" || !isValidIsoDate(input.balanceAsOfDate)) {
      throw new Error("balanceAsOfDate must be a valid YYYY-MM-DD date.");
    }
  }

  let payingAcc: AccountRow | null = null;
  let entityId: string;
  if (input.entityId) {
    const ent = resolveEntity(db, input.entityId);
    if (!ent) throw new Error(`Entity not found: ${input.entityId}`);
    entityId = ent.id;
  } else if (input.accountId && typeof input.accountId === "string") {
    const acc = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [input.accountId.trim()]);
    if (!acc) throw new Error(`Paying account not found: ${input.accountId}`);
    entityId = acc.entity_id;
  } else if (input.linkedLiabilityAccountId && typeof input.linkedLiabilityAccountId === "string") {
    const acc = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [
      input.linkedLiabilityAccountId.trim(),
    ]);
    if (!acc) throw new Error(`Linked liability account not found: ${input.linkedLiabilityAccountId}`);
    entityId = acc.entity_id;
  } else {
    entityId = DEFAULT_ENTITY_ID;
  }

  const rawCurrency = input.currency !== undefined ? (typeof input.currency === "string" ? input.currency.trim() : "") : undefined;
  if (input.currency !== undefined && !rawCurrency) {
    throw new Error("Expected a 3-letter currency code.");
  }

  const asOfDate = input.asOfDate ?? formatLocalDate();
  const balanceAsOfDate = input.balanceAsOfDate ?? asOfDate;

  const norm = normalizeMerchant(lender);
  const lenderKey = norm.merchantKey || fold(lender).replace(/[^a-z0-9\s]/g, "").trim();
  const debtId = `debt_${crypto.randomBytes(6).toString("hex")}`;
  const now = db.nowIso();
  const status = input.balanceLeft <= 0.01 ? "paid_off" : "active";
  const cleanNotes =
    typeof input.notes === "string" && input.notes.trim()
      ? redactSensitivePatterns(sanitizeBankText(input.notes, 400))
      : null;

  db.transaction(() => {
    const linkedLiability = validateLiabilityLink(db, input.linkedLiabilityAccountId, entityId);
    payingAcc = validatePayingAccount(db, input.accountId, entityId, linkedLiability?.id ?? null);
    const currency = assertValidCurrencyCode(
      rawCurrency || linkedLiability?.currency || payingAcc?.currency || baseCurrency
    );

    db.run(
      `INSERT INTO debts (
        id, entity_id, lender, lender_key, debt_type, original_amount, balance_left,
        currency, interest_rate_apr, rate_type, monthly_payment, due_day,
        account_id, linked_liability_account_id, start_date, end_date,
        balance_as_of_date, status, priority, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        debtId,
        entityId,
        lender,
        lenderKey,
        input.debtType,
        round2(originalAmount),
        round2(input.balanceLeft),
        currency,
        apr,
        rateType,
        monthlyPayment,
        dueDay,
        payingAcc?.id ?? null,
        linkedLiability?.id ?? null,
        input.startDate ?? null,
        input.endDate ?? null,
        balanceAsOfDate,
        status,
        priority,
        cleanNotes,
        now,
        now,
      ]
    );

    // Immediately match any post-balanceAsOfDate repayments strictly for this new debt
    matchDebtPayments(db, fx, { asOfDate, debtId, entityId });
  });

  const listed = listDebts(db, fx, baseCurrency, {
    includePaidOff: true,
    includeHidden: true,
    asOfDate,
  });
  return listed.debts.find((d) => d.id === debtId)!;
}

export function updateDebtBalance(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  input: {
    id: string;
    balanceLeft: number;
    asOfDate?: string;
    notes?: string | null;
  }
) {
  if (typeof input.id !== "string" || !input.id.trim()) {
    throw new Error("Debt id is required.");
  }
  if (typeof input.balanceLeft !== "number" || !Number.isFinite(input.balanceLeft) || input.balanceLeft < 0) {
    throw new Error("balanceLeft must be a non-negative number.");
  }
  if (input.asOfDate !== undefined) {
    if (typeof input.asOfDate !== "string" || !isValidIsoDate(input.asOfDate)) {
      throw new Error("asOfDate must be a valid YYYY-MM-DD date.");
    }
  }
  if (input.notes !== undefined && input.notes !== null && typeof input.notes !== "string") {
    throw new Error("notes must be a string or null.");
  }

  const today = formatLocalDate();
  const effectiveDate = input.asOfDate ?? today;
  const replayAsOfDate = effectiveDate > today ? effectiveDate : today;
  const nextStatus = input.balanceLeft <= 0.01 ? "paid_off" : "active";
  const now = db.nowIso();

  let debtEntityId = DEFAULT_ENTITY_ID;
  db.transaction(() => {
    const existing = db.get<DebtRow>(`SELECT * FROM debts WHERE id = ?`, [input.id.trim()]);
    if (!existing) throw new Error(`Debt not found: ${input.id}`);
    debtEntityId = existing.entity_id;

    const nextNotes =
      input.notes === undefined
        ? existing.notes
        : input.notes && input.notes.trim()
          ? redactSensitivePatterns(sanitizeBankText(input.notes, 400))
          : null;

    db.run(
      `UPDATE debts
       SET balance_left = ?, balance_as_of_date = ?, status = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [round2(input.balanceLeft), effectiveDate, nextStatus, nextNotes, now, existing.id]
    );

    // Clear any previously matched payments strictly after the new statement date so they replay cleanly
    db.run(
      `DELETE FROM debt_payments WHERE debt_id = ? AND payment_date > ?`,
      [existing.id, effectiveDate]
    );

    if (nextStatus === "paid_off") {
      resolveAlertsByRelated(db, "debt", existing.id, undefined, existing.entity_id);
    } else {
      // Resolve open missed-payment alerts for cycles on or before the authoritative statement date
      const openMissed = db.all<{ dedup_key: string }>(
        `SELECT dedup_key FROM financial_alerts
         WHERE entity_id = ? AND related_type = 'debt' AND related_id = ?
           AND kind = 'debt_missed_payment' AND status = 'open'`,
        [existing.entity_id, existing.id]
      );
      for (const a of openMissed) {
        const m = a.dedup_key.match(/(\d{4}-\d{2}-\d{2})$/);
        if (m && m[1] <= effectiveDate) {
          resolveAlertByDedupKey(db, a.dedup_key, existing.entity_id);
        }
      }
      // Replay any booked repayments strictly after the statement date
      matchDebtPayments(db, fx, {
        asOfDate: replayAsOfDate,
        debtId: existing.id,
        entityId: existing.entity_id,
      });
    }
  });

  const listed = listDebts(db, fx, baseCurrency, {
    entity: debtEntityId,
    includePaidOff: true,
    includeHidden: true,
    asOfDate: replayAsOfDate,
  });
  return listed.debts.find((d) => d.id === input.id.trim())!;
}

export function updateDebt(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  id: string,
  patch: {
    lender?: string;
    debtType?: DebtType;
    originalAmount?: number;
    interestRateApr?: number;
    rateType?: DebtRateType;
    monthlyPayment?: number | null;
    dueDay?: number | null;
    accountId?: string | null;
    linkedLiabilityAccountId?: string | null;
    entity?: string;
    startDate?: string | null;
    endDate?: string | null;
    status?: "active" | "paid_off";
    priority?: DebtPriority;
    notes?: string | null;
  }
) {
  if (typeof id !== "string" || !id.trim()) {
    throw new Error("Debt id is required.");
  }
  const cleanId = id.trim();

  if (patch.lender !== undefined && (typeof patch.lender !== "string" || !patch.lender.trim())) {
    throw new Error("Lender name must be a non-empty string.");
  }
  if (patch.debtType !== undefined && !DEBT_TYPES.includes(patch.debtType)) {
    throw new Error(`Invalid debtType '${String(patch.debtType)}'.`);
  }
  if (patch.rateType !== undefined && !DEBT_RATE_TYPES.includes(patch.rateType)) {
    throw new Error(`Invalid rateType '${String(patch.rateType)}'.`);
  }
  if (patch.priority !== undefined && !DEBT_PRIORITIES.includes(patch.priority)) {
    throw new Error(`Invalid priority '${String(patch.priority)}'.`);
  }
  if (patch.status !== undefined && !DEBT_STATUSES.includes(patch.status)) {
    throw new Error(`Invalid status '${String(patch.status)}'.`);
  }
  if (
    patch.originalAmount !== undefined &&
    (typeof patch.originalAmount !== "number" || !Number.isFinite(patch.originalAmount) || patch.originalAmount <= 0)
  ) {
    throw new Error("originalAmount must be a positive number.");
  }
  if (
    patch.interestRateApr !== undefined &&
    (typeof patch.interestRateApr !== "number" ||
      !Number.isFinite(patch.interestRateApr) ||
      patch.interestRateApr < 0 ||
      patch.interestRateApr > 200)
  ) {
    throw new Error("interestRateApr must be between 0 and 200.");
  }
  if (
    patch.monthlyPayment !== undefined &&
    patch.monthlyPayment !== null &&
    (typeof patch.monthlyPayment !== "number" || !Number.isFinite(patch.monthlyPayment) || patch.monthlyPayment <= 0)
  ) {
    throw new Error("monthlyPayment must be positive or null.");
  }
  if (
    patch.dueDay !== undefined &&
    patch.dueDay !== null &&
    (typeof patch.dueDay !== "number" || !Number.isInteger(patch.dueDay) || patch.dueDay < 1 || patch.dueDay > 31)
  ) {
    throw new Error("dueDay must be an integer between 1 and 31, or null.");
  }
  if (
    patch.startDate !== undefined &&
    patch.startDate !== null &&
    (typeof patch.startDate !== "string" || !isValidIsoDate(patch.startDate))
  ) {
    throw new Error("startDate must be a valid YYYY-MM-DD date.");
  }
  if (
    patch.endDate !== undefined &&
    patch.endDate !== null &&
    (typeof patch.endDate !== "string" || !isValidIsoDate(patch.endDate))
  ) {
    throw new Error("endDate must be a valid YYYY-MM-DD date.");
  }
  if (patch.notes !== undefined && patch.notes !== null && typeof patch.notes !== "string") {
    throw new Error("notes must be a string or null.");
  }

  const now = db.nowIso();
  let finalEntityId = DEFAULT_ENTITY_ID;

  db.transaction(() => {
    const existing = db.get<DebtRow>(`SELECT * FROM debts WHERE id = ?`, [cleanId]);
    if (!existing) throw new Error(`Debt not found: ${id}`);

    let nextEntityId = existing.entity_id;
    if (patch.entity !== undefined) {
      if (typeof patch.entity !== "string" || !patch.entity.trim()) {
        throw new Error("Invalid entity.");
      }
      const resolved = resolveEntity(db, patch.entity);
      if (!resolved) throw new Error(`Entity not found: ${patch.entity}`);
      nextEntityId = resolved.id;
    }
    finalEntityId = nextEntityId;

    const nextLinkedId =
      patch.linkedLiabilityAccountId !== undefined
        ? patch.linkedLiabilityAccountId
        : existing.linked_liability_account_id;
    const nextAccountId =
      patch.accountId !== undefined ? patch.accountId : existing.account_id;

    validateLiabilityLink(db, nextLinkedId, nextEntityId, existing.id);
    validatePayingAccount(db, nextAccountId, nextEntityId, nextLinkedId);

    const nextLender = patch.lender?.trim()
      ? (redactSensitivePatterns(sanitizeBankText(patch.lender, 120)) ?? existing.lender)
      : existing.lender;
    const nextLenderKey =
      patch.lender !== undefined
        ? normalizeMerchant(nextLender).merchantKey || fold(nextLender).replace(/[^a-z0-9\s]/g, "").trim()
        : existing.lender_key;

    const nextMonthly =
      patch.monthlyPayment !== undefined ? patch.monthlyPayment : existing.monthly_payment;
    const nextDueDay = patch.dueDay !== undefined ? patch.dueDay : existing.due_day;
    const nextNotes =
      patch.notes !== undefined
        ? (patch.notes?.trim() ? redactSensitivePatterns(sanitizeBankText(patch.notes, 400)) : null)
        : existing.notes;

    db.run(
      `UPDATE debts
       SET entity_id = ?, lender = ?, lender_key = ?, debt_type = ?, original_amount = ?,
           interest_rate_apr = ?, rate_type = ?, monthly_payment = ?, due_day = ?,
           account_id = ?, linked_liability_account_id = ?, start_date = ?, end_date = ?,
           status = ?, priority = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextEntityId,
        nextLender,
        nextLenderKey,
        patch.debtType ?? existing.debt_type,
        patch.originalAmount !== undefined ? round2(patch.originalAmount) : existing.original_amount,
        patch.interestRateApr !== undefined ? patch.interestRateApr : existing.interest_rate_apr,
        patch.rateType ?? existing.rate_type,
        nextMonthly !== null ? round2(nextMonthly) : null,
        nextDueDay !== null ? nextDueDay : null,
        nextAccountId ?? null,
        nextLinkedId ?? null,
        patch.startDate !== undefined ? patch.startDate : existing.start_date,
        patch.endDate !== undefined ? patch.endDate : existing.end_date,
        patch.status ?? existing.status,
        patch.priority ?? existing.priority,
        nextNotes,
        now,
        existing.id,
      ]
    );

    // Migrate open/existing debt alerts cleanly when moving debt across entities
    if (nextEntityId !== existing.entity_id) {
      db.run(
        `DELETE FROM financial_alerts
         WHERE entity_id = ?
           AND dedup_key IN (
             SELECT dedup_key FROM financial_alerts
             WHERE entity_id = ? AND related_type = 'debt' AND related_id = ?
           )`,
        [nextEntityId, existing.entity_id, existing.id]
      );
      db.run(
        `UPDATE financial_alerts
         SET entity_id = ?
         WHERE entity_id = ? AND related_type = 'debt' AND related_id = ?`,
        [nextEntityId, existing.entity_id, existing.id]
      );
    }

    if (patch.status === "paid_off") {
      resolveAlertsByRelated(db, "debt", existing.id, undefined, nextEntityId);
    }
  });

  const listed = listDebts(db, fx, baseCurrency, {
    entity: finalEntityId,
    includePaidOff: true,
    includeHidden: true,
  });
  return listed.debts.find((d) => d.id === cleanId)!;
}

export function deleteDebt(db: BankDatabase, id: string) {
  if (typeof id !== "string" || !id.trim()) {
    throw new Error("Debt id is required.");
  }
  let deletedRow: DebtRow | undefined;
  db.transaction(() => {
    const existing = db.get<DebtRow>(`SELECT * FROM debts WHERE id = ?`, [id.trim()]);
    if (!existing) throw new Error(`Debt not found: ${id}`);
    deletedRow = existing;
    resolveAlertsByRelated(db, "debt", existing.id, undefined, existing.entity_id);
    db.run(`DELETE FROM debts WHERE id = ?`, [existing.id]);
  });
  return {
    deleted: true,
    id: deletedRow!.id,
    lender: redactSensitivePatterns(deletedRow!.lender) ?? deletedRow!.lender,
  };
}

function lenderMatchesTransaction(
  debt: DebtRow,
  tx: {
    merchant_name: string | null;
    cleaned_merchant: string | null;
    merchant_key: string | null;
    description: string | null;
  }
): boolean {
  const lenderKey = fold(debt.lender_key).trim();
  if (!lenderKey) return false;

  const txMerchantKey = fold(tx.merchant_key ?? "").trim();
  if (txMerchantKey && txMerchantKey === lenderKey) return true;

  // Strip Revolut "To " / "From " prefix when comparing informal person debt repayments
  const cleanText = (s: string | null): string =>
    fold(s ?? "")
      .replace(/^(?:to|from)\s+/i, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const txBlob = `${cleanText(tx.merchant_name)} ${cleanText(tx.cleaned_merchant)} ${cleanText(tx.description)}`.trim();
  if (!txBlob) return false;

  const txWordSet = new Set(txBlob.split(/\s+/).filter(Boolean));
  const paddedBlob = ` ${txBlob} `;

  // Whole-phrase boundary match (never raw substring inside unrelated words like "Citi" in "Citizen")
  const lenderTokens = lenderKey
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !["srl", "sa", "ltd", "inc", "ifn"].includes(t));

  const specificTokens = lenderTokens.filter((t) => !GENERIC_LENDER_STOPWORDS.has(t));
  // Never match solely on a generic bank/payment token like "bt", "ing", or "loan"
  if (specificTokens.length === 0) return false;

  const cleanLenderPhrase = lenderTokens.join(" ");
  if (cleanLenderPhrase.length >= 4 && paddedBlob.includes(` ${cleanLenderPhrase} `)) {
    return true;
  }

  if (
    merchantsMatchForDedup(
      debt.lender,
      debt.lender_key,
      cleanText(tx.merchant_name),
      cleanText(tx.description)
    )
  ) {
    return true;
  }

  // Every meaningful lender token must match as a whole word (never raw interior substring)
  if (lenderTokens.every((tok) => txWordSet.has(tok))) {
    return true;
  }

  return false;
}

function mostRecentDueDateOnOrBefore(dueDay: number, cutoffIso: string): string {
  const [y, m] = cutoffIso.split("-").map(Number);
  const clamped = Math.min(Math.max(1, Math.round(dueDay)), daysInYearMonth(y, m));
  const candidate = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
  if (candidate <= cutoffIso) return candidate;
  return addMonthsIso(candidate, -1, dueDay);
}

export interface MatchDebtPaymentsResult {
  paymentsMatched: number;
  amountChangedAlerts: number;
  missedPaymentAlerts: number;
  missedAlertsResolved: number;
  subscriptionsDeconflicted: number;
}

/**
 * Matches bank repayments (cross-currency FX-aware) to active debts, amortizes balance,
 * de-conflicts any accidental subscription claim, emits `debt_amount_changed` (>2%)
 * and `debt_missed_payment` (due_day + 5d), and auto-resolves missed alerts once paid.
 * Runs BEFORE `refreshSubscriptions` in post-sync & import pipelines.
 */
export function matchDebtPayments(
  db: BankDatabase,
  fx: FxRateService,
  options: { asOfDate?: string; debtId?: string; entityId?: string } = {}
): MatchDebtPaymentsResult {
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const now = db.nowIso();

  const stats: MatchDebtPaymentsResult = {
    paymentsMatched: 0,
    amountChangedAlerts: 0,
    missedPaymentAlerts: 0,
    missedAlertsResolved: 0,
    subscriptionsDeconflicted: 0,
  };

  db.transaction(() => {
    const debtConds = [
      `d.status = 'active'`,
      `d.balance_left > 0`,
      `(d.account_id IS NULL OR a1.hidden = 0)`,
      `(d.linked_liability_account_id IS NULL OR a2.hidden = 0)`,
    ];
    const debtParams: SQLInputValue[] = [];
    if (options.debtId) {
      debtConds.push(`d.id = ?`);
      debtParams.push(options.debtId);
    }
    if (options.entityId) {
      debtConds.push(`d.entity_id = ?`);
      debtParams.push(options.entityId);
    }

    const activeDebts = db.all<DebtRow>(
      `SELECT d.*
       FROM debts d
       LEFT JOIN accounts a1 ON a1.id = d.account_id
       LEFT JOIN accounts a2 ON a2.id = d.linked_liability_account_id
       WHERE ${debtConds.join(" AND ")}
       ORDER BY d.created_at ASC`,
      debtParams
    );
    if (activeDebts.length === 0) return;

    const claimedTxIds = new Set<string>(
      db.all<{ transaction_id: string }>(`SELECT transaction_id FROM debt_payments`).map(
        (r) => r.transaction_id
      )
    );
    // Also mark transfer_pair_id of already-claimed debt_payments so paired legs can never double-claim
    for (const r of db.all<{ transfer_pair_id: string }>(
      `SELECT t.transfer_pair_id
       FROM debt_payments dp
       JOIN transactions t ON t.id = dp.transaction_id
       WHERE t.transfer_pair_id IS NOT NULL`
    )) {
      claimedTxIds.add(r.transfer_pair_id);
    }

    interface CandidatePaymentTx {
      id: string;
      account_id: string;
      transfer_pair_id: string | null;
      booking_date: string;
      amount: number;
      currency: string;
      merchant_name: string | null;
      cleaned_merchant: string | null;
      merchant_key: string | null;
      description: string | null;
    }

    interface ScoredCandidate {
      debt: DebtRow;
      tx: CandidatePaymentTx;
      amountDebtCcy: number;
      fxRate: number;
      score: number;
    }

    const RETAIL_REFUND_RE = /\b(?:storno|refund|return|retur|cashback|pos\b|card\s+purchase|cumparare|plata\s+pos)\b/i;

    const collectCandidatesForDebt = (debt: DebtRow): CandidatePaymentTx[] => {
      if (debt.linked_liability_account_id) {
        // 1. Paired checking->liability internal transfers landing on `linked_liability_account_id`
        const pairedTransfers = db.all<CandidatePaymentTx>(
          `SELECT t.id, t.account_id, t.transfer_pair_id, t.booking_date, t.amount, t.currency,
                  t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           JOIN transactions pair ON pair.id = t.transfer_pair_id
           JOIN accounts pa ON pa.id = pair.account_id
           WHERE a.hidden = 0
             AND pa.hidden = 0
             AND a.entity_id = ?
             AND pa.entity_id = ?
             AND pa.account_type IN ('card', 'loan')
             AND t.status = 'booked'
             AND t.amount < 0
             AND t.is_internal_transfer = 1
             AND pair.account_id = ?
             AND t.booking_date > ?
             AND t.booking_date <= ?
             ${debt.account_id ? "AND t.account_id = ?" : ""}
           ORDER BY t.booking_date ASC, t.id ASC`,
          debt.account_id
            ? [debt.entity_id, debt.entity_id, debt.linked_liability_account_id, debt.balance_as_of_date, asOfDate, debt.account_id]
            : [debt.entity_id, debt.entity_id, debt.linked_liability_account_id, debt.balance_as_of_date, asOfDate]
        );

        // 2. ALSO union unpaired direct repayments posted onto the connected liability account
        //    (e.g. external bank payment), strictly excluding retail refunds/stornos
        const directUnpaired = db
          .all<CandidatePaymentTx>(
            `SELECT t.id, t.account_id, t.transfer_pair_id, t.booking_date, t.amount, t.currency,
                    t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
             FROM transactions t
             JOIN accounts a ON a.id = t.account_id
             WHERE a.hidden = 0
               AND a.entity_id = ?
               AND a.account_type IN ('card', 'loan')
               AND t.account_id = ?
               AND t.status = 'booked'
               AND t.amount > 0
               AND t.transfer_pair_id IS NULL
               AND t.booking_date > ?
               AND t.booking_date <= ?
               AND (
                 t.is_internal_transfer = 1
                 OR LOWER(COALESCE(t.description, '')) LIKE '%credit card payment%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%card repayment%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%rambursare credit%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%rambursare card%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%plata card credit%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%plata rata%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%achitare card%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%repayment%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%payment received%'
                 OR LOWER(COALESCE(t.description, '')) LIKE '%direct debit%'
               )
             ORDER BY t.booking_date ASC, t.id ASC`,
            [debt.entity_id, debt.linked_liability_account_id, debt.balance_as_of_date, asOfDate]
          )
          .filter((tx) => !RETAIL_REFUND_RE.test(fold(`${tx.merchant_name ?? ""} ${tx.description ?? ""}`)));

        const seen = new Set<string>();
        const merged: CandidatePaymentTx[] = [];
        for (const tx of [...pairedTransfers, ...directUnpaired]) {
          if (seen.has(tx.id)) continue;
          seen.add(tx.id);
          merged.push(tx);
        }
        merged.sort((a, b) => a.booking_date.localeCompare(b.booking_date) || a.id.localeCompare(b.id));
        return merged;
      }

      // External debt (checking account, funding pocket like Revolut Loan Pocket, or informal 'person')
      const conds: string[] = [
        `a.hidden = 0`,
        `a.entity_id = ?`,
        `t.status = 'booked'`,
        `t.amount < 0`,
        `t.is_internal_transfer = 0`,
        `t.booking_date > ?`,
        `t.booking_date <= ?`,
      ];
      const params: SQLInputValue[] = [debt.entity_id, debt.balance_as_of_date, asOfDate];

      if (debt.debt_type !== "person") {
        conds.push(`t.is_person_transfer = 0`);
      }
      if (debt.account_id) {
        conds.push(`t.account_id = ?`);
        params.push(debt.account_id);
      }

      const rows = db.all<CandidatePaymentTx>(
        `SELECT t.id, t.account_id, t.transfer_pair_id, t.booking_date, t.amount, t.currency,
                t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         WHERE ${conds.join(" AND ")}
         ORDER BY t.booking_date ASC, t.id ASC`,
        params
      );
      return rows.filter((tx) => lenderMatchesTransaction(debt, tx));
    };

    // Track per-debt live state (balance + last payment date) so multi-debt scoring prevents stealing
    const debtState = new Map<
      string,
      { debt: DebtRow; currentBalance: number; lastPaymentDate: string | null }
    >();
    const allScored: ScoredCandidate[] = [];

    for (const debt of activeDebts) {
      const lastRow = db.get<{ last_dt: string | null }>(
        `SELECT MAX(payment_date) AS last_dt FROM debt_payments WHERE debt_id = ?`,
        [debt.id]
      );
      debtState.set(debt.id, {
        debt,
        currentBalance: debt.balance_left,
        lastPaymentDate: lastRow?.last_dt ?? null,
      });

      const candidates = collectCandidatesForDebt(debt);
      for (const tx of candidates) {
        if (claimedTxIds.has(tx.id)) continue;
        if (tx.transfer_pair_id && claimedTxIds.has(tx.transfer_pair_id)) continue;

        const absNative = Math.abs(tx.amount);
        const conv = convertWithRate(fx, absNative, tx.currency, debt.currency, tx.booking_date);
        if (!conv) continue;

        const amountDebtCcy = conv.amount;
        const isRoughFinal =
          Math.abs(amountDebtCcy - debt.balance_left) <= Math.max(5, debt.balance_left * 0.05);

        let relDiff = 0.25;
        if (debt.monthly_payment !== null && debt.monthly_payment > 0) {
          relDiff = Math.abs(amountDebtCcy - debt.monthly_payment) / debt.monthly_payment;
          if (relDiff > 0.2 && !isRoughFinal) continue;
        } else {
          if (amountDebtCcy <= 0 || amountDebtCcy > debt.balance_left * 1.05 + 1) continue;
        }

        // Lower score = stronger match: exact account match > amount closeness > due_day proximity
        let score = 0;
        if (debt.account_id && tx.account_id === debt.account_id) score -= 2.0;
        if (debt.linked_liability_account_id) score -= 1.0;
        score += relDiff * 5.0;
        if (debt.due_day !== null) {
          const txDay = Number(tx.booking_date.split("-")[2]);
          const dayDiff = Math.min(Math.abs(txDay - debt.due_day), 31 - Math.abs(txDay - debt.due_day));
          score += dayDiff * 0.05;
        }
        allScored.push({ debt, tx, amountDebtCcy, fxRate: conv.rate, score });
      }
    }

    // Group by tx.id so competing debts for the same transaction pick the best-scoring debt,
    // while processing transactions chronologically!
    const bestDebtByTx = new Map<string, ScoredCandidate>();
    for (const sc of allScored) {
      const prev = bestDebtByTx.get(sc.tx.id);
      if (!prev || sc.score < prev.score) {
        bestDebtByTx.set(sc.tx.id, sc);
      }
    }
    const chosenMatches = [...bestDebtByTx.values()].sort(
      (a, b) =>
        a.tx.booking_date.localeCompare(b.tx.booking_date) ||
        a.score - b.score ||
        a.tx.id.localeCompare(b.tx.id)
    );

    for (const match of chosenMatches) {
      const { debt, tx, amountDebtCcy, fxRate } = match;
      const st = debtState.get(debt.id)!;
      if (claimedTxIds.has(tx.id)) continue;
      if (tx.transfer_pair_id && claimedTxIds.has(tx.transfer_pair_id)) continue;
      if (st.currentBalance <= 0.01) continue;

      const absNative = Math.abs(tx.amount);
      const isFinalPayoff =
        Math.abs(amountDebtCcy - st.currentBalance) <= Math.max(5, st.currentBalance * 0.05);

      if (debt.monthly_payment !== null && debt.monthly_payment > 0) {
        const relDiff = Math.abs(amountDebtCcy - debt.monthly_payment) / debt.monthly_payment;
        if (relDiff > 0.2 && !isFinalPayoff) continue;
      } else {
        if (amountDebtCcy <= 0 || amountDebtCcy > st.currentBalance * 1.05 + 1) continue;
      }

      // Compute principal vs interest split with elapsed-day proration:
      // - Regular scheduled monthly installment (first payment after statement date or >= 20d since last payment, not an immediate exact payoff) uses full monthly rate
      // - Extra / same-month / flexible / immediate payoff payments prorate strictly by elapsed days / 365
      const monthlyRate = Math.max(0, debt.interest_rate_apr) / 100 / 12;
      const lastAccrual = st.lastPaymentDate ?? debt.balance_as_of_date;
      const elapsedDays = Math.max(0, calendarDaysBetween(lastAccrual, tx.booking_date));
      const isRegularMonthlyCycle =
        debt.monthly_payment !== null &&
        debt.monthly_payment > 0 &&
        !(isFinalPayoff && elapsedDays < 15) &&
        (st.lastPaymentDate === null || elapsedDays >= 20);

      let accruedInterest = 0;
      if (monthlyRate > 0) {
        accruedInterest = isRegularMonthlyCycle
          ? round2(st.currentBalance * monthlyRate)
          : round2(st.currentBalance * (Math.max(0, debt.interest_rate_apr) / 100) * (elapsedDays / 365));
      }
      const interestPortion = round2(Math.min(amountDebtCcy, accruedInterest));
      const principalPortion = round2(Math.max(0, amountDebtCcy - interestPortion));
      const balanceAfter = round2(Math.max(0, st.currentBalance - principalPortion));

      db.run(
        `INSERT INTO debt_payments (
          debt_id, transaction_id, payment_date,
          amount_tx_native, tx_currency, amount_debt_currency, fx_rate_used,
          principal_portion, interest_portion, balance_after, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          debt.id,
          tx.id,
          tx.booking_date,
          round2(absNative),
          tx.currency.toUpperCase(),
          amountDebtCcy,
          fxRate,
          principalPortion,
          interestPortion,
          balanceAfter,
          now,
        ]
      );
      claimedTxIds.add(tx.id);
      if (tx.transfer_pair_id) claimedTxIds.add(tx.transfer_pair_id);
      st.currentBalance = balanceAfter;
      st.lastPaymentDate = tx.booking_date;

      const nextStatus = st.currentBalance <= 0.01 ? "paid_off" : "active";
      db.run(
        `UPDATE debts SET balance_left = ?, status = ?, updated_at = ? WHERE id = ?`,
        [st.currentBalance, nextStatus, now, debt.id]
      );
      stats.paymentsMatched++;

      // De-conflict any accidental subscription_transactions claim on this repayment tx
      const removedSubLinks = db.run(
        `DELETE FROM subscription_transactions WHERE transaction_id = ?`,
        [tx.id]
      ).changes;
      if (removedSubLinks > 0) {
        stats.subscriptionsDeconflicted += removedSubLinks;
        purgeOrphanDetectedSubscriptions(db);
      }

      // Flag changed payment amount (> 2% difference from configured monthly_payment, non-payoff)
      if (
        debt.monthly_payment !== null &&
        debt.monthly_payment > 0 &&
        !isFinalPayoff
      ) {
        const pctDiff = (amountDebtCcy - debt.monthly_payment) / debt.monthly_payment;
        if (Math.abs(pctDiff) > 0.02) {
          const sign = pctDiff > 0 ? "+" : "";
          const fxDetail =
            tx.currency.toUpperCase() !== debt.currency.toUpperCase()
              ? ` (${absNative.toFixed(2)} ${tx.currency.toUpperCase()} at FX ${fxRate.toFixed(4)})`
              : "";
          upsertFinancialAlert(db, {
            entityId: debt.entity_id,
            kind: "debt_amount_changed",
            severity: "warning",
            title: `Debt repayment changed: ${debt.lender}`,
            message: `${debt.lender} payment on ${tx.booking_date} was ${amountDebtCcy.toFixed(2)} ${debt.currency}${fxDetail} vs expected ${debt.monthly_payment.toFixed(2)} ${debt.currency} (${sign}${(pctDiff * 100).toFixed(1)}%).`,
            relatedType: "debt",
            relatedId: debt.id,
            dedupKey: `debt:amount_changed:${debt.id}:${tx.id}`,
            metadata: {
              debtId: debt.id,
              transactionId: tx.id,
              expected: debt.monthly_payment,
              actual: amountDebtCcy,
              currency: debt.currency,
              txAmountNative: round2(absNative),
              txCurrency: tx.currency.toUpperCase(),
              pctDiff: round2(pctDiff * 100),
            },
          });
          stats.amountChangedAlerts++;
        }
      }

      // Auto-resolve any open missed-payment alerts on this debt (entity-scoped!)
      const resolvedCount = resolveAlertsByRelated(
        db,
        "debt",
        debt.id,
        "debt_missed_payment",
        debt.entity_id
      );
      stats.missedAlertsResolved += resolvedCount;
    }

    // Evaluate missed/late payment for each active fixed-schedule debt
    for (const st of debtState.values()) {
      const debt = st.debt;
      if (
        st.currentBalance > 0.01 &&
        debt.monthly_payment !== null &&
        debt.monthly_payment > 0 &&
        debt.due_day !== null
      ) {
        const graceCutoff = addDaysIso(asOfDate, -5);
        const expectedDueDate = mostRecentDueDateOnOrBefore(debt.due_day, graceCutoff);
        const afterStart = !debt.start_date || expectedDueDate >= debt.start_date;

        if (expectedDueDate > debt.balance_as_of_date && afterStart) {
          const paidForCycle = db.get<{ cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM debt_payments
             WHERE debt_id = ? AND payment_date >= ?`,
            [debt.id, addDaysIso(expectedDueDate, -7)]
          );
          const dedupKey = `debt:missed:${debt.id}:${expectedDueDate}`;
          if ((paidForCycle?.cnt ?? 0) === 0) {
            upsertFinancialAlert(db, {
              entityId: debt.entity_id,
              kind: "debt_missed_payment",
              severity: "action_required",
              title: `Missed or late debt payment: ${debt.lender}`,
              message: `Expected ${debt.monthly_payment.toFixed(2)} ${debt.currency} payment for ${debt.lender} due on ${expectedDueDate} has not appeared in bank transactions (>5 days past due).`,
              relatedType: "debt",
              relatedId: debt.id,
              dedupKey,
              metadata: {
                debtId: debt.id,
                lender: debt.lender,
                dueDate: expectedDueDate,
                expectedAmount: debt.monthly_payment,
                currency: debt.currency,
              },
            });
            stats.missedPaymentAlerts++;
          } else {
            if (resolveAlertByDedupKey(db, dedupKey, debt.entity_id)) {
              stats.missedAlertsResolved++;
            }
          }
        }
      }
    }
  });

  return stats;
}

export interface DebtIncrementalBreakdown {
  monthlyPaymentBase: number;
  avgNewCardSpendBase: number;
  coveredByCardSpendBase: number;
  incrementalDebtPaydownBase: number;
}

/**
 * Computes the incremental monthly cashflow impact of a debt in `baseCurrency`.
 * For a connected `credit_card` (`linked_liability_account_id IS NOT NULL`), avoids
 * double-counting monthly purchases already tallied in spending categories:
 *   `incrementalDebtPaydownBase = max(0, monthlyPaymentBase - avgNewCardSpendBase)`
 * All other debts (including Revolut Loan Pockets with `linked_liability_account_id = NULL`)
 * contribute their full `monthlyPaymentBase`.
 */
export function computeDebtIncrementalMonthlyBase(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  debt: Pick<
    DebtRow,
    "entity_id" | "debt_type" | "monthly_payment" | "currency" | "linked_liability_account_id"
  >,
  asOfDate: string = formatLocalDate()
): DebtIncrementalBreakdown {
  if (!debt.monthly_payment || debt.monthly_payment <= 0) {
    return {
      monthlyPaymentBase: 0,
      avgNewCardSpendBase: 0,
      coveredByCardSpendBase: 0,
      incrementalDebtPaydownBase: 0,
    };
  }

  const conv = convertWithRate(fx, debt.monthly_payment, debt.currency, baseCurrency, asOfDate);
  const monthlyPaymentBase = round2(conv?.amount ?? 0);

  if (debt.debt_type !== "credit_card" || !debt.linked_liability_account_id) {
    return {
      monthlyPaymentBase,
      avgNewCardSpendBase: 0,
      coveredByCardSpendBase: 0,
      incrementalDebtPaydownBase: monthlyPaymentBase,
    };
  }

  // Average external spending charged to the connected credit card over trailing complete months (up to 3)
  const trailing3 = listCompleteCalendarMonths(3, asOfDate);
  const windowStart = `${trailing3[0]}-01`;
  const windowEnd = lastDayOfMonth(trailing3[trailing3.length - 1]);

  // Determine how many complete months in this 3-month window have ledger data for THIS credit card account
  const earliestRow = db.get<{ min_ym: string | null }>(
    `SELECT MIN(substr(t.booking_date, 1, 7)) AS min_ym
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     WHERE t.account_id = ?
       AND a.entity_id = ?
       AND a.hidden = 0
       AND a.account_type IN ('card', 'loan')
       AND t.status = 'booked'`,
    [debt.linked_liability_account_id, debt.entity_id]
  );
  const earliestYm = earliestRow?.min_ym;
  const activeMonthsCount = earliestYm
    ? Math.max(1, trailing3.filter((m) => m >= earliestYm).length)
    : 3;

  const cardDebits = db.all<{
    id: string;
    booking_date: string;
    amount_base: number;
    merchant_key: string | null;
    currency: string;
  }>(
    `SELECT t.id, t.booking_date, ABS(t.amount_base) AS amount_base, t.merchant_key, t.currency
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     WHERE t.account_id = ?
       AND a.entity_id = ?
       AND a.hidden = 0
       AND a.account_type IN ('card', 'loan')
       AND t.status = 'booked'
       AND t.amount < 0
       AND t.is_internal_transfer = 0
       AND t.is_one_off = 0
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?`,
    [debt.linked_liability_account_id, debt.entity_id, windowStart, windowEnd]
  );

  // Net retail refunds posted on this card against the included non-one-off card debits
  const cardRefunds = computeRefundAttribution(db, {
    dateFrom: windowStart,
    dateTo: windowEnd,
    entity: debt.entity_id,
  });
  const cardTxIds = new Set(cardDebits.map((d) => d.id));
  const grossSpend = cardDebits.reduce((s, d) => s + d.amount_base, 0);
  const refundOffset = cardRefunds.matches
    .filter((m) => m.matchedDebitId && cardTxIds.has(m.matchedDebitId))
    .reduce((s, m) => s + m.appliedOffsetBase, 0);
  const netCardSpend = Math.max(0, grossSpend - refundOffset);

  const avgNewCardSpendBase = round2(netCardSpend / activeMonthsCount);
  const coveredByCardSpendBase = round2(Math.min(monthlyPaymentBase, avgNewCardSpendBase));
  const incrementalDebtPaydownBase = round2(Math.max(0, monthlyPaymentBase - avgNewCardSpendBase));

  return {
    monthlyPaymentBase,
    avgNewCardSpendBase,
    coveredByCardSpendBase,
    incrementalDebtPaydownBase,
  };
}

export interface DebtViewItem {
  id: string;
  entityId: string;
  entityName: string;
  entityKind: "personal" | "business";
  lender: string;
  debtType: DebtType;
  originalAmount: number;
  balanceLeft: number;
  balanceLeftBase: number;
  currency: string;
  interestRateApr: number;
  rateType: DebtRateType;
  monthlyPayment: number | null;
  monthlyPaymentBase: number;
  coveredByCardSpendBase: number;
  incrementalDebtPaydownBase: number;
  dueDay: number | null;
  accountId: string | null;
  accountAlias: string | null;
  linkedLiabilityAccountId: string | null;
  linkedLiabilityAccountAlias: string | null;
  startDate: string | null;
  endDate: string | null;
  balanceAsOfDate: string;
  status: "active" | "paid_off";
  priority: DebtPriority;
  notes: string | null;
  paymentsRecorded: number;
  lastPaymentDate: string | null;
  amortization: DebtAmortizationResult;
}

/**
 * Lists all debts with amortization projections (payments left, interest remaining,
 * expected payoff date) plus aggregated totals in `baseCurrency`. Strictly read-only.
 */
export function listDebts(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; includePaidOff?: boolean; includeHidden?: boolean; asOfDate?: string } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();

  const conds: string[] = [];
  const params: SQLInputValue[] = [];
  if (!options.includeHidden) {
    conds.push(`(d.account_id IS NULL OR a.hidden = 0)`);
    conds.push(`(d.linked_liability_account_id IS NULL OR la.hidden = 0)`);
  }
  if (scope.sql) {
    conds.push(scope.sql);
    params.push(...scope.params);
  }
  if (!options.includePaidOff) {
    conds.push(`d.status = 'active'`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";

  const rows = db.all<
    DebtRow & {
      entity_name: string;
      entity_kind: "personal" | "business";
      account_alias: string | null;
      linked_liability_alias: string | null;
      payments_recorded: number;
      last_payment_date: string | null;
    }
  >(
    `SELECT d.*, e.name AS entity_name, e.kind AS entity_kind,
            a.alias AS account_alias,
            la.alias AS linked_liability_alias,
            (SELECT COUNT(*) FROM debt_payments dp WHERE dp.debt_id = d.id) AS payments_recorded,
            (SELECT MAX(dp.payment_date) FROM debt_payments dp WHERE dp.debt_id = d.id) AS last_payment_date
     FROM debts d
     JOIN entities e ON e.id = d.entity_id
     LEFT JOIN accounts a ON a.id = d.account_id
     LEFT JOIN accounts la ON la.id = d.linked_liability_account_id
     ${where}
     ORDER BY
       CASE d.status WHEN 'active' THEN 0 ELSE 1 END ASC,
       d.balance_left DESC`,
    params
  );

  const debts: DebtViewItem[] = rows.map((r) => {
    const balConv = convertWithRate(fx, r.balance_left, r.currency, baseCurrency, asOfDate);
    const balanceLeftBase = round2(balConv?.amount ?? 0);
    const inc = computeDebtIncrementalMonthlyBase(db, fx, baseCurrency, r, asOfDate);
    const amortization = computeDebtAmortization({
      balanceLeft: r.balance_left,
      interestRateApr: r.interest_rate_apr,
      monthlyPayment: r.monthly_payment,
      dueDay: r.due_day,
      endDate: r.end_date,
      asOfDate,
    });

    return {
      id: r.id,
      entityId: r.entity_id,
      entityName: r.entity_name,
      entityKind: r.entity_kind,
      lender: redactSensitivePatterns(r.lender) ?? r.lender,
      debtType: r.debt_type,
      originalAmount: round2(r.original_amount),
      balanceLeft: round2(r.balance_left),
      balanceLeftBase,
      currency: r.currency,
      interestRateApr: r.interest_rate_apr,
      rateType: r.rate_type,
      monthlyPayment: r.monthly_payment !== null ? round2(r.monthly_payment) : null,
      monthlyPaymentBase: inc.monthlyPaymentBase,
      coveredByCardSpendBase: inc.coveredByCardSpendBase,
      incrementalDebtPaydownBase: inc.incrementalDebtPaydownBase,
      dueDay: r.due_day,
      accountId: r.account_id,
      accountAlias: r.account_alias,
      linkedLiabilityAccountId: r.linked_liability_account_id,
      linkedLiabilityAccountAlias: r.linked_liability_alias,
      startDate: r.start_date,
      endDate: r.end_date,
      balanceAsOfDate: r.balance_as_of_date,
      status: r.status,
      priority: r.priority,
      notes: r.notes ? redactSensitivePatterns(sanitizeBankText(r.notes, 400)) : null,
      paymentsRecorded: r.payments_recorded,
      lastPaymentDate: r.last_payment_date,
      amortization,
    };
  });

  const active = debts.filter((d) => d.status === "active");
  const totalOwedBase = round2(active.reduce((s, d) => s + d.balanceLeftBase, 0));
  const totalGrossMonthlyBase = round2(active.reduce((s, d) => s + d.monthlyPaymentBase, 0));
  const totalIncrementalMonthlyBase = round2(
    active.reduce((s, d) => s + d.incrementalDebtPaydownBase, 0)
  );
  const totalCoveredByCardSpendBase = round2(
    active.reduce((s, d) => s + d.coveredByCardSpendBase, 0)
  );
  const totalInterestRemainingBase = round2(
    active.reduce((s, d) => {
      if (d.amortization.interestRemaining === null) return s;
      const conv = convertWithRate(fx, d.amortization.interestRemaining, d.currency, baseCurrency, asOfDate);
      return s + (conv?.amount ?? 0);
    }, 0)
  );

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    asOfDate,
    activeCount: active.length,
    totalCount: debts.length,
    totalOwedBase,
    totalMonthlyRepaymentsGrossBase: totalGrossMonthlyBase,
    totalMonthlyRepaymentsIncrementalBase: totalIncrementalMonthlyBase,
    totalCoveredByCardSpendBase,
    totalInterestRemainingBase,
    debts,
  };
}

/**
 * Unified, zero-overlap monthly outgoings in `baseCurrency`:
 *   1. Active subscriptions (monthly equivalent)
 *   2. Active debts (`incrementalDebtPaydownBase` — preventing connected CC double-count)
 *   3. Residual fixed bills (Housing / Utilities / Rent / Insurance / Childcare 3-complete-month avg,
 *      strictly excluding `subscription_transactions` & `debt_payments` & one-offs, netted for refunds)
 * Strictly read-only.
 */
export function getMonthlyOutgoings(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();

  const subsRes = listSubscriptions(db, fx, baseCurrency, {
    status: "active",
    entity: options.entity,
    asOfDate,
  });
  const subscriptionsMonthlyBase = round2(
    subsRes.subscriptions.reduce((s, sub) => s + sub.monthlyEquivalentBase, 0)
  );

  const debtsRes = listDebts(db, fx, baseCurrency, {
    entity: options.entity,
    includePaidOff: false,
    asOfDate,
  });

  // Residual fixed-bill categories over last 3 complete calendar months
  const trailing3 = listCompleteCalendarMonths(3, asOfDate);
  const windowStart = `${trailing3[0]}-01`;
  const windowEnd = lastDayOfMonth(trailing3[trailing3.length - 1]);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";

  const earliestRow = db.get<{ min_ym: string | null }>(
    `SELECT MIN(substr(t.booking_date, 1, 7)) AS min_ym
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0 AND t.status = 'booked'${scopeClause}`,
    scope.params
  );
  const earliestYm = earliestRow?.min_ym;
  const activeMonthCount = earliestYm
    ? Math.max(1, trailing3.filter((m) => m >= earliestYm).length)
    : 3;

  const refunds = computeRefundAttribution(db, {
    dateFrom: windowStart,
    dateTo: windowEnd,
    entity: options.entity,
  });

  // Load active debts + active subscription merchant keys to prevent historical unlinked double-counts
  const activeDebtRows = db.all<DebtRow>(
    `SELECT d.*
     FROM debts d
     JOIN entities e ON e.id = d.entity_id
     LEFT JOIN accounts a1 ON a1.id = d.account_id
     LEFT JOIN accounts a2 ON a2.id = d.linked_liability_account_id
     WHERE d.status = 'active'
       AND d.balance_left > 0
       AND (d.account_id IS NULL OR a1.hidden = 0)
       AND (d.linked_liability_account_id IS NULL OR a2.hidden = 0)${scopeClause}`,
    scope.params
  );
  const activeSubMerchantKeys = new Set(
    subsRes.subscriptions
      .filter((s) => s.merchantKey)
      .map((s) => `${s.entityId}||${s.merchantKey.toLowerCase()}`)
  );

  const lineRows = db.all<{
    transaction_id: string;
    entity_id: string;
    account_id: string;
    category: string;
    ym: string;
    amount: number;
    currency: string;
    amount_base: number;
    merchant_name: string | null;
    cleaned_merchant: string | null;
    merchant_key: string | null;
    description: string | null;
  }>(
    `SELECT t.transaction_id, a.entity_id, t.account_id, TRIM(t.category) AS category,
            substr(t.booking_date, 1, 7) AS ym,
            t.amount, t.currency, ABS(t.amount_base) AS amount_base,
            t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.status = 'booked'
       AND t.is_internal_transfer = 0
       AND t.is_one_off = 0
       AND t.amount < 0
       AND t.amount_base IS NOT NULL
       AND t.category IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?
       AND NOT EXISTS (SELECT 1 FROM subscription_transactions st WHERE st.transaction_id = t.transaction_id)
       AND NOT EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id = t.transaction_id)${scopeClause}`,
    [windowStart, windowEnd, ...scope.params]
  );

  const includedTxIds = new Set<string>();
  const displayCatByLower = new Map<string, string>();
  const grossByCatLower = new Map<string, number>();

  for (const row of lineRows) {
    const lower = row.category.toLowerCase();
    if (!FIXED_BILL_CATEGORIES.has(lower)) continue;

    // Skip unlinked historical charges that clearly belong to an active manual/unlinked subscription
    if (
      row.merchant_key &&
      activeSubMerchantKeys.has(`${row.entity_id}||${row.merchant_key.toLowerCase()}`)
    ) {
      continue;
    }

    // Skip unlinked historical repayments (pre-balance_as_of_date) that clearly match an active debt
    const matchesTrackedDebt = activeDebtRows.some((d) => {
      if (d.entity_id !== row.entity_id) return false;
      if (d.account_id && d.account_id !== row.account_id) return false;
      if (!lenderMatchesTransaction(d, row)) return false;
      if (d.monthly_payment && d.monthly_payment > 0) {
        const conv = convertWithRate(fx, Math.abs(row.amount), row.currency, d.currency, `${row.ym}-15`);
        if (!conv) return false;
        return Math.abs(conv.amount - d.monthly_payment) / d.monthly_payment <= 0.25;
      }
      return true;
    });
    if (matchesTrackedDebt) continue;

    includedTxIds.add(row.transaction_id);
    if (!displayCatByLower.has(lower)) displayCatByLower.set(lower, row.category);
    grossByCatLower.set(lower, (grossByCatLower.get(lower) ?? 0) + row.amount_base);
  }

  // Only subtract refunds attributed to the debits we actually included in otherFixedBills
  const refundByCatLower = new Map<string, number>();
  for (const m of refunds.matches) {
    if (!m.matchedDebitId || !includedTxIds.has(m.matchedDebitId)) continue;
    const catLower = m.attributedCategory.trim().toLowerCase();
    if (!FIXED_BILL_CATEGORIES.has(catLower)) continue;
    refundByCatLower.set(catLower, (refundByCatLower.get(catLower) ?? 0) + m.appliedOffsetBase);
  }

  const otherFixedBills = [...grossByCatLower.entries()]
    .map(([lower, gross3m]) => {
      const net3m = Math.max(0, gross3m - (refundByCatLower.get(lower) ?? 0));
      return {
        category: displayCatByLower.get(lower) ?? lower,
        monthlyAverageBase: round2(net3m / activeMonthCount),
      };
    })
    .filter((b) => b.monthlyAverageBase > 0)
    .sort((a, b) => b.monthlyAverageBase - a.monthlyAverageBase);

  const otherRecurringBillsBase = round2(
    otherFixedBills.reduce((s, b) => s + b.monthlyAverageBase, 0)
  );

  const totalMonthlyOutgoingsBase = round2(
    subscriptionsMonthlyBase +
      debtsRes.totalMonthlyRepaymentsIncrementalBase +
      otherRecurringBillsBase
  );

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    asOfDate,
    totalMonthlyOutgoingsBase,
    breakdown: {
      subscriptions: {
        count: subsRes.subscriptions.length,
        monthlyBase: subscriptionsMonthlyBase,
      },
      debts: {
        count: debtsRes.activeCount,
        monthlyIncrementalBase: debtsRes.totalMonthlyRepaymentsIncrementalBase,
        monthlyGrossBase: debtsRes.totalMonthlyRepaymentsGrossBase,
        coveredByCardSpendBase: debtsRes.totalCoveredByCardSpendBase,
      },
      otherFixedBills: {
        monthsAveraged: activeMonthCount,
        monthlyBase: otherRecurringBillsBase,
        categories: otherFixedBills,
      },
    },
  };
}
