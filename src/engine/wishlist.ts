import crypto from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import type { BankDatabase, EntitySettingsRow, WishItemRow } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import {
  redactSensitivePatterns,
  sanitizeBankText,
  UNTRUSTED_BANK_DATA_WARNING,
} from "../security/sanitize.js";
import {
  addDaysIso,
  addMonthsIso,
  calendarDaysBetween,
  daysInYearMonth,
  expandOccurrencesInWindow,
  formatLocalDate,
  isValidIsoDate,
  lastDayOfMonth,
  listCompleteCalendarMonths,
} from "../utils/dates.js";
import { resolveAlertsByRelated, upsertFinancialAlert } from "./alerts.js";
import { buildEntityScope, DEFAULT_ENTITY_ID } from "./entities.js";
import { getSpendingPatterns, type OneOffPaymentItem } from "./patterns.js";
import { incomeLines, monthlyIncomes } from "./income.js";
import { computeRefundAttribution } from "./refunds.js";
import { computeAnchorDay, listSubscriptions } from "./subscriptions.js";
import { computeAvailableBalances } from "./survival.js";
import {
  planningAccounts,
  planningAmount,
  planningOwners,
  setCardStatement,
  type CardStatementInput,
  type Decision,
  type PlanningIssue,
} from "./planning.js";

const FIXED_BILL_CATEGORIES = new Set([
  "housing",
  "utilities & telecom",
  "rent",
  "bills",
  "insurance",
  "childcare",
  "education",
]);

const GENERIC_WISH_TOKENS = new Set([
  "apple",
  "google",
  "amazon",
  "emag",
  "shop",
  "store",
  "online",
  "item",
  "purchase",
  "order",
  "gift",
  "plan",
  "subscription",
  "service",
  "card",
  "bank",
  "payment",
  "plata",
  "new",
  "pro",
  "max",
  "plus",
  "mini",
]);

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function getEntityPlanningSettings(db: BankDatabase, entityId: string): EntitySettingsRow | null {
  return db.get<EntitySettingsRow>(`SELECT * FROM entity_settings WHERE entity_id = ?`, [entityId]) ?? null;
}

export function configurePlanning(
  db: BankDatabase,
  input: {
    entityId?: string;
    safetyBufferAmount?: number;
    safetyBufferCurrency?: string;
    expectedPaydayDay?: number | null;
    cardStatement?: CardStatementInput;
    accountCashOverrides?: Array<{ accountId: string; includeInAvailableCash: boolean | null }>;
  },
  recalculate?: { fx: FxRateService; baseCurrency: string }
) {
  const entityId = input.entityId ?? DEFAULT_ENTITY_ID;
  const now = db.nowIso();

  if (
    input.safetyBufferAmount !== undefined &&
    (!Number.isFinite(input.safetyBufferAmount) || input.safetyBufferAmount < 0)
  ) {
    throw new Error("safetyBufferAmount must be >= 0.");
  }
  if (
    input.expectedPaydayDay !== undefined &&
    input.expectedPaydayDay !== null &&
    (!Number.isInteger(input.expectedPaydayDay) ||
      input.expectedPaydayDay < 1 ||
      input.expectedPaydayDay > 31)
  ) {
    throw new Error("expectedPaydayDay must be an integer between 1 and 31, or null.");
  }

  db.transaction(() => {
    const existing = getEntityPlanningSettings(db, entityId);
    const nextBufAmt =
      input.safetyBufferAmount !== undefined
        ? round2(input.safetyBufferAmount)
        : (existing?.safety_buffer_amount ?? 0);
    const nextBufCcy = (
      input.safetyBufferCurrency?.trim() ||
      existing?.safety_buffer_currency ||
      "RON"
    ).toUpperCase();
    const nextPayday =
      input.expectedPaydayDay !== undefined
        ? input.expectedPaydayDay
        : (existing?.expected_payday_day ?? null);

    db.run(
      `INSERT INTO entity_settings (
        entity_id, safety_buffer_amount, safety_buffer_currency, expected_payday_day,
        cash_wallet_enabled, last_briefing_at, updated_at
      ) VALUES (?, ?, ?, ?, COALESCE(?, 0), ?, ?)
      ON CONFLICT(entity_id) DO UPDATE SET
        safety_buffer_amount = excluded.safety_buffer_amount,
        safety_buffer_currency = excluded.safety_buffer_currency,
        expected_payday_day = excluded.expected_payday_day,
        updated_at = excluded.updated_at`,
      [
        entityId,
        nextBufAmt,
        nextBufCcy,
        nextPayday,
        existing?.cash_wallet_enabled ?? 0,
        existing?.last_briefing_at ?? null,
        now,
      ]
    );

    if (input.cardStatement) setCardStatement(db, entityId, input.cardStatement);
    if (input.accountCashOverrides) {
      for (const ov of input.accountCashOverrides) {
        const val = ov.includeInAvailableCash === null ? null : ov.includeInAvailableCash ? 1 : 0;
        const change = db.run(
          `UPDATE accounts SET include_in_available_cash = ?, updated_at = ? WHERE id = ? AND entity_id = ?`,
          [val, now, ov.accountId, entityId]
        );
        if (!change.changes) throw new Error("Choose an account in the selected entity.");
      }
    }
    if (
      recalculate &&
      db.get("SELECT 1 FROM wish_items WHERE entity_id=? AND status IN ('saving','affordable')", [entityId])
    ) {
      evaluateWishlist(db, recalculate.fx, recalculate.baseCurrency, {
        entity: "id:" + entityId,
        asOfDate: formatLocalDate(new Date(now)),
        persist: true,
      });
    }
  });

  return getEntityPlanningSettings(db, entityId)!;
}

export function addWish(
  db: BankDatabase,
  input: {
    name: string;
    price: number;
    currency: string;
    priority?: number;
    targetDate?: string | null;
    link?: string | null;
    note?: string | null;
    entityId?: string;
  }
) {
  const name = sanitizeBankText(input.name, 140);
  if (!name) throw new Error("Wish item name is required.");
  if (!Number.isFinite(input.price) || input.price <= 0) {
    throw new Error("Wish item price must be a positive number.");
  }
  if (input.targetDate && !isValidIsoDate(input.targetDate)) {
    throw new Error("targetDate must be a valid YYYY-MM-DD date.");
  }
  const priority =
    input.priority !== undefined ? Math.max(1, Math.min(9999, Math.round(input.priority))) : 100;
  const entityId = input.entityId ?? DEFAULT_ENTITY_ID;
  const currency = input.currency.trim().toUpperCase();
  const id = `wish_${crypto.randomBytes(6).toString("hex")}`;
  const nameKey = fold(name)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const now = db.nowIso();

  db.run(
    `INSERT INTO wish_items (
      id, entity_id, name, name_key, price, currency, priority, target_date,
      link, note, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'saving', ?, ?)`,
    [
      id,
      entityId,
      name,
      nameKey,
      round2(input.price),
      currency,
      priority,
      input.targetDate ?? null,
      input.link?.trim() ? input.link.trim().slice(0, 500) : null,
      input.note?.trim() ? sanitizeBankText(input.note, 400) : null,
      now,
      now,
    ]
  );

  return db.get<WishItemRow>(`SELECT * FROM wish_items WHERE id = ?`, [id])!;
}

export function updateWish(
  db: BankDatabase,
  id: string,
  patch: {
    name?: string;
    price?: number;
    currency?: string;
    priority?: number;
    targetDate?: string | null;
    link?: string | null;
    note?: string | null;
    status?: "saving" | "affordable" | "bought" | "cancelled";
    boughtTransactionId?: string | null;
  }
) {
  const existing = db.get<WishItemRow>(`SELECT * FROM wish_items WHERE id = ?`, [id]);
  if (!existing) throw new Error(`Wish item not found: ${id}`);

  const nextName = patch.name?.trim()
    ? (sanitizeBankText(patch.name, 140) ?? existing.name)
    : existing.name;
  const nextNameKey =
    patch.name !== undefined
      ? fold(nextName)
          .replace(/[^a-z0-9\s]/g, " ")
          .replace(/\s+/g, " ")
          .trim()
      : existing.name_key;

  if (patch.price !== undefined && (!Number.isFinite(patch.price) || patch.price <= 0)) {
    throw new Error("Wish price must be positive.");
  }
  if (patch.targetDate && !isValidIsoDate(patch.targetDate)) {
    throw new Error("targetDate must be a valid YYYY-MM-DD date.");
  }

  const now = db.nowIso();
  const nextStatus = patch.status ?? existing.status;
  const boughtAt = nextStatus === "bought" ? (existing.bought_at ?? now) : existing.bought_at;

  db.transaction(() => {
    db.run(
      `UPDATE wish_items
       SET name = ?, name_key = ?, price = ?, currency = ?, priority = ?, target_date = ?,
           link = ?, note = ?, status = ?, bought_transaction_id = ?, bought_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextName,
        nextNameKey,
        patch.price !== undefined ? round2(patch.price) : existing.price,
        patch.currency ? patch.currency.trim().toUpperCase() : existing.currency,
        patch.priority !== undefined ? Math.round(patch.priority) : existing.priority,
        patch.targetDate !== undefined ? patch.targetDate : existing.target_date,
        patch.link !== undefined
          ? patch.link?.trim()
            ? patch.link.trim().slice(0, 500)
            : null
          : existing.link,
        patch.note !== undefined
          ? patch.note?.trim()
            ? sanitizeBankText(patch.note, 400)
            : null
          : existing.note,
        nextStatus,
        patch.boughtTransactionId !== undefined
          ? patch.boughtTransactionId
          : existing.bought_transaction_id,
        boughtAt,
        now,
        existing.id,
      ]
    );
    if (nextStatus === "bought" || nextStatus === "cancelled") {
      resolveAlertsByRelated(db, "wish", existing.id, undefined, existing.entity_id);
    }
  });

  return db.get<WishItemRow>(`SELECT * FROM wish_items WHERE id = ?`, [existing.id])!;
}

/**
 * Resolves the next expected income date strictly after `asOfDate`.
 */
export function estimateNextIncomeDate(
  db: BankDatabase,
  entity?: string,
  asOfDate: string = formatLocalDate()
): { nextIncomeDate: string; source: "configured_payday" | "inferred_income" | "default_next_month" } {
  const scope = buildEntityScope(db, entity);
  const settings = scope.entityId ? getEntityPlanningSettings(db, scope.entityId) : null;

  const nextDateForDay = (day: number): string => {
    const [y, m, d] = asOfDate.split("-").map(Number);
    const clampedThisMonth = Math.min(Math.max(1, day), daysInYearMonth(y, m));
    const thisMonthIso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(clampedThisMonth).padStart(2, "0")}`;
    if (thisMonthIso > asOfDate) return thisMonthIso;
    return addMonthsIso(thisMonthIso, 1, day);
  };

  if (settings?.expected_payday_day) {
    return {
      nextIncomeDate: nextDateForDay(settings.expected_payday_day),
      source: "configured_payday",
    };
  }

  const primary = monthlyIncomes(db, entity, asOfDate)[0];
  if (primary) {
    let nextIncomeDate = nextDateForDay(primary.day);
    if (nextIncomeDate.slice(0, 7) === primary.lastDate.slice(0, 7)) {
      nextIncomeDate = addMonthsIso(nextIncomeDate, 1, primary.day);
    }
    return { nextIncomeDate, source: "inferred_income" };
  }

  return {
    nextIncomeDate: nextDateForDay(1),
    source: "default_next_month",
  };
}

export function fixedBillKey(accountId: string, category: string, merchantKey: string | null) {
  return `${accountId}||${category.trim().toLowerCase()}||${(merchantKey || category).trim().toLowerCase()}`;
}

export interface UpcomingObligationItem {
  id: string;
  accountId: string | null;
  kind: "subscription" | "trial" | "debt" | "fixed_bill" | "card_statement";
  liabilityAccountId?: string | null;
  principalBase?: number | null;
  sourceAmount?: number;
  sourceCurrency?: string;
  name: string;
  dueDate: string;
  overdue: boolean;
  amountBase: number | null;
}

/**
 * Expands EVERY unpaid obligation inside `[asOfDate - 5d, nextExpectedIncomeDate]`:
 *   1. Active subscriptions & converting trials (multi-occurrence via `expandOccurrencesInWindow`)
 *   2. Active fixed-schedule debts (including overdue debts up to 5 days past due!)
 *   3. Non-subscription, non-debt fixed bills (Housing/Rent/Utilities/Insurance/Childcare)
 *      — never double-counting subscriptions that live in Utilities & Telecom!
 */
export function computeUpcomingObligationsBeforeIncome(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string; nextIncomeDate?: string; fixedBillIds?: Set<string> } = {}
): {
  windowStart: string;
  windowEnd: string;
  totalObligationsBase: number;
  items: UpcomingObligationItem[];
} {
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const windowStart = addDaysIso(asOfDate, -5);
  const windowEnd =
    options.nextIncomeDate && isValidIsoDate(options.nextIncomeDate)
      ? options.nextIncomeDate
      : estimateNextIncomeDate(db, options.entity, asOfDate).nextIncomeDate;

  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const items: UpcomingObligationItem[] = [];

  // 1. Active subscriptions & converting trials
  const subs = listSubscriptions(db, fx, baseCurrency, {
    status: "all",
    entity: options.entity,
    asOfDate,
  });

  for (const sub of subs.subscriptions) {
    if (sub.status !== "active" && sub.status !== "trial") continue;
    const rawStart =
      sub.status === "trial" ? (sub.trialEndDate ?? sub.nextExpectedDate) : sub.nextExpectedDate;
    if (!rawStart) continue;

    const histDates = db
      .all<{ charge_date: string }>(
        `SELECT charge_date FROM subscription_transactions WHERE subscription_id = ? ORDER BY charge_date ASC`,
        [sub.id]
      )
      .map((r) => r.charge_date);
    const anchorDay = histDates.length > 0 ? computeAnchorDay(histDates) : Number(rawStart.split("-")[2]);

    const occs = expandOccurrencesInWindow({
      windowStart,
      windowEnd,
      cadence: sub.cadence,
      startDate: rawStart,
      dueDay: sub.cadence === "weekly" ? undefined : anchorDay,
    });

    const amtNative = sub.status === "trial" ? (sub.trialPriceAfter ?? sub.amountNative) : sub.amountNative;
    const amtBase = planningAmount(fx, amtNative, sub.currency, baseCurrency, asOfDate);

    const paidLookbackDays = sub.cadence === "weekly" ? 3 : 7;
    for (let i = 0; i < occs.length; i++) {
      const dueDate = occs[i];
      // Skip if already paid in [dueDate - paidLookbackDays, asOfDate]
      // (3d for weekly so last week's charge 7d ago never falsely satisfies this week's renewal!)
      const paid = db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM subscription_transactions
         WHERE subscription_id = ? AND charge_date >= ? AND charge_date <= ?`,
        [sub.id, addDaysIso(dueDate, -paidLookbackDays), asOfDate]
      );
      if ((paid?.cnt ?? 0) > 0) continue;

      items.push({
        id: sub.id,
        accountId: sub.accountId,
        kind: sub.status === "trial" && i === 0 ? "trial" : "subscription",
        name: sub.merchant,
        dueDate,
        overdue: dueDate < asOfDate,
        sourceAmount: amtNative,
        sourceCurrency: sub.currency,
        amountBase: amtBase,
      });
    }
  }

  // 2. Active fixed-schedule debts (including up to 5 days overdue, excluding hidden accounts!)
  const debtRows = db.all<{
    id: string;
    lender: string;
    monthly_payment: number;
    currency: string;
    due_day: number;
    account_id: string | null;
    linked_liability_account_id: string | null;
    start_date: string | null;
    end_date: string | null;
    balance_left: number;
    interest_rate_apr: number;
  }>(
    `SELECT d.id, d.lender, d.monthly_payment, d.currency, d.due_day, d.account_id, d.linked_liability_account_id,
            d.start_date,d.end_date,d.balance_left,d.interest_rate_apr
     FROM debts d
     JOIN entities e ON e.id = d.entity_id
     LEFT JOIN accounts a ON a.id = d.account_id
     LEFT JOIN accounts la ON la.id = d.linked_liability_account_id
     WHERE d.status = 'active'
       AND d.balance_left > 0
       AND d.monthly_payment IS NOT NULL
       AND d.monthly_payment > 0
       AND d.due_day IS NOT NULL
       AND (d.account_id IS NULL OR (a.hidden = 0 AND a.entity_id=d.entity_id))
       AND (d.linked_liability_account_id IS NULL OR (la.hidden = 0 AND la.entity_id=d.entity_id))${scopeClause}`,
    scope.params
  );

  for (const d of debtRows) {
    const occs = expandOccurrencesInWindow({
      windowStart,
      windowEnd,
      dueDay: d.due_day,
    });
    let remaining = d.balance_left;
    for (const dueDate of occs) {
      if ((d.start_date && dueDate < d.start_date) || (d.end_date && dueDate > d.end_date)) continue;
      const paid = db.get<{ total: number }>(
        `SELECT COALESCE(SUM(amount_debt_currency),0) AS total FROM debt_payments
         WHERE debt_id = ? AND payment_date >= ? AND payment_date <= ?`,
        [d.id, addDaysIso(dueDate, -7), asOfDate]
      )!.total;
      // An installment covers accrued interest first. Only the residual
      // principal changes the balance on a linked liability account.
      const interest = Math.max(0, round2((remaining * d.interest_rate_apr) / 1200) - paid);
      const installment = round2(Math.min(remaining + interest, d.monthly_payment - paid));
      if (installment <= 0) continue;
      const principal = round2(installment - interest);
      remaining = Math.max(0, round2(remaining - principal));

      items.push({
        id: d.id,
        accountId: d.account_id,
        kind: "debt",
        liabilityAccountId: d.linked_liability_account_id,
        principalBase: planningAmount(fx, principal, d.currency, baseCurrency, asOfDate),
        sourceAmount: installment,
        sourceCurrency: d.currency,
        name: redactSensitivePatterns(d.lender) ?? d.lender,
        dueDate,
        overdue: dueDate < asOfDate,
        amountBase: planningAmount(fx, installment, d.currency, baseCurrency, asOfDate),
      });
    }
  }

  // 3. Non-sub, non-debt recurring fixed bills (Rent / Housing / Utilities / Insurance / Childcare)
  const lookbackStart = addMonthsIso(asOfDate, -4);
  const billRows = db.all<{
    transaction_id: string;
    account_id: string;
    booking_date: string;
    amount_base: number;
    category: string;
    merchant_key: string | null;
    cleaned_merchant: string | null;
    merchant_name: string | null;
  }>(
    `SELECT t.transaction_id, t.account_id, t.booking_date, t.amount_base, t.category,
            t.merchant_key, t.cleaned_merchant, t.merchant_name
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
     ORDER BY t.booking_date ASC`,
    [lookbackStart, asOfDate, ...scope.params]
  );

  const billGroups = new Map<
    string,
    Array<{
      date: string;
      accountId: string;
      ym: string;
      amountBase: number;
      label: string;
      category: string;
    }>
  >();

  for (const r of billRows) {
    if (!FIXED_BILL_CATEGORIES.has(r.category.trim().toLowerCase())) continue;
    const key = fixedBillKey(r.account_id, r.category, r.merchant_key);
    const list = billGroups.get(key) ?? [];
    list.push({
      date: r.booking_date,
      accountId: r.account_id,
      ym: r.booking_date.slice(0, 7),
      amountBase: Math.abs(r.amount_base),
      label: redactSensitivePatterns(r.cleaned_merchant ?? r.merchant_name ?? r.category) ?? r.category,
      category: r.category,
    });
    billGroups.set(key, list);
  }

  for (const [key, list] of billGroups.entries()) {
    const distinctMonths = new Set(list.map((x) => x.ym));
    if (distinctMonths.size < 2) continue;
    options.fixedBillIds?.add(key);

    const dates = list.map((x) => x.date);
    const dueDay = computeAnchorDay(dates);
    const amounts = list.map((x) => x.amountBase).sort((a, b) => a - b);
    const medAmt = round2(amounts[Math.floor(amounts.length / 2)]);
    const label = list[list.length - 1].label;

    const occs = expandOccurrencesInWindow({
      windowStart,
      windowEnd,
      dueDay,
    });

    for (const dueDate of occs) {
      // Skip if already paid within [dueDate - 7d, asOfDate]
      const alreadyPaid = list.some((x) => x.date >= addDaysIso(dueDate, -7) && x.date <= asOfDate);
      if (alreadyPaid) continue;

      items.push({
        id: `bill:${key}`,
        accountId: list[list.length - 1].accountId,
        kind: "fixed_bill",
        name: `${label} (${list[0].category})`,
        dueDate,
        overdue: dueDate < asOfDate,
        amountBase: medAmt,
      });
    }
  }

  items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (b.amountBase ?? 0) - (a.amountBase ?? 0));
  const totalObligationsBase = round2(items.reduce((s, i) => s + (i.amountBase ?? 0), 0));

  return {
    windowStart,
    windowEnd,
    totalObligationsBase,
    items,
  };
}

/**
 * Computes both raw and normalized 3-complete-month monthly surplus in `baseCurrency`,
 * applying cross-month refund netting and isolating M7 one-offs so a single laptop purchase
 * does not collapse the user's monthly savings projection.
 */
export function computeMonthlySurplus(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string } = {}
): {
  monthsAnalyzed: string[];
  avgMonthlyIncomeBase: number;
  avgMonthlyRawExpensesBase: number;
  avgMonthlyNormalizedExpensesBase: number;
  rawMonthlySurplusBase: number;
  normalizedMonthlySurplusBase: number;
  excludedOneOffs: OneOffPaymentItem[];
} {
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";

  const trailing3 = listCompleteCalendarMonths(3, asOfDate);
  const earliestRow = db.get<{ min_ym: string | null }>(
    `SELECT MIN(substr(t.booking_date, 1, 7)) AS min_ym
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0 AND t.status = 'booked'${scopeClause}`,
    scope.params
  );
  const earliestYm = earliestRow?.min_ym;
  const activeMonths = earliestYm ? trailing3.filter((m) => m >= earliestYm) : [];

  if (activeMonths.length === 0) {
    return {
      monthsAnalyzed: [],
      avgMonthlyIncomeBase: 0,
      avgMonthlyRawExpensesBase: 0,
      avgMonthlyNormalizedExpensesBase: 0,
      rawMonthlySurplusBase: 0,
      normalizedMonthlySurplusBase: 0,
      excludedOneOffs: [],
    };
  }

  const windowStart = `${activeMonths[0]}-01`;
  const windowEnd = lastDayOfMonth(activeMonths[activeMonths.length - 1]);
  const activeMonthSet = new Set(activeMonths);

  const refunds = computeRefundAttribution(db, {
    dateFrom: windowStart,
    dateTo: windowEnd,
    entity: options.entity,
  });

  const rows = db.all<{
    transaction_id: string;
    split_id: number | null;
    amount: number;
    amount_base: number;
    is_non_cashflow_inflow: number;
  }>(
    `SELECT t.transaction_id, t.split_id, t.amount, t.amount_base, t.is_non_cashflow_inflow
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.status = 'booked'
       AND t.is_internal_transfer = 0
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}`,
    [windowStart, windowEnd, ...scope.params]
  );

  let totalIncome = 0;
  let totalGrossDebits = 0;
  for (const r of rows) {
    if (r.amount > 0) {
      if (r.is_non_cashflow_inflow === 1) continue;
      if (refunds.refundLineKeys.has(r.transaction_id + "::" + (r.split_id ?? ""))) continue;
      totalIncome += r.amount_base;
    } else if (r.amount < 0) {
      totalGrossDebits += Math.abs(r.amount_base);
    }
  }

  // Subtract matched refunds attributed to these months + unmatched refunds across the window
  let totalRefundOffsets = refunds.totalUnmatchedRefundBase;
  for (const m of refunds.matches) {
    if (m.matchedDebitId && activeMonthSet.has(m.attributedMonth)) {
      totalRefundOffsets += m.amountBase;
    }
  }

  const netRawExpenses = Math.max(0, totalGrossDebits - totalRefundOffsets);

  // Pull M7 one-offs inside these 3 complete months
  const patterns = getSpendingPatterns(db, fx, baseCurrency, {
    months: 6,
    entity: options.entity,
    asOfDate,
    persistAlerts: false,
  });
  const excludedOneOffs = patterns.oneOffPayments.filter((o) => activeMonthSet.has(o.month));
  const oneOffTotal = excludedOneOffs.reduce((s, o) => s + o.amountBase, 0);
  const netNormalizedExpenses = Math.max(0, netRawExpenses - oneOffTotal);

  const div = activeMonths.length;
  const eligible = incomeLines(db, options.entity, windowStart, windowEnd, refunds.refundLineKeys);
  const avgMonthlyIncomeBase = round2(eligible.reduce((sum, line) => sum + line.amount_base, 0) / div);
  const avgMonthlyRawExpensesBase = round2(netRawExpenses / div);
  const avgMonthlyNormalizedExpensesBase = round2(netNormalizedExpenses / div);

  return {
    monthsAnalyzed: activeMonths,
    avgMonthlyIncomeBase,
    avgMonthlyRawExpensesBase,
    avgMonthlyNormalizedExpensesBase,
    rawMonthlySurplusBase: round2(totalIncome / div - avgMonthlyRawExpensesBase),
    normalizedMonthlySurplusBase: round2(avgMonthlyIncomeBase - avgMonthlyNormalizedExpensesBase),
    excludedOneOffs,
  };
}

/** Shared cash and obligation model for the planner. A card balance is an
 * exposure, not a second installment. Unknown payments are bounded separately. */
export function planningWindow(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  entity: string,
  asOfDate: string,
  through?: string,
  fixedBillIds?: Set<string>
) {
  const scope = buildEntityScope(db, entity);
  const settings = scope.entityId ? getEntityPlanningSettings(db, scope.entityId) : null;
  const balances = computeAvailableBalances(db, fx, baseCurrency, entity, asOfDate);
  const snapshot = planningAccounts(db, fx, baseCurrency, entity, asOfDate);
  const { accounts, cards, issues, pendingBase } = snapshot;
  const buffer = settings
    ? planningAmount(
        fx,
        settings.safety_buffer_amount,
        settings.safety_buffer_currency,
        baseCurrency,
        asOfDate
      )
    : 0;
  const nextIncome = estimateNextIncomeDate(db, entity, asOfDate);
  const noPayday = nextIncome.source === "default_next_month";
  // With no reliable payday, cover a full rolling month of known obligations.
  const windowEnd = through ?? (noPayday ? addDaysIso(asOfDate, 29) : nextIncome.nextIncomeDate);
  const obligations = computeUpcomingObligationsBeforeIncome(db, fx, baseCurrency, {
    entity,
    asOfDate,
    nextIncomeDate: windowEnd,
    fixedBillIds,
  });
  if (noPayday)
    issues.push({
      code: "unknown_payday",
      message: "No recurring payday confirmed. No new income assumed.",
    });
  let exposure = 0;
  for (const card of cards) {
    if (!card.dueDate) {
      exposure += card.amountBase ?? 0;
    } else if (card.dueDate <= windowEnd && card.amountDue) {
      obligations.items.push({
        id: "statement:" + card.accountId,
        kind: "card_statement",
        liabilityAccountId: card.accountId,
        sourceAmount: card.amountDue,
        sourceCurrency: card.currency,
        accountId: card.paymentAccountId,
        name: "Card statement",
        dueDate: card.dueDate,
        overdue: false,
        amountBase: card.amountBase,
      });
    }
  }
  obligations.items.sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || (b.amountBase ?? 0) - (a.amountBase ?? 0)
  );
  obligations.totalObligationsBase = round2(obligations.items.reduce((s, i) => s + (i.amountBase ?? 0), 0));
  if (buffer === null || obligations.items.some((i) => i.amountBase === null)) {
    issues.push({
      code: "missing_fx",
      message: "A stored rate is missing for the safety buffer or a payment.",
    });
  }
  const incomplete = issues.some(
    (i) => i.code === "missing_fx" || i.code === "stale_balance" || i.code === "incomplete_sync"
  );
  const upper = round2(
    balances.liquidAvailableBase -
      (balances.overdraftBase ?? 0) -
      pendingBase -
      (buffer ?? 0) -
      obligations.totalObligationsBase
  );
  const lower = round2(upper - exposure);
  return {
    accounts,
    cards,
    balances,
    obligations,
    nextIncome,
    issues,
    incomplete,
    safetyBufferBase: buffer ?? 0,
    pendingBase,
    unknownCardExposureBase: round2(exposure),
    freeMoneyNowBase: incomplete ? 0 : Math.max(0, lower),
    maximumFreeMoneyBase: incomplete ? null : Math.max(0, upper),
  };
}

function assess(price: number | null, available: number, upper: number | null): Decision {
  if (price === null || upper === null) return "needs_info";
  if (price <= available) return "yes";
  return price > upper ? "no" : "needs_info";
}

function funding(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  entity: string,
  asOfDate: string
) {
  const plan = planningWindow(db, fx, baseCurrency, entity, asOfDate);
  const surplus = computeMonthlySurplus(db, fx, baseCurrency, { entity, asOfDate });
  return { ...plan, surplus };
}

interface BoughtMatchCandidate {
  transactionId: string;
  bookingDate: string;
  merchant: string;
  amount: number;
  currency: string;
  strongMatch: boolean;
}

function findBoughtCandidateForWish(
  db: BankDatabase,
  fx: FxRateService | null,
  wish: WishItemRow,
  asOfDate: string
): BoughtMatchCandidate | null {
  const createdDate = wish.created_at.slice(0, 10);
  const txs = db.all<{
    id: string;
    booking_date: string;
    amount: number;
    currency: string;
    merchant_name: string | null;
    cleaned_merchant: string | null;
    merchant_key: string | null;
    description: string | null;
  }>(
    `SELECT t.id, t.booking_date, t.amount, t.currency,
            t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     WHERE a.hidden = 0
       AND a.entity_id = ?
       AND t.status = 'booked'
       AND t.is_internal_transfer = 0
       AND t.amount < 0
       AND t.booking_date BETWEEN ? AND ?
       AND NOT EXISTS (SELECT 1 FROM subscription_transactions st WHERE st.transaction_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id = t.id)
     ORDER BY t.booking_date DESC`,
    [wish.entity_id, createdDate, asOfDate]
  );

  const distinctiveTokens = wish.name_key
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !GENERIC_WISH_TOKENS.has(t));

  let weakSuggestion: BoughtMatchCandidate | null = null;

  for (const tx of txs) {
    // Never match platform billing wrappers like Apple.com/bill or Google Play as a bought wish item
    if (tx.merchant_key === "apple.com/bill" || tx.merchant_key === "google play") continue;

    const absNative = Math.abs(tx.amount);
    const txInWishCcy = planningAmount(fx, absNative, tx.currency, wish.currency, tx.booking_date);
    if (txInWishCcy === null) continue;
    const relDiff = Math.abs(txInWishCcy - wish.price) / Math.max(0.01, wish.price);
    if (relDiff > 0.1) continue;

    const txBlob = fold(`${tx.cleaned_merchant ?? ""} ${tx.merchant_name ?? ""} ${tx.description ?? ""}`);

    const hasDistinctiveHit =
      distinctiveTokens.length > 0 && distinctiveTokens.some((tok) => txBlob.includes(tok));
    const exactMerchantKeyHit =
      Boolean(tx.merchant_key) &&
      tx.merchant_key!.length >= 4 &&
      !GENERIC_WISH_TOKENS.has(tx.merchant_key!) &&
      wish.name_key.includes(tx.merchant_key!);

    const candidate: BoughtMatchCandidate = {
      transactionId: tx.id,
      bookingDate: tx.booking_date,
      merchant:
        redactSensitivePatterns(tx.cleaned_merchant ?? tx.merchant_name ?? tx.description) ?? "Unknown",
      amount: round2(absNative),
      currency: tx.currency,
      strongMatch: hasDistinctiveHit || exactMerchantKeyHit,
    };

    if (candidate.strongMatch) {
      return candidate;
    }
    if (!weakSuggestion) {
      weakSuggestion = candidate;
    }
  }

  return weakSuggestion;
}

export interface EvaluatedWishItem {
  id: string;
  entityId: string;
  entityName: string;
  name: string;
  price: number;
  currency: string;
  priceBase: number | null;
  decision?: Decision;
  priority: number;
  targetDate: string | null;
  link: string | null;
  note: string | null;
  status: "saving" | "affordable" | "bought" | "cancelled";
  allocatedNowBase: number;
  coveragePct: number;
  remainingBase: number | null;
  expectedAffordableDate: string | null;
  targetMonthlyRequiredBase: number | null;
  onTrackForTargetDate: boolean | null;
  boughtTransactionId: string | null;
  boughtAt: string | null;
  possibleBoughtMatch: Omit<BoughtMatchCandidate, "strongMatch"> | null;
}

/**
 * Evaluates all wish list items in priority waterfall order against `freeMoneyNowBase`
 * and `normalizedMonthlySurplusBase`.
 * Strictly read-only when `persist` is false (default `false` for `read_only` tools!).
 * Pass `persist: true` ONLY during sync/import/write maintenance (`refreshWishStatuses`).
 */
export function evaluateWishlist(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: {
    entity?: string;
    includeClosed?: boolean;
    asOfDate?: string;
    persist?: boolean;
  } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const owners = planningOwners(db, options.entity);
  const results = owners.map((owner) =>
    ownerWishes(db, fx, baseCurrency, {
      ...options,
      entity: "id:" + owner.id,
      asOfDate,
    })
  );
  if (results.length === 1) return results[0];
  const sum = (get: (s: (typeof results)[number]["summary"]) => number) =>
    round2(results.reduce((total, x) => total + get(x.summary), 0));
  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    asOfDate,
    summary: {
      liquidAvailableBase: sum((s) => s.liquidAvailableBase),
      safetyBufferBase: sum((s) => s.safetyBufferBase),
      upcomingObligationsBeforeIncomeBase: sum((s) => s.upcomingObligationsBeforeIncomeBase),
      nextExpectedIncomeDate: null,
      nextIncomeSource: "per_entity",
      freeMoneyNowBase: sum((s) => s.freeMoneyNowBase),
      maximumFreeMoneyBase: null,
      pendingBase: sum((s) => s.pendingBase),
      unknownCardExposureBase: sum((s) => s.unknownCardExposureBase),
      issues: results.flatMap((x) => x.summary.issues),
      cards: results.flatMap((x) => x.summary.cards),
      rawMonthlySurplusBase: sum((s) => s.rawMonthlySurplusBase),
      normalizedMonthlySurplusBase: sum((s) => s.normalizedMonthlySurplusBase),
      excludedOneOffs: results.flatMap((x) => x.summary.excludedOneOffs),
    },
    byEntity: results.flatMap((x) => x.byEntity),
    upcomingObligations: results
      .flatMap((x) => x.upcomingObligations)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    items: results.flatMap((x) => x.items),
  };
}

function ownerWishes(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity: string; asOfDate: string; includeClosed?: boolean; persist?: boolean }
) {
  const scope = buildEntityScope(db, options.entity);
  const { asOfDate } = options;
  const persist = options.persist === true;
  const now = db.nowIso();
  const plan = funding(db, fx, baseCurrency, options.entity, asOfDate);
  const { balances, safetyBufferBase, obligations, nextIncome, surplus, freeMoneyNowBase } = plan;

  const conds: string[] = [];
  const params: SQLInputValue[] = [];
  if (scope.sql) {
    conds.push(scope.sql);
    params.push(...scope.params);
  }
  if (!options.includeClosed) {
    conds.push(`w.status IN ('saving', 'affordable')`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";

  const rows = db.all<WishItemRow & { entity_name: string }>(
    `SELECT w.*, e.name AS entity_name
     FROM wish_items w
     JOIN entities e ON e.id = w.entity_id
     ${where}
     ORDER BY
       CASE w.status WHEN 'saving' THEN 0 WHEN 'affordable' THEN 0 WHEN 'bought' THEN 1 ELSE 2 END ASC,
       w.priority ASC,
       w.created_at ASC`,
    params
  );

  let remainingFreeMoney = freeMoneyNowBase;
  let remainingUpper = plan.maximumFreeMoneyBase;
  let cumulativeFundingNeeded = 0;
  const monthlySurplus = surplus.normalizedMonthlySurplusBase;
  const evaluated: EvaluatedWishItem[] = [];

  for (const w of rows) {
    const priceBase = planningAmount(fx, w.price, w.currency, baseCurrency, asOfDate);

    if (w.status === "bought" || w.status === "cancelled") {
      evaluated.push({
        id: w.id,
        entityId: w.entity_id,
        entityName: w.entity_name,
        name: redactSensitivePatterns(w.name) ?? w.name,
        price: round2(w.price),
        currency: w.currency,
        priceBase,
        priority: w.priority,
        targetDate: w.target_date,
        link: w.link,
        note: w.note,
        status: w.status,
        allocatedNowBase: w.status === "bought" ? (priceBase ?? 0) : 0,
        coveragePct: w.status === "bought" ? 100 : 0,
        remainingBase: 0,
        expectedAffordableDate: null,
        targetMonthlyRequiredBase: null,
        onTrackForTargetDate: null,
        boughtTransactionId: w.bought_transaction_id,
        boughtAt: w.bought_at,
        possibleBoughtMatch: null,
      });
      continue;
    }

    // Check bought match conservatively
    const boughtCandidate = findBoughtCandidateForWish(db, fx, w, asOfDate);
    let effectiveStatus: "saving" | "affordable" | "bought" = w.status;
    let boughtTxId = w.bought_transaction_id;
    let boughtAt = w.bought_at;
    let possibleBoughtMatch: Omit<BoughtMatchCandidate, "strongMatch"> | null = null;

    if (boughtCandidate?.strongMatch) {
      effectiveStatus = "bought";
      boughtTxId = boughtCandidate.transactionId;
      boughtAt = boughtCandidate.bookingDate;
      if (persist) {
        db.run(
          `UPDATE wish_items
           SET status = 'bought', bought_transaction_id = ?, bought_at = ?, updated_at = ?
           WHERE id = ?`,
          [boughtTxId, boughtAt, now, w.id]
        );
        resolveAlertsByRelated(db, "wish", w.id, undefined, w.entity_id);
      }
      evaluated.push({
        id: w.id,
        entityId: w.entity_id,
        entityName: w.entity_name,
        name: redactSensitivePatterns(w.name) ?? w.name,
        price: round2(w.price),
        currency: w.currency,
        priceBase,
        priority: w.priority,
        targetDate: w.target_date,
        link: w.link,
        note: w.note,
        status: "bought",
        allocatedNowBase: priceBase ?? 0,
        coveragePct: 100,
        remainingBase: 0,
        expectedAffordableDate: null,
        targetMonthlyRequiredBase: null,
        onTrackForTargetDate: null,
        boughtTransactionId: boughtTxId,
        boughtAt,
        possibleBoughtMatch: null,
      });
      continue;
    } else if (boughtCandidate) {
      possibleBoughtMatch = {
        transactionId: boughtCandidate.transactionId,
        bookingDate: boughtCandidate.bookingDate,
        merchant: boughtCandidate.merchant,
        amount: boughtCandidate.amount,
        currency: boughtCandidate.currency,
      };
    }

    // A missing price also prevents a reliable allocation to lower priorities.
    if (priceBase === null) {
      plan.issues.push({ code: "missing_fx", message: "Refresh the exchange rate for a wish." });
      remainingFreeMoney = 0;
      remainingUpper = null;
      if (persist && w.status === "affordable") {
        db.run("UPDATE wish_items SET status='saving', updated_at=? WHERE id=?", [now, w.id]);
        resolveAlertsByRelated(db, "wish", w.id, "wish_affordable", w.entity_id);
      }
      evaluated.push({
        id: w.id,
        entityId: w.entity_id,
        entityName: w.entity_name,
        name: redactSensitivePatterns(w.name) ?? w.name,
        price: w.price,
        currency: w.currency,
        priceBase: null,
        priority: w.priority,
        targetDate: w.target_date,
        link: w.link,
        note: w.note,
        status: "saving",
        decision: "needs_info",
        allocatedNowBase: 0,
        coveragePct: 0,
        remainingBase: null,
        expectedAffordableDate: null,
        targetMonthlyRequiredBase: null,
        onTrackForTargetDate: null,
        boughtTransactionId: null,
        boughtAt: null,
        possibleBoughtMatch,
      });
      continue;
    }
    const decision = assess(priceBase, remainingFreeMoney, remainingUpper);
    if (remainingUpper !== null) remainingUpper = Math.max(0, round2(remainingUpper - priceBase));
    const allocatedNow = round2(Math.min(remainingFreeMoney, priceBase));
    remainingFreeMoney = round2(Math.max(0, remainingFreeMoney - allocatedNow));
    const remaining = round2(Math.max(0, priceBase - allocatedNow));
    const coveragePct = priceBase > 0 ? round2((allocatedNow / priceBase) * 100) : 100;

    let expectedAffordableDate: string | null = null;
    if (decision === "yes") {
      effectiveStatus = "affordable";
      expectedAffordableDate = asOfDate;
    } else {
      effectiveStatus = "saving";
      cumulativeFundingNeeded = round2(cumulativeFundingNeeded + remaining);
      if (decision === "no" && monthlySurplus > 0) {
        const monthsNeeded = cumulativeFundingNeeded / monthlySurplus;
        const daysNeeded = Math.ceil(monthsNeeded * 30.4375);
        expectedAffordableDate = addDaysIso(asOfDate, Math.max(1, daysNeeded));
      }
    }

    // Target date tracking
    let targetMonthlyRequiredBase: number | null = null;
    let onTrackForTargetDate: boolean | null = null;
    if (w.target_date && decision !== "needs_info") {
      if (decision === "yes") {
        targetMonthlyRequiredBase = 0;
        onTrackForTargetDate = true;
      } else {
        const daysToTarget = calendarDaysBetween(asOfDate, w.target_date);
        if (daysToTarget <= 0) {
          targetMonthlyRequiredBase = remaining;
          onTrackForTargetDate = false;
        } else {
          const monthsToTarget = Math.max(daysToTarget / 30.4375, 1 / 30);
          targetMonthlyRequiredBase = round2(remaining / monthsToTarget);
          onTrackForTargetDate = expectedAffordableDate !== null && expectedAffordableDate <= w.target_date;
        }
      }
    }

    if (persist) {
      if (effectiveStatus === "affordable") {
        const notifiedAt = w.notified_affordable_at ?? now;
        db.run(
          `UPDATE wish_items
           SET status = 'affordable', notified_affordable_at = ?, updated_at = ?
           WHERE id = ?`,
          [notifiedAt, now, w.id]
        );
        upsertFinancialAlert(db, {
          entityId: w.entity_id,
          kind: "wish_affordable",
          severity: "info",
          title: `Wish list item is now affordable: ${w.name}`,
          message: `You can now afford ${w.name} (${w.price.toFixed(2)} ${w.currency} ≈ ${priceBase.toFixed(2)} ${baseCurrency}) without touching your safety buffer or upcoming obligations.`,
          relatedType: "wish",
          relatedId: w.id,
          dedupKey: `wish:affordable:${w.id}`,
          metadata: { wishId: w.id, price: w.price, currency: w.currency, priceBase },
        });
      } else if (w.status === "affordable" && effectiveStatus === "saving") {
        db.run(`UPDATE wish_items SET status = 'saving', updated_at = ? WHERE id = ?`, [now, w.id]);
        resolveAlertsByRelated(db, "wish", w.id, "wish_affordable", w.entity_id);
      }
    }

    evaluated.push({
      id: w.id,
      entityId: w.entity_id,
      entityName: w.entity_name,
      name: redactSensitivePatterns(w.name) ?? w.name,
      price: round2(w.price),
      currency: w.currency,
      priceBase,
      priority: w.priority,
      targetDate: w.target_date,
      link: w.link,
      note: w.note,
      status: effectiveStatus,
      decision,
      allocatedNowBase: allocatedNow,
      coveragePct,
      remainingBase: remaining,
      expectedAffordableDate,
      targetMonthlyRequiredBase,
      onTrackForTargetDate,
      boughtTransactionId: boughtTxId,
      boughtAt,
      possibleBoughtMatch,
    });
  }

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    asOfDate,
    byEntity: [
      {
        entityId: scope.entityId!,
        entityName: scope.label,
        freeMoneyNowBase,
        maximumFreeMoneyBase: plan.maximumFreeMoneyBase,
        safetyBufferBase,
        expectedPaydayDay: getEntityPlanningSettings(db, scope.entityId!)?.expected_payday_day ?? null,
        windowEnd: obligations.windowEnd,
        nextIncomeSource: nextIncome.source,
        issues: plan.issues,
        cards: plan.cards,
        cashAccounts: plan.accounts
          .filter((a) => a.liquid && a.type !== "card" && a.type !== "loan")
          .map(({ accountId, alias, currency }) => ({ accountId, alias, currency })),
      },
    ],
    summary: {
      issues: plan.issues,
      cards: plan.cards,
      maximumFreeMoneyBase: plan.maximumFreeMoneyBase,
      pendingBase: plan.pendingBase,
      unknownCardExposureBase: plan.unknownCardExposureBase,
      liquidAvailableBase: balances.liquidAvailableBase,
      safetyBufferBase,
      upcomingObligationsBeforeIncomeBase: obligations.totalObligationsBase,
      nextExpectedIncomeDate: nextIncome.source === "default_next_month" ? null : nextIncome.nextIncomeDate,
      nextIncomeSource: nextIncome.source,
      freeMoneyNowBase,
      rawMonthlySurplusBase: surplus.rawMonthlySurplusBase,
      normalizedMonthlySurplusBase: surplus.normalizedMonthlySurplusBase,
      excludedOneOffs: surplus.excludedOneOffs,
    },
    upcomingObligations: obligations.items,
    items: evaluated,
  };
}

/**
 * Persistently updates wish statuses (`affordable` notifications + conservative auto-bought).
 * Called ONLY during sync/import/write maintenance.
 */
export function refreshWishStatuses(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  asOfDate?: string
): void {
  if (!db.get("SELECT 1 FROM wish_items WHERE status IN ('saving','affordable') LIMIT 1")) return;
  db.transaction(() => evaluateWishlist(db, fx, baseCurrency, { asOfDate, persist: true }));
}

/**
 * Checks whether the user can spend `amount` (in `currency` or `baseCurrency`) today
 * without touching their safety buffer or unpaid upcoming bills/subscriptions/debts before payday,
 * and if not, estimates when based on `normalizedMonthlySurplusBase`.
 * Strictly read-only.
 */
export function canAfford(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: {
    amount: number;
    currency?: string;
    entity?: string;
    asOfDate?: string;
  }
) {
  if (!Number.isFinite(options.amount) || options.amount <= 0) {
    throw new Error("amount must be a positive number.");
  }
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const currency = (options.currency?.trim() || baseCurrency).toUpperCase();
  const owners = planningOwners(db, options.entity);
  const selected = owners.length === 1;
  const entity = selected ? "id:" + owners[0].id : options.entity || "all";
  const amountBase = planningAmount(fx, options.amount, currency, baseCurrency, asOfDate);
  const plan = funding(db, fx, baseCurrency, entity, asOfDate);
  const { balances, safetyBufferBase, nextIncome, obligations, surplus } = plan;
  const issues: PlanningIssue[] = selected
    ? [...plan.issues]
    : [{ code: "select_entity", message: "Select the person or company paying for this purchase." }];
  if (amountBase === null)
    issues.push({ code: "missing_fx", message: "Refresh the exchange rate for the purchase currency." });
  const freeMoneyNowBase = selected ? plan.freeMoneyNowBase : 0;
  const maximumFreeMoneyBase = selected ? plan.maximumFreeMoneyBase : null;
  const decision = assess(amountBase, freeMoneyNowBase, maximumFreeMoneyBase);
  const affordableToday = decision === "yes";
  const shortfallBase =
    amountBase === null || decision === "needs_info"
      ? null
      : round2(Math.max(0, amountBase - freeMoneyNowBase));
  const freeMoneyAfterPurchaseBase =
    amountBase === null || decision === "needs_info" ? null : round2(freeMoneyNowBase - amountBase);
  let expectedAffordableDate: string | null = affordableToday ? asOfDate : null;
  let monthsUntilAffordable: number | null = affordableToday ? 0 : null;
  if (decision === "no" && shortfallBase !== null && surplus.normalizedMonthlySurplusBase > 0) {
    monthsUntilAffordable = round2(shortfallBase / surplus.normalizedMonthlySurplusBase);
    expectedAffordableDate = addDaysIso(asOfDate, Math.max(1, Math.ceil(monthsUntilAffordable * 30.4375)));
  }
  const reason =
    decision === "needs_info"
      ? (issues.find((i) => i.code !== "unknown_payday" && i.code !== "card_statement")?.message ??
        "What is the outstanding payment for this cycle and when is it due?")
      : affordableToday
        ? plan.unknownCardExposureBase > 0
          ? "The purchase fits even if the full outstanding card balance falls due."
          : "The purchase leaves the reserve and upcoming payments covered."
        : plan.unknownCardExposureBase > 0
          ? "The purchase exceeds available cash even without an extra card payment."
          : "The purchase would leave too little for the reserve and upcoming payments.";
  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    asOfDate,
    requestedAmount: round2(options.amount),
    requestedCurrency: currency,
    requestedAmountBase: amountBase,
    decision,
    reason,
    maximumFreeMoneyBase,
    issues: decision === "needs_info" ? issues : issues.filter((i) => i.code !== "card_statement"),
    canAffordToday: affordableToday,
    shortfallBase,
    freeMoneyNowBase,
    freeMoneyAfterPurchaseBase,
    expectedAffordableDate,
    monthsUntilAffordable,
    breakdown: {
      entityId: selected ? owners[0].id : null,
      scope: selected ? "single" : "summary_only",
      liquidAvailableBase: balances.liquidAvailableBase,
      savingsReserveBase: balances.savingsBase,
      nextIncomeSource: nextIncome.source,
      pendingBase: plan.pendingBase,
      overdraftBase: balances.overdraftBase,
      cardDebtBase: balances.cardDebtBase,
      cards: plan.cards,
      unknownCardExposureBase: plan.unknownCardExposureBase,
      balancesAsOf: plan.accounts.map((a) => ({ accountId: a.accountId, updatedAt: a.updatedAt })),
      safetyBufferBase,
      nextExpectedIncomeDate: nextIncome.source === "default_next_month" ? null : nextIncome.nextIncomeDate,
      obligationsWindowStart: obligations.windowStart,
      obligationsWindowEnd: obligations.windowEnd,
      upcomingObligationsBeforeIncomeBase: obligations.totalObligationsBase,
      upcomingObligations: obligations.items,
      rawMonthlySurplusBase: surplus.rawMonthlySurplusBase,
      normalizedMonthlySurplusBase: surplus.normalizedMonthlySurplusBase,
      excludedOneOffs: surplus.excludedOneOffs,
    },
  };
}
