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
import {
  addDaysIso,
  addMonthsIso,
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

export type DebtType = "loan" | "leasing" | "credit_card" | "bnpl" | "person";
export type DebtRateType = "fixed" | "variable";
export type DebtPriority = "essential" | "important" | "nice_to_have";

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
  const anchorDay = params.dueDay ?? Number(asOfDate.split("-")[2]);
  const payoffDate = capped ? null : addMonthsIso(asOfDate, months, anchorDay);

  return {
    paymentsLeft: months,
    interestRemaining: round2(totalInterest),
    expectedPayoffDate: payoffDate,
    negativeAmortization: false,
    flexibleSchedule: false,
    warning: capped ? "Payoff exceeds 50 years at the current monthly payment." : null,
  };
}

function validateLiabilityLink(
  db: BankDatabase,
  linkedLiabilityAccountId: string | null | undefined,
  entityId: string
): AccountRow | null {
  if (!linkedLiabilityAccountId) return null;
  const acc = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [
    linkedLiabilityAccountId,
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
  const lender = sanitizeBankText(input.lender, 120);
  if (!lender) throw new Error("Lender name is required.");
  if (!Number.isFinite(input.balanceLeft) || input.balanceLeft < 0) {
    throw new Error("balanceLeft must be a non-negative number.");
  }

  const originalAmount = input.originalAmount ?? input.balanceLeft;
  if (!Number.isFinite(originalAmount) || originalAmount <= 0) {
    throw new Error("originalAmount must be a positive number.");
  }

  const apr = input.interestRateApr ?? 0;
  if (!Number.isFinite(apr) || apr < 0 || apr > 200) {
    throw new Error("interestRateApr must be between 0 and 200.");
  }

  const monthlyPayment =
    input.monthlyPayment === undefined || input.monthlyPayment === null
      ? null
      : round2(input.monthlyPayment);
  if (monthlyPayment !== null && (!Number.isFinite(monthlyPayment) || monthlyPayment <= 0)) {
    throw new Error("monthlyPayment must be positive or null.");
  }

  const dueDay =
    input.dueDay === undefined || input.dueDay === null ? null : Math.round(input.dueDay);
  if (dueDay !== null && (dueDay < 1 || dueDay > 31)) {
    throw new Error("dueDay must be an integer between 1 and 31, or null.");
  }

  if (input.startDate && !isValidIsoDate(input.startDate)) {
    throw new Error("startDate must be a valid YYYY-MM-DD date.");
  }
  if (input.endDate && !isValidIsoDate(input.endDate)) {
    throw new Error("endDate must be a valid YYYY-MM-DD date.");
  }

  let payingAcc: AccountRow | undefined;
  if (input.accountId) {
    payingAcc = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [input.accountId]);
    if (!payingAcc) throw new Error(`Paying account not found: ${input.accountId}`);
  }

  const entityId = input.entityId ?? payingAcc?.entity_id ?? DEFAULT_ENTITY_ID;
  const linkedLiability = validateLiabilityLink(db, input.linkedLiabilityAccountId, entityId);

  const currency = (
    input.currency?.trim() ||
    linkedLiability?.currency ||
    payingAcc?.currency ||
    baseCurrency
  ).toUpperCase();

  const asOfDate =
    input.asOfDate && isValidIsoDate(input.asOfDate) ? input.asOfDate : formatLocalDate();
  const balanceAsOfDate =
    input.balanceAsOfDate && isValidIsoDate(input.balanceAsOfDate)
      ? input.balanceAsOfDate
      : asOfDate;

  const norm = normalizeMerchant(lender);
  const lenderKey = norm.merchantKey || fold(lender).replace(/[^a-z0-9\s]/g, "").trim();
  const debtId = `debt_${crypto.randomBytes(6).toString("hex")}`;
  const now = db.nowIso();
  const status = input.balanceLeft <= 0.01 ? "paid_off" : "active";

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
      input.rateType ?? "fixed",
      monthlyPayment,
      dueDay,
      payingAcc?.id ?? null,
      linkedLiability?.id ?? null,
      input.startDate ?? null,
      input.endDate ?? null,
      balanceAsOfDate,
      status,
      input.priority ?? "essential",
      input.notes?.trim() ? sanitizeBankText(input.notes, 400) : null,
      now,
      now,
    ]
  );

  // Immediately match any post-balanceAsOfDate repayments already in the ledger
  matchDebtPayments(db, fx, { asOfDate });

  const listed = listDebts(db, fx, baseCurrency, { includePaidOff: true, asOfDate });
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
  const existing = db.get<DebtRow>(`SELECT * FROM debts WHERE id = ?`, [input.id]);
  if (!existing) throw new Error(`Debt not found: ${input.id}`);
  if (!Number.isFinite(input.balanceLeft) || input.balanceLeft < 0) {
    throw new Error("balanceLeft must be a non-negative number.");
  }

  const effectiveDate =
    input.asOfDate && isValidIsoDate(input.asOfDate) ? input.asOfDate : formatLocalDate();
  const nextStatus = input.balanceLeft <= 0.01 ? "paid_off" : "active";
  const now = db.nowIso();

  db.transaction(() => {
    db.run(
      `UPDATE debts
       SET balance_left = ?, balance_as_of_date = ?, status = ?,
           notes = COALESCE(?, notes), updated_at = ?
       WHERE id = ?`,
      [
        round2(input.balanceLeft),
        effectiveDate,
        nextStatus,
        input.notes !== undefined ? (input.notes ? sanitizeBankText(input.notes, 400) : null) : null,
        now,
        existing.id,
      ]
    );
    if (nextStatus === "paid_off") {
      resolveAlertsByRelated(db, "debt", existing.id);
    }
  });

  const listed = listDebts(db, fx, baseCurrency, { includePaidOff: true, asOfDate: effectiveDate });
  return listed.debts.find((d) => d.id === existing.id)!;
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
  const existing = db.get<DebtRow>(`SELECT * FROM debts WHERE id = ?`, [id]);
  if (!existing) throw new Error(`Debt not found: ${id}`);

  let nextEntityId = existing.entity_id;
  if (patch.entity !== undefined) {
    const resolved = resolveEntity(db, patch.entity);
    if (!resolved) throw new Error(`Entity not found: ${patch.entity}`);
    nextEntityId = resolved.id;
  }

  const nextLinkedId =
    patch.linkedLiabilityAccountId !== undefined
      ? patch.linkedLiabilityAccountId
      : existing.linked_liability_account_id;
  validateLiabilityLink(db, nextLinkedId, nextEntityId);

  if (patch.accountId) {
    const acc = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [patch.accountId]);
    if (!acc) throw new Error(`Account not found: ${patch.accountId}`);
  }

  const nextLender = patch.lender?.trim()
    ? (sanitizeBankText(patch.lender, 120) ?? existing.lender)
    : existing.lender;
  const nextLenderKey =
    patch.lender !== undefined
      ? normalizeMerchant(nextLender).merchantKey || fold(nextLender).replace(/[^a-z0-9\s]/g, "").trim()
      : existing.lender_key;

  const nextMonthly =
    patch.monthlyPayment !== undefined ? patch.monthlyPayment : existing.monthly_payment;
  if (nextMonthly !== null && (!Number.isFinite(nextMonthly) || nextMonthly <= 0)) {
    throw new Error("monthlyPayment must be positive or null.");
  }
  const nextDueDay = patch.dueDay !== undefined ? patch.dueDay : existing.due_day;
  if (nextDueDay !== null && (nextDueDay < 1 || nextDueDay > 31)) {
    throw new Error("dueDay must be between 1 and 31, or null.");
  }

  const now = db.nowIso();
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
      nextDueDay !== null ? Math.round(nextDueDay) : null,
      patch.accountId !== undefined ? patch.accountId : existing.account_id,
      nextLinkedId ?? null,
      patch.startDate !== undefined ? patch.startDate : existing.start_date,
      patch.endDate !== undefined ? patch.endDate : existing.end_date,
      patch.status ?? existing.status,
      patch.priority ?? existing.priority,
      patch.notes !== undefined
        ? (patch.notes?.trim() ? sanitizeBankText(patch.notes, 400) : null)
        : existing.notes,
      now,
      existing.id,
    ]
  );

  if (patch.status === "paid_off") {
    resolveAlertsByRelated(db, "debt", existing.id);
  }

  const listed = listDebts(db, fx, baseCurrency, { includePaidOff: true });
  return listed.debts.find((d) => d.id === existing.id)!;
}

export function deleteDebt(db: BankDatabase, id: string) {
  const existing = db.get<DebtRow>(`SELECT * FROM debts WHERE id = ?`, [id]);
  if (!existing) throw new Error(`Debt not found: ${id}`);
  db.transaction(() => {
    resolveAlertsByRelated(db, "debt", existing.id);
    db.run(`DELETE FROM debts WHERE id = ?`, [existing.id]);
  });
  return { deleted: true, id: existing.id, lender: existing.lender };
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

  if (lenderKey.length >= 4 && txBlob.includes(lenderKey)) return true;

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

  // Every meaningful token (len >= 2) from lender_key must appear in the transaction blob
  const lenderTokens = lenderKey
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !["srl", "sa", "ltd", "inc", "ifn"].includes(t));
  if (lenderTokens.length > 0) {
    const txWordSet = new Set(txBlob.split(/\s+/).filter(Boolean));
    if (lenderTokens.every((tok) => txWordSet.has(tok) || (tok.length >= 4 && txBlob.includes(tok)))) {
      return true;
    }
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
  options: { asOfDate?: string } = {}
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

  const activeDebts = db.all<DebtRow>(
    `SELECT * FROM debts WHERE status = 'active' AND balance_left > 0 ORDER BY created_at ASC`
  );
  if (activeDebts.length === 0) return stats;

  db.transaction(() => {
    const claimedTxIds = new Set<string>(
      db.all<{ transaction_id: string }>(`SELECT transaction_id FROM debt_payments`).map(
        (r) => r.transaction_id
      )
    );

    for (const debt of activeDebts) {
      let currentBalance = debt.balance_left;
      const monthlyRate = Math.max(0, debt.interest_rate_apr) / 100 / 12;

      interface CandidatePaymentTx {
        id: string;
        transfer_pair_id: string | null;
        booking_date: string;
        amount: number;
        currency: string;
        merchant_name: string | null;
        cleaned_merchant: string | null;
        merchant_key: string | null;
        description: string | null;
      }

      let candidates: CandidatePaymentTx[] = [];

      if (debt.linked_liability_account_id) {
        // Connected liability ('card' or negative-balance 'loan'):
        // Match checking->liability internal transfers landing on `linked_liability_account_id`
        const pairedTransfers = db.all<CandidatePaymentTx>(
          `SELECT t.id, t.transfer_pair_id, t.booking_date, t.amount, t.currency,
                  t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           JOIN transactions pair ON pair.id = t.transfer_pair_id
           WHERE a.hidden = 0
             AND a.entity_id = ?
             AND t.status = 'booked'
             AND t.amount < 0
             AND t.is_internal_transfer = 1
             AND pair.account_id = ?
             AND t.booking_date > ?
             ${debt.account_id ? "AND t.account_id = ?" : ""}
           ORDER BY t.booking_date ASC, t.id ASC`,
          debt.account_id
            ? [debt.entity_id, debt.linked_liability_account_id, debt.balance_as_of_date, debt.account_id]
            : [debt.entity_id, debt.linked_liability_account_id, debt.balance_as_of_date]
        );

        if (pairedTransfers.length > 0) {
          candidates = pairedTransfers;
        } else {
          // Fallback: direct repayment credit posted onto the connected liability account itself
          // (only when transfer_pair_id is NULL, so a paired checking->card transfer is never double-claimed)
          candidates = db.all<CandidatePaymentTx>(
            `SELECT t.id, t.transfer_pair_id, t.booking_date, t.amount, t.currency,
                    t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
             FROM transactions t
             JOIN accounts a ON a.id = t.account_id
             WHERE a.hidden = 0
               AND t.account_id = ?
               AND t.status = 'booked'
               AND t.amount > 0
               AND t.transfer_pair_id IS NULL
               AND t.booking_date > ?
               AND (t.is_internal_transfer = 1 OR LOWER(COALESCE(t.description, '')) LIKE '%payment%' OR LOWER(COALESCE(t.description, '')) LIKE '%rambursare%' OR LOWER(COALESCE(t.description, '')) LIKE '%plata%')
             ORDER BY t.booking_date ASC, t.id ASC`,
            [debt.linked_liability_account_id, debt.balance_as_of_date]
          );
        }
      } else {
        // External debt (checking account, funding pocket like Revolut Loan Pocket, or informal 'person')
        const conds: string[] = [
          `a.hidden = 0`,
          `a.entity_id = ?`,
          `t.status = 'booked'`,
          `t.amount < 0`,
          `t.is_internal_transfer = 0`,
          `t.booking_date > ?`,
        ];
        const params: SQLInputValue[] = [debt.entity_id, debt.balance_as_of_date];

        if (debt.account_id) {
          conds.push(`t.account_id = ?`);
          params.push(debt.account_id);
        }

        const rows = db.all<CandidatePaymentTx>(
          `SELECT t.id, t.transfer_pair_id, t.booking_date, t.amount, t.currency,
                  t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           WHERE ${conds.join(" AND ")}
           ORDER BY t.booking_date ASC, t.id ASC`,
          params
        );
        candidates = rows.filter((tx) => lenderMatchesTransaction(debt, tx));
      }

      for (const tx of candidates) {
        if (claimedTxIds.has(tx.id)) continue;
        if (tx.transfer_pair_id && claimedTxIds.has(tx.transfer_pair_id)) continue;
        if (currentBalance <= 0.01) break;

        const absNative = Math.abs(tx.amount);
        const conv = convertWithRate(fx, absNative, tx.currency, debt.currency, tx.booking_date);
        if (!conv) continue;

        const amountDebtCcy = conv.amount;
        const isFinalPayoff =
          Math.abs(amountDebtCcy - currentBalance) <= Math.max(5, currentBalance * 0.05);

        if (debt.monthly_payment !== null && debt.monthly_payment > 0) {
          const relDiff = Math.abs(amountDebtCcy - debt.monthly_payment) / debt.monthly_payment;
          // Allow ±20% (handles variable interest rates, FX swings) OR exact final payoff
          if (relDiff > 0.2 && !isFinalPayoff) continue;
        } else {
          // Informal/flexible debt: any positive repayment up to balance + 5%
          if (amountDebtCcy <= 0 || amountDebtCcy > currentBalance * 1.05 + 1) continue;
        }

        // Compute principal vs interest split
        const accruedInterest = monthlyRate > 0 ? round2(currentBalance * monthlyRate) : 0;
        const interestPortion = round2(Math.min(amountDebtCcy, accruedInterest));
        const principalPortion = round2(Math.max(0, amountDebtCcy - interestPortion));
        const balanceAfter = round2(Math.max(0, currentBalance - principalPortion));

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
            conv.rate,
            principalPortion,
            interestPortion,
            balanceAfter,
            now,
          ]
        );
        claimedTxIds.add(tx.id);
        currentBalance = balanceAfter;

        const nextStatus = currentBalance <= 0.01 ? "paid_off" : "active";
        db.run(
          `UPDATE debts SET balance_left = ?, status = ?, updated_at = ? WHERE id = ?`,
          [currentBalance, nextStatus, now, debt.id]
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
                ? ` (${absNative.toFixed(2)} ${tx.currency.toUpperCase()} at FX ${conv.rate.toFixed(4)})`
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

        // Auto-resolve any open missed-payment alerts on this debt!
        const resolvedCount = resolveAlertsByRelated(db, "debt", debt.id, "debt_missed_payment");
        stats.missedAlertsResolved += resolvedCount;
      }

      // Evaluate missed/late payment if fixed schedule and still active
      if (
        currentBalance > 0.01 &&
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
            if (resolveAlertByDedupKey(db, dedupKey)) {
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

  // Determine how many complete months in this 3-month window have ledger data for this entity
  const earliestRow = db.get<{ min_ym: string | null }>(
    `SELECT MIN(substr(t.booking_date, 1, 7)) AS min_ym
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     WHERE a.entity_id = ? AND a.hidden = 0 AND t.status = 'booked'`,
    [debt.entity_id]
  );
  const earliestYm = earliestRow?.min_ym;
  const activeMonthsCount = earliestYm
    ? Math.max(1, trailing3.filter((m) => m >= earliestYm).length)
    : 3;

  const cardSpendRow = db.get<{ total_spend: number }>(
    `SELECT COALESCE(SUM(ABS(t.amount_base)), 0) AS total_spend
     FROM transactions t
     WHERE t.account_id = ?
       AND t.status = 'booked'
       AND t.amount < 0
       AND t.is_internal_transfer = 0
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?`,
    [debt.linked_liability_account_id, windowStart, windowEnd]
  );

  const avgNewCardSpendBase = round2((cardSpendRow?.total_spend ?? 0) / activeMonthsCount);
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
  options: { entity?: string; includePaidOff?: boolean; asOfDate?: string } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();

  const conds: string[] = [];
  const params: SQLInputValue[] = [];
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
      notes: r.notes,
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

  const billRows = db.all<{
    category: string;
    ym: string;
    spent_base: number;
  }>(
    `SELECT t.category, substr(t.booking_date, 1, 7) AS ym,
            COALESCE(SUM(ABS(t.amount_base)), 0) AS spent_base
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
       AND NOT EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id = t.transaction_id)${scopeClause}
     GROUP BY t.category, substr(t.booking_date, 1, 7)`,
    [windowStart, windowEnd, ...scope.params]
  );

  const byCatTotal = new Map<string, number>();
  for (const row of billRows) {
    const lower = row.category.trim().toLowerCase();
    if (!FIXED_BILL_CATEGORIES.has(lower)) continue;
    const refundOffset = refunds.offsetByMonthCategory.get(`${row.ym}||${lower}`) ?? 0;
    const net = Math.max(0, row.spent_base - refundOffset);
    byCatTotal.set(row.category, (byCatTotal.get(row.category) ?? 0) + net);
  }

  const otherFixedBills = [...byCatTotal.entries()]
    .map(([category, total3m]) => ({
      category,
      monthlyAverageBase: round2(total3m / activeMonthCount),
    }))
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
