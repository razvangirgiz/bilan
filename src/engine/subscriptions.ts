import crypto from "node:crypto";
import { reconcileEmailEvidence, type EmailEvidence } from "./email-evidence.js";
import type { SQLInputValue } from "node:sqlite";
import type {
  AccountRow,
  BankDatabase,
  SubscriptionRow,
  SubscriptionTransactionRow,
} from "../db/database.js";
import { redactSensitivePatterns, sanitizeBankText, UNTRUSTED_BANK_DATA_WARNING } from "../security/sanitize.js";
import { assertValidCurrencyCode } from "../setup/env-writer.js";
import {
  addDaysIso,
  addMonthsIso,
  addYearsIso,
  calendarDaysBetween,
  daysInYearMonth,
  expandOccurrencesInWindow,
  formatLocalDate,
  isValidIsoDate,
  matchesDayOfMonthWithTolerance,
  stepRecurrenceDate,
  type RecurrenceCadence,
} from "../utils/dates.js";
import {
  resolveAlertByDedupKey,
  resolveAlertsByRelated,
  upsertFinancialAlert,
} from "./alerts.js";
import { buildEntityScope, DEFAULT_ENTITY_ID, resolveEntity } from "./entities.js";
import type { FxRateService } from "../fx/rates.js";
import { isCardRepaymentSummary, isFlexRefundSweep, isProcessorPayout, merchantsMatchForDedup, normalizeMerchant } from "./merchants.js";

export const SUBSCRIPTION_CADENCES = ["weekly", "monthly", "quarterly", "yearly"] as const;
export const SUBSCRIPTION_REVIEW_ACTIONS = [
  "confirm",
  "ignore",
  "retag",
  "set_note",
  "reactivate",
  "delete",
] as const;

export type SubscriptionStatus =
  | "active"
  | "pending_confirmation"
  | "possibly_cancelled"
  | "ignored"
  | "trial";

export interface RefreshSubscriptionsOptions {
  asOfDate?: string;
  entityId?: string;
}

export interface RefreshSubscriptionsResult {
  newDetected: number;
  trialsConverted: number;
  renewalsMatched: number;
  priceIncreases: number;
  cardSwitches: number;
  markedPossiblyCancelled: number;
  recovered: number;
  duplicateAlerts: number;
  remindersSent: number;
}

interface CandidateTx {
  id: string;
  account_id: string;
  entity_id: string;
  entity_name: string;
  entity_kind: string;
  account_alias: string;
  bank_name: string;
  booking_date: string;
  amount: number;
  absAmount: number;
  currency: string;
  amount_base: number | null;
  base_currency: string | null;
  merchant_name: string | null;
  description: string | null;
  category: string | null;
  cleanedMerchant: string;
  merchantKey: string;
}

interface DetectedClusterResult {
  entityId: string;
  accountId: string;
  merchantClean: string;
  merchantKey: string;
  currency: string;
  cadence: RecurrenceCadence;
  amountNative: number;
  firstSeenDate: string;
  lastChargeDate: string;
  nextExpectedDate: string;
  category: string | null;
  txs: CandidateTx[];
  detectionReason: string;
  initialStatus: "active" | "pending_confirmation" | "possibly_cancelled";
  priceHike?: {
    previousMedian: number;
    newAmount: number;
    chargeDate: string;
    txId: string;
  };
}

const RETAIL_WEEKLY_GUARD_CATEGORIES = new Set([
  "groceries",
  "dining & coffee",
  "transport",
  "shopping",
  "travel",
]);

const RETAIL_WEEKLY_GUARD_MERCHANTS = new Set([
  "lidl",
  "kaufland",
  "mega image",
  "carrefour",
  "auchan",
  "profi",
  "penny",
  "omv",
  "petrom",
  "rompetrol",
  "total",
  "mol",
  "lukoil",
  "socar",
  "mcdonalds",
  "kfc",
  "burger king",
  "glovo",
  "bolt food",
  "bolt",
  "uber",
  "uber eats",
  "tazz",
  "wolt",
  "emag",
  "altex",
  "dedeman",
  "ikea",
  "zara",
  "h&m",
  "starbucks",
  "5 to go",
  "catena",
  "dr max",
]);

const KNOWN_SUBSCRIPTION_MERCHANTS = new Set([
  "netflix",
  "spotify",
  "youtube premium",
  "google one",
  "google workspace",
  "google cloud",
  "apple.com/bill",
  "amazon prime",
  "aws",
  "openai",
  "anthropic",
  "github",
  "hetzner",
  "cloudflare",
  "notion",
  "figma",
  "adobe",
  "dropbox",
  "vercel",
  "cursor",
  "orange yoxo",
  "vodafone",
  "digi",
  "1password",
  "jetbrains",
  "proton",
  "nordvpn",
  "expressvpn",
  "microsoft 365",
  "office 365",
  "linkedin",
  "canva",
  "namecheap",
  "godaddy",
  "linear",
  "slack",
  "zoom",
  "disney+",
  "hbo",
  "max",
  "skyshowtime",
  "audible",
  "medium",
  "substack",
  "tailscale",
  "digitalocean",
  "supabase",
  "sentry",
  "datadog",
  "stripe",
  "xero",
  "smartbill",
  "oblio",
]);

const EXPLICIT_ANNUAL_CUE_RE =
  /\b(?:annual|yearly|1\s*year|12\s*months?|anual|abonament\s+anual|domain\s+renewal|hosting\s+year|pro\s+plan\s+year|subscription\s+year)\b/i;

const EUR_FALLBACK_RATES: Record<string, number> = {
  EUR: 1,
  RON: 4.98,
  GBP: 0.85,
  USD: 1.08,
  CHF: 0.95,
  HUF: 395,
  PLN: 4.3,
  BGN: 1.96,
  CZK: 25.2,
  SEK: 11.4,
  NOK: 11.7,
  DKK: 7.46,
};

export function cadenceMonthlyMultiplier(cadence: RecurrenceCadence): number {
  switch (cadence) {
    case "weekly":
      return 52 / 12;
    case "monthly":
      return 1;
    case "quarterly":
      return 1 / 3;
    case "yearly":
      return 1 / 12;
  }
}

export function cadenceAnnualMultiplier(cadence: RecurrenceCadence): number {
  switch (cadence) {
    case "weekly":
      return 52;
    case "monthly":
      return 12;
    case "quarterly":
      return 4;
    case "yearly":
      return 1;
  }
}

export function cadenceGraceDays(cadence: RecurrenceCadence): number {
  switch (cadence) {
    case "weekly":
      return 4;
    case "monthly":
      return 7;
    case "quarterly":
      return 10;
    case "yearly":
      return 14;
  }
}

export function cadenceMinGapDays(cadence: RecurrenceCadence): number {
  switch (cadence) {
    case "weekly":
      return 4;
    case "monthly":
      return 20;
    case "quarterly":
      return 70;
    case "yearly":
      return 330;
  }
}

export function cadenceCycleOverlapDays(cadence: RecurrenceCadence): number {
  switch (cadence) {
    case "weekly":
      return 9;
    case "monthly":
      return 35;
    case "quarterly":
      return 95;
    case "yearly":
      return 370;
  }
}

export function defaultReminderDays(cadence: RecurrenceCadence): number {
  return cadence === "yearly" ? 7 : 3;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function toEurAmount(
  fx: FxRateService | null,
  amount: number,
  currency: string,
  dateIso: string
): number | null {
  const ccy = currency.toUpperCase();
  if (ccy === "EUR") return amount;
  if (fx) {
    const conv = fx.tryConvert(amount, ccy, "EUR", dateIso);
    if (conv.amount !== null) return conv.amount;
  }
  const rateFromEur = EUR_FALLBACK_RATES[ccy];
  if (rateFromEur && rateFromEur > 0) {
    return amount / rateFromEur;
  }
  return null;
}

function convertAmount(
  fx: FxRateService | null,
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  dateIso: string
): number | null {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return amount;
  if (fx) {
    const conv = fx.tryConvert(amount, from, to, dateIso);
    if (conv.amount !== null) return conv.amount;
  }
  const fromRate = EUR_FALLBACK_RATES[from];
  const toRate = EUR_FALLBACK_RATES[to];
  if (fromRate && toRate) {
    return (amount / fromRate) * toRate;
  }
  return null;
}

/**
 * Infers the billing anchor day-of-month so Feb 28 clamps back to Mar 31 when
 * an earlier charge fell on day 29/30/31 and shorter months hit month-end.
 */
export function computeAnchorDay(dates: string[]): number {
  if (dates.length === 0) return 1;
  const parsed = dates.map((iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    return { y, m, d, isLastDay: d === daysInYearMonth(y, m) };
  });
  const maxDay = Math.max(...parsed.map((p) => p.d));
  if (maxDay >= 29) {
    const allMonthEndOrHigh = parsed.every((p) => p.d >= 29 || p.isLastDay);
    if (allMonthEndOrHigh) return maxDay;
  }
  return parsed[parsed.length - 1].d;
}

function tableExists(db: BankDatabase, name: string): boolean {
  const row = db.get<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
    [name]
  );
  return Boolean(row);
}

const EXCLUDED_TX_CATEGORIES = new Set([
  "internal transfer",
  "transfers to people",
  "cash balance adjustment",
  "cash received (non-income)",
  "cash opening balance",
]);

function loadCandidateTransactions(
  db: BankDatabase,
  options: { entity?: string; dateFrom?: string; dateTo?: string } = {}
): CandidateTx[] {
  const scope = buildEntityScope(db, options.entity);
  const conds: string[] = [
    `a.hidden = 0`,
    `a.account_type NOT IN ('savings', 'investment')`,
    `t.status = 'booked'`,
    `t.amount < 0`,
    `t.is_internal_transfer = 0`,
    `t.is_person_transfer = 0`,
    `t.is_one_off = 0`,
    `t.source != 'cash_opening'`,
  ];
  const params: SQLInputValue[] = [];

  if (scope.sql) {
    conds.push(scope.sql);
    params.push(...scope.params);
  }
  if (options.dateFrom) {
    conds.push(`t.booking_date >= ?`);
    params.push(options.dateFrom);
  }
  if (options.dateTo) {
    conds.push(`t.booking_date <= ?`);
    params.push(options.dateTo);
  }
  if (tableExists(db, "debt_payments")) {
    conds.push(`NOT EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id = t.id)`);
  }

  const rows = db.all<{
    id: string;
    account_id: string;
    entity_id: string;
    entity_name: string;
    entity_kind: string;
    account_alias: string;
    bank_name: string;
    booking_date: string;
    amount: number;
    currency: string;
    amount_base: number | null;
    base_currency: string | null;
    merchant_name: string | null;
    cleaned_merchant: string | null;
    merchant_key: string | null;
    description: string | null;
    category: string | null;
  }>(
    `SELECT t.id, t.account_id, a.entity_id, e.name AS entity_name, e.kind AS entity_kind,
            a.alias AS account_alias, a.bank_name,
            t.booking_date, t.amount, t.currency, t.amount_base, t.base_currency,
            t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description, t.category
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE ${conds.join(" AND ")}
     ORDER BY t.booking_date ASC, t.id ASC`,
    params
  );

  // Load split categories so split retail/housing/transfer debits cannot bypass guards
  const splitCatsByTx = new Map<string, string[]>();
  for (const sr of db.all<{ transaction_id: string; category: string }>(
    `SELECT transaction_id, category FROM transaction_splits`
  )) {
    const arr = splitCatsByTx.get(sr.transaction_id) ?? [];
    arr.push(sr.category.trim().toLowerCase());
    splitCatsByTx.set(sr.transaction_id, arr);
  }

  // Refunds are account-local. Match the closest preceding debit at the
  // best price first. An older cycle or a different card must not consume
  // the credit just because it happened to sort first.
  const refundCredits = db.all<{
    account_id: string;
    booking_date: string;
    amount: number;
    currency: string;
    merchant_key: string | null;
    merchant_name: string | null;
    description: string | null;
  }>(
    `SELECT t.account_id, t.booking_date, t.amount, t.currency,
            t.merchant_key, t.merchant_name, t.description
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0 AND t.status = 'booked' AND t.amount > 0
       AND t.is_internal_transfer = 0 AND t.is_person_transfer = 0
       AND t.source != 'cash_opening'
       ${scope.sql ? "AND " + scope.sql : ""}
       ${options.dateTo ? "AND t.booking_date <= ?" : ""}
     ORDER BY t.booking_date, t.id`,
    [...scope.params, ...(options.dateTo ? [options.dateTo] : [])]
  );
  const candidates: CandidateTx[] = [];
  for (const r of rows) {
    if (isCardRepaymentSummary(r.description) || isCardRepaymentSummary(r.merchant_name) ||
        isFlexRefundSweep(r.merchant_name, r.description)) continue;
    if (isProcessorPayout(r.merchant_name, r.description)) continue;
    const txCatLower = r.category?.trim().toLowerCase() ?? null;
    if (txCatLower && EXCLUDED_TX_CATEGORIES.has(txCatLower)) continue;

    // If split across categories, attach first non-subscription category or skip if any split is non-sub/excluded
    const splits = splitCatsByTx.get(r.id);
    if (splits && splits.length > 0) {
      if (splits.some((c) => NON_SUBSCRIPTION_CATEGORIES.has(c) || EXCLUDED_TX_CATEGORIES.has(c))) {
        continue;
      }
    }

    const norm =
      r.merchant_key && r.cleaned_merchant
        ? { cleanedMerchant: r.cleaned_merchant, merchantKey: r.merchant_key }
        : normalizeMerchant(r.merchant_name, r.description);
    if (!norm.merchantKey) continue;

    const absAmt = Math.abs(r.amount);
    const ccy = r.currency.toUpperCase();
    const safeMerchant = sanitizeBankText(norm.cleanedMerchant, 120) ?? norm.cleanedMerchant.slice(0, 120);
    candidates.push({
      id: r.id,
      account_id: r.account_id,
      entity_id: r.entity_id,
      entity_name: r.entity_name,
      entity_kind: r.entity_kind,
      account_alias: r.account_alias,
      bank_name: r.bank_name,
      booking_date: r.booking_date,
      amount: r.amount,
      absAmount: absAmt,
      currency: ccy,
      amount_base: r.amount_base,
      base_currency: r.base_currency,
      merchant_name: r.merchant_name,
      description: r.description,
      category: r.category,
      cleanedMerchant: safeMerchant,
      merchantKey: norm.merchantKey,
    });
  }
  if (!refundCredits.length) return candidates;
  const byCard = new Map<string, CandidateTx[]>();
  const bucket = (account: string, key: string, currency: string) =>
    JSON.stringify([account, key, currency.toUpperCase()]);
  for (const tx of candidates) {
    const key = bucket(tx.account_id, tx.merchantKey, tx.currency);
    const group = byCard.get(key) ?? [];
    group.push(tx);
    byCard.set(key, group);
  }
  const refunded = new Set<string>();
  for (const credit of refundCredits) {
    const key = credit.merchant_key || normalizeMerchant(credit.merchant_name, credit.description).merchantKey;
    const group = byCard.get(bucket(credit.account_id, key, credit.currency));
    if (!group) continue;
    let best: CandidateTx | undefined;
    let bestDelta = Infinity;
    for (let i = group.length - 1; i >= 0; i--) {
      const tx = group[i];
      if (tx.booking_date > credit.booking_date || refunded.has(tx.id)) continue;
      if (calendarDaysBetween(tx.booking_date, credit.booking_date) > 45) break;
      const delta = Math.abs(credit.amount - tx.absAmount);
      if (delta <= tx.absAmount * 0.05 && delta < bestDelta) {
        best = tx;
        bestDelta = delta;
        if (!delta) break;
      }
    }
    if (best) refunded.add(best.id);
  }
  return candidates.filter(tx => !refunded.has(tx.id));
}

const NON_SUBSCRIPTION_CATEGORIES = new Set([
  "groceries",
  "dining & coffee",
  "shopping",
  "travel",
  "housing",
  "rent",
]);

function isNonSubscriptionRetailOrHousing(tx: CandidateTx): boolean {
  if (RETAIL_WEEKLY_GUARD_MERCHANTS.has(tx.merchantKey)) return true;
  if (tx.category && NON_SUBSCRIPTION_CATEGORIES.has(tx.category.trim().toLowerCase())) {
    return true;
  }
  // Normalization strips store terminals, city names and legal suffixes.
  // Inspect the bank text too, without matching e.g. JetBrains or every SRL.
  const raw = [tx.merchant_name, tx.description].join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return /\b(?:shell|jet|bp|esso|total(?:energies|\s+station)|diesel|tankstelle|petrol|gas station|caffe|cafe|coffee|restaurant|chicken|burgers?)\b/i.test(raw) ||
    /\b(?:bf\d+\s+)?c\d{1,2}\b|\bs\.?r\.?l\.?\s+(?:bucuresti|cluj|iasi|timisoara|oradea|brasov|constanta|ro)\b/i.test(raw);
}

function hasSubscriptionEvidence(tx: CandidateTx): boolean {
  return KNOWN_SUBSCRIPTION_MERCHANTS.has(tx.merchantKey) ||
    tx.category?.trim().toLowerCase() === "subscriptions & software" ||
    /\b(?:subscription|free trial|monthly plan|membership|abonament|recurring payment)\b/i.test(tx.description ?? "");
}

function credibleTrial(small: CandidateTx, charges: CandidateTx[]): boolean {
  if ([small, ...charges].some(isNonSubscriptionRetailOrHousing)) return false;
  if (hasSubscriptionEvidence(small) || charges.some(hasSubscriptionEvidence)) return true;
  // A small purchase followed by a larger purchase is insufficient by itself.
  return charges.length >= 3 && inferCadenceFromGaps(charges.slice(1).map((t, i) =>
    calendarDaysBetween(charges[i].booking_date, t.booking_date))) !== null;
}

function isRetailWeeklyGuarded(tx: CandidateTx): boolean {
  if (RETAIL_WEEKLY_GUARD_MERCHANTS.has(tx.merchantKey)) return true;
  if (tx.category && RETAIL_WEEKLY_GUARD_CATEGORIES.has(tx.category.trim().toLowerCase())) {
    return true;
  }
  return false;
}

function inferCadenceFromGaps(gaps: number[]): RecurrenceCadence | null {
  if (gaps.length === 0) return null;
  const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;

  if (avg >= 5.5 && avg <= 9.0 && gaps.every((g) => g >= 5 && g <= 10)) {
    return "weekly";
  }
  if (avg >= 25.5 && avg <= 35.5 && gaps.every((g) => g >= 24 && g <= 37)) {
    return "monthly";
  }
  if (gaps.length >= 4 && gaps.every(g => g >= 24 && g <= 45) &&
      gaps.filter(g => g > 37).length === 1) {
    const typical = median(gaps);
    if (typical >= 26 && typical <= 35) return "monthly";
  }
  if (avg >= 84 && avg <= 98 && gaps.every((g) => g >= 80 && g <= 102)) {
    return "quarterly";
  }
  if (avg >= 355 && avg <= 375 && gaps.every((g) => g >= 345 && g <= 385)) {
    return "yearly";
  }
  return null;
}

function bridgeGapCadence(gapDays: number): RecurrenceCadence | null {
  if (gapDays >= 5 && gapDays <= 10) return "weekly";
  if (gapDays >= 24 && gapDays <= 37) return "monthly";
  if (gapDays >= 80 && gapDays <= 102) return "quarterly";
  if (gapDays >= 345 && gapDays <= 385) return "yearly";
  return null;
}

function detectPriceHikeOverHistory(
  priorFullAmounts: number[],
  newAmount: number,
  currency: string,
  baseCurrency: string
): { isHike: boolean; prevMedian: number; pctIncrease: number } {
  if (priorFullAmounts.length === 0) {
    return { isHike: false, prevMedian: 0, pctIncrease: 0 };
  }
  const trailing = priorFullAmounts.slice(-3);
  const prevMedian = median(trailing);
  if (prevMedian <= 0) {
    return { isHike: false, prevMedian: 0, pctIncrease: 0 };
  }
  const diff = newAmount - prevMedian;
  const pctIncrease = diff / prevMedian;

  // Detect FX-billed fluctuation in previous charges or non-base currency
  const prevSpread =
    trailing.length >= 2
      ? (Math.max(...trailing) - Math.min(...trailing)) / prevMedian
      : 0;
  const hasFxVariance = prevSpread > 0.015 || currency.toUpperCase() !== baseCurrency.toUpperCase();
  const minPct = hasFxVariance ? 0.08 : 0.05;

  const isHike = pctIncrease > minPct && diff > 0.5;
  return { isHike, prevMedian: round2(prevMedian), pctIncrease };
}

/**
 * Pure detection helper operating on a list of unlinked candidate transactions
 * (used both by `refreshSubscriptions` Stage 4 and by read-only fallback in `detectRecurringExpenses`).
 */
// Evaluate each plan separately, but look for off-cycle purchases on every
// visible card of the same owner. Never compare prices across currencies.
function indexMerchantHistory(txs: CandidateTx[]) {
  const history = new Map<string, CandidateTx[]>();
  for (const tx of txs) {
    const key = JSON.stringify([tx.entity_id, tx.merchantKey]);
    const group = history.get(key) ?? [];
    group.push(tx);
    history.set(key, group);
  }
  return (tx: CandidateTx) => history.get(JSON.stringify([tx.entity_id, tx.merchantKey])) ?? [];
}

const REVIEW_SCORE = 40;
const ACTIVE_SCORE = 70;

function recurrenceScore(series: CandidateTx[], history: CandidateTx[], cadence: RecurrenceCadence): number {
  const dates = [...new Set(series.map(t => t.booking_date))].sort();
  if (dates.length < 2) return 0;
  const gaps = dates.slice(1).map((date, i) => calendarDaysBetween(dates[i], date));
  const regular = gaps.filter(gap => bridgeGapCadence(gap) === cadence).length;
  let score = regular >= 2 ? 50 : regular === 1 ? 25 : 0;
  const values = series.map(t => t.absAmount);
  // Allow small FX/billing variations, up to 5% across the series.
  if (new Set(series.map(t => t.currency)).size === 1 &&
      Math.max(...values) <= Math.min(...values) * 1.05) score += 15;
  const known = KNOWN_SUBSCRIPTION_MERCHANTS.has(series[0].merchantKey) ||
    series.some(t => t.category?.trim().toLowerCase() === "subscriptions & software");
  if (known) score += 25;
  if (series.some(isNonSubscriptionRetailOrHousing)) score -= 50;

  // Separate plans on the same merchant (Apple etc.) must not penalise
  // each other. Only count unexplained purchases near the observed series.
  const ids = new Set(series.map(t => t.id));
  const extra = history.filter(t => !ids.has(t.id) &&
    t.booking_date >= addMonthsIso(dates[0], -1) &&
    t.booking_date <= addMonthsIso(dates[dates.length - 1], 1));
  const others = [...new Set(extra.map(t => t.booking_date))].sort();
  const otherGaps = others.slice(1).map((date, i) => calendarDaysBetween(others[i], date));
  const parallelPlan = otherGaps.length > 0 && inferCadenceFromGaps(otherGaps) !== null &&
    new Set(extra.map(t => t.currency)).size === 1 &&
    (known || extra.every(t => Math.abs(t.absAmount - extra[0].absAmount) <= extra[0].absAmount * 0.12));
  const tolerance = cadence === "weekly" ? 1 : 3;
  const offCycle = others.some(date => !dates.some(d => {
    const gap = Math.abs(calendarDaysBetween(d, date));
    return gap <= tolerance || bridgeGapCadence(gap) === cadence;
  }));
  if (offCycle && !parallelPlan) score -= 30;
  return Math.max(0, score);
}

// Older releases did not store an explicit confirmation flag. Preserve
// resolved reviews conservatively; new confirmations are marked directly.
function scoreTrackedPlans(db: BankDatabase, subs: SubscriptionRow[], candidates: CandidateTx[]) {
  const history = indexMerchantHistory(candidates);
  const byId = new Map(candidates.map(tx => [tx.id, tx]));
  const scores = new Map<string, number>();
  for (const sub of subs) {
    if (sub.source !== "detected" || sub.cadence === "yearly" || sub.status === "ignored") continue;
    if (sub.detection_reason === sub.cadence + "_recurring") {
      if (db.get("SELECT 1 FROM financial_alerts WHERE entity_id = ? AND dedup_key = ? AND status = 'resolved'",
        [sub.entity_id, "sub:new:" + sub.id])) continue;
    } else if (sub.detection_reason !== "scored_recurring" && sub.detection_reason !== "trial_auth_conversion") continue;
    const links = db.all<{transaction_id: string}>(
      "SELECT transaction_id FROM subscription_transactions WHERE subscription_id = ? ORDER BY charge_date", [sub.id]);
    const series = links.map(l => byId.get(l.transaction_id))
      .filter((t): t is CandidateTx => !!t && t.entity_id === sub.entity_id);
    if (!series.length || series.length !== links.length) continue;
    if (series.some(isNonSubscriptionRetailOrHousing)) scores.set(sub.id, 0);
    else if (sub.detection_reason === "trial_auth_conversion") {
      if (!credibleTrial(series[0], series.slice(1))) scores.set(sub.id, 0);
    } else if (sub.status === "active" || sub.status === "pending_confirmation") {
      scores.set(sub.id, recurrenceScore(series, history(series[0]), sub.cadence));
    }
  }
  return scores;
}

// Legacy releases guessed a yearly plan from the cost of one charge. Keep
// its evidence and identity, but let the normal detector reconsider it.
function isAmountOnlyGuess(s: SubscriptionRow, links: {transaction_id: string}[],
  byId: Map<string, CandidateTx>) {
  if (s.source !== "detected" || s.status !== "pending_confirmation" ||
      s.cadence !== "yearly" || s.detection_reason !== "single_possible_annual" ||
      links.length !== 1) return false;
  const tx = byId.get(links[0].transaction_id);
  return !!tx && tx.entity_id === s.entity_id && tx.account_id === s.account_id &&
    !EXPLICIT_ANNUAL_CUE_RE.test([tx.merchant_name, tx.description].join(" "));
}

type IgnoreRule = Pick<SubscriptionRow, "entity_id" | "account_id" | "status" |
  "merchant_key" | "currency" | "price_anchor_cents">;

function ignoredPlanFilter(subs: IgnoreRule[]) {
  const ignored = subs.filter(s => s.status === "ignored");
  return (
    entityId: string,
    merchantKey: string,
    currency: string,
    amount: number,
    accountId?: string
  ): boolean => {
    return ignored.some((s) => {
      const sameOwner =
        s.entity_id === entityId || (accountId !== undefined && s.account_id === accountId);
      if (!sameOwner || s.merchant_key !== merchantKey) return false;
      if (s.currency.toUpperCase() !== currency.toUpperCase()) return false;
      if (s.price_anchor_cents === null) return true;
      const anchor = s.price_anchor_cents / 100;
      return Math.abs(amount - anchor) / Math.max(0.01, anchor) <= 0.15;
    });
  };
}

// Monthly plans can miss up to two invoices during a card change. Match
// near actual billing dates, never an arbitrary charge in the intervening gap.
function nearLaterCycle(expected: string, actual: string): boolean {
  return [1, 2].some(n => Math.abs(calendarDaysBetween(addMonthsIso(expected, n), actual)) <= 7);
}

function canSwitchPrice(fx: FxRateService | null, tx: CandidateTx,
  prior: number, currency: string, flexible: boolean): boolean {
  const converted = convertAmount(fx, tx.absAmount, tx.currency, currency, tx.booking_date);
  return converted !== null && Math.abs(converted - prior) / Math.max(0.01, prior) <= (flexible ? 0.35 : 0.12);
}

function detectClustersFromUnlinked(
  unlinked: CandidateTx[],
  fx: FxRateService | null,
  baseCurrency: string,
  asOfDate: string,
  isSuppressedByIgnored: (entityId: string, merchantKey: string, currency: string, amount: number) => boolean,
  existingMerchantsByEntity: Set<string>,
  allCandidates: CandidateTx[] = unlinked
): DetectedClusterResult[] {
  const history = indexMerchantHistory(allCandidates);
  const detected: DetectedClusterResult[] = [];
  const byGroup = new Map<string, CandidateTx[]>();
  const byMerchant = new Map<string, CandidateTx[]>();
  for (const tx of unlinked) {
    const key = `${tx.entity_id}||${tx.merchantKey}`;
    const group = byMerchant.get(key) ?? [];
    group.push(tx);
    byMerchant.set(key, group);
  }

  for (const [key, series] of byMerchant) {
    // Only collapse an unambiguous single monthly sequence. If any charge
    // overlaps, leave the regular per-card and multi-tier logic in charge.
    series.sort((a,b) => a.booking_date.localeCompare(b.booking_date));
    const first = series[0];
    const last = series[series.length - 1];
    if (series.length >= 3 && new Set(series.map(t => t.account_id)).size > 1 &&
        !existingMerchantsByEntity.has(key) && history(first).length === series.length &&
        first.merchantKey !== "apple.com/bill" &&
        !series.some(t => isNonSubscriptionRetailOrHousing(t) ||
          isSuppressedByIgnored(t.entity_id, t.merchantKey, t.currency, t.absAmount))) {
      const flexible = series.some(hasSubscriptionEvidence);
      const gaps = series.slice(1).map((tx,i) => calendarDaysBetween(series[i].booking_date, tx.booking_date));
      const consistent = series.slice(1).every((tx,i) =>
        canSwitchPrice(fx, tx, series[i].absAmount, series[i].currency, flexible));
      const monthly = inferCadenceFromGaps(gaps) === "monthly" ||
        (flexible && gaps.filter(g => bridgeGapCadence(g) !== "monthly").length === 1 &&
          gaps.every((gap,i) => bridgeGapCadence(gap) === "monthly" ||
            (series[i].account_id !== series[i+1].account_id &&
              nearLaterCycle(addMonthsIso(series[i].booking_date, 1), series[i+1].booking_date))));
      const score = monthly && consistent ? recurrenceScore(series, series, "monthly") : 0;
      if (score >= REVIEW_SCORE) {
        const anchor = computeAnchorDay(series.map(t => t.booking_date));
        const due = addMonthsIso(last.booking_date, 1, anchor);
        detected.push({
          entityId: last.entity_id, accountId: last.account_id, merchantClean: last.cleanedMerchant,
          merchantKey: last.merchantKey, currency: last.currency, cadence: "monthly",
          amountNative: round2(last.absAmount), firstSeenDate: first.booking_date,
          lastChargeDate: last.booking_date, nextExpectedDate: due, category: last.category,
          txs: series, detectionReason: "scored_recurring",
          initialStatus: calendarDaysBetween(due, asOfDate) > cadenceGraceDays("monthly")
            ? "possibly_cancelled" : score >= ACTIVE_SCORE ? "active" : "pending_confirmation",
        });
        continue;
      }
    }
    for (const tx of series) {
      const groupKey = JSON.stringify([key, tx.account_id, tx.currency]);
      const group = byGroup.get(groupKey) ?? [];
      group.push(tx);
      byGroup.set(groupKey, group);
    }
  }

  for (const groupTxs of byGroup.values()) {
    groupTxs.sort((a, b) => a.booking_date.localeCompare(b.booking_date) || a.id.localeCompare(b.id));

    // Step 1: Greedy price clustering within ±12%
    interface PriceCluster {
      txs: CandidateTx[];
      medianAmt: number;
      firstDate: string;
      lastDate: string;
      priceHike?: {
        previousMedian: number;
        newAmount: number;
        chargeDate: string;
        txId: string;
      };
    }

    const clusters: PriceCluster[] = [];
    for (const tx of groupTxs) {
      let bestCluster: PriceCluster | null = null;
      let bestDiff = Infinity;
      for (const cl of clusters) {
        const rel = Math.abs(tx.absAmount - cl.medianAmt) / Math.max(0.01, cl.medianAmt);
        if (rel <= 0.12 && rel < bestDiff) {
          bestDiff = rel;
          bestCluster = cl;
        }
      }
      if (bestCluster) {
        bestCluster.txs.push(tx);
        bestCluster.medianAmt = median(bestCluster.txs.map((t) => t.absAmount));
        bestCluster.lastDate = tx.booking_date;
      } else {
        clusters.push({
          txs: [tx],
          medianAmt: tx.absAmount,
          firstDate: tx.booking_date,
          lastDate: tx.booking_date,
        });
      }
    }

    // Step 2: Temporal-disjoint price-hike merge (e.g. backfill Netflix 49,49 -> 65,65)
    let mergedAny = true;
    while (mergedAny && clusters.length >= 2) {
      mergedAny = false;
      clusters.sort((a, b) => a.firstDate.localeCompare(b.firstDate));

      outer: for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
          const c1 = clusters[i];
          const c2 = clusters[j];
          // Must be strictly non-overlapping in time
          if (c1.lastDate >= c2.firstDate) continue;

          const bridgeGap = calendarDaysBetween(c1.lastDate, c2.firstDate);
          const bridgeCadence = bridgeGapCadence(bridgeGap);
          if (!bridgeCadence) continue;

          const ratio = c2.medianAmt / Math.max(0.01, c1.medianAmt);
          if (ratio < 0.4 || ratio > 2.5) continue;

          // Check billing day consistency for monthly/quarterly/yearly
          if (bridgeCadence !== "weekly") {
            const c1Day = computeAnchorDay(c1.txs.map((t) => t.booking_date));
            if (!matchesDayOfMonthWithTolerance(c2.firstDate, c1Day, 4)) continue;
          }

          // Check internal cadence compatibility of each sub-cluster if >= 2 dates
          const unique1 = c1.txs.filter((t, idx, arr) => idx === 0 || t.booking_date !== arr[idx - 1].booking_date);
          const unique2 = c2.txs.filter((t, idx, arr) => idx === 0 || t.booking_date !== arr[idx - 1].booking_date);
          if (unique1.length >= 2) {
            const g1 = unique1.slice(1).map((t, k) => calendarDaysBetween(unique1[k].booking_date, t.booking_date));
            if (inferCadenceFromGaps(g1) !== bridgeCadence) continue;
          }
          if (unique2.length >= 2) {
            const g2 = unique2.slice(1).map((t, k) => calendarDaysBetween(unique2[k].booking_date, t.booking_date));
            if (inferCadenceFromGaps(g2) !== bridgeCadence) continue;
          }

          // Merge c2 into c1
          const priorAmounts = c1.txs.map((t) => t.absAmount);
          const hikeCheck = detectPriceHikeOverHistory(
            priorAmounts,
            c2.txs[0].absAmount,
            c2.txs[0].currency,
            baseCurrency
          );

          const mergedTxs = [...c1.txs, ...c2.txs].sort(
            (a, b) => a.booking_date.localeCompare(b.booking_date) || a.id.localeCompare(b.id)
          );
          c1.txs = mergedTxs;
          c1.medianAmt = c2.medianAmt; // latest tier's median
          c1.lastDate = c2.lastDate;
          if (hikeCheck.isHike) {
            c1.priceHike = {
              previousMedian: hikeCheck.prevMedian,
              newAmount: c2.txs[0].absAmount,
              chargeDate: c2.txs[0].booking_date,
              txId: c2.txs[0].id,
            };
          } else if (c2.priceHike) {
            c1.priceHike = c2.priceHike;
          }
          clusters.splice(j, 1);
          mergedAny = true;
          break outer;
        }
      }
    }

    // Step 3: Evaluate each resulting cluster
    for (const cl of clusters) {
      const uniqueByDate = cl.txs.filter(
        (t, idx, arr) => idx === 0 || t.booking_date !== arr[idx - 1].booking_date
      );
      const latest = uniqueByDate[uniqueByDate.length - 1];
      const first = uniqueByDate[0];

      if (uniqueByDate.length >= 2) {
        const gaps = uniqueByDate
          .slice(1)
          .map((t, idx) => calendarDaysBetween(uniqueByDate[idx].booking_date, t.booking_date));
        let cadence = inferCadenceFromGaps(gaps);
        // A partial bank history may contain older isolated charges before
        // a stable run. Only use this fallback on one card at a fixed price.
        if (!cadence && cl.txs.length === uniqueByDate.length &&
            cl.txs.every(t => t.absAmount === latest.absAmount) && gaps.every(g => g >= 24)) {
          const lastBreak = gaps.findLastIndex(g => g > 45);
          const recent = gaps.slice(lastBreak + 1);
          if (lastBreak >= 0 && recent.length >= 4 && inferCadenceFromGaps(recent) === "monthly") {
            cadence = "monthly";
          }
        }
        if (!cadence) continue;

        // Exclude retail supermarkets/fuel/restaurants/housing rent from auto-detected subscriptions
        if (cl.txs.some((t) => isNonSubscriptionRetailOrHousing(t))) {
          continue;
        }

        // Weekly guards: require >= 3 occurrences, and >= 4 occ & <= 2% variance for retail/fuel/groceries/dining
        if (cadence === "weekly") {
          const retail = cl.txs.some((t) => isRetailWeeklyGuarded(t));
          if (retail) {
            const amts = uniqueByDate.map((t) => t.absAmount);
            const med = median(amts);
            const spread = med > 0 ? (Math.max(...amts) - Math.min(...amts)) / med : 1;
            if (uniqueByDate.length < 4 || spread > 0.02) continue;
          } else {
            if (uniqueByDate.length < 3) continue;
          }
        }

        if (isSuppressedByIgnored(latest.entity_id, latest.merchantKey, latest.currency, latest.absAmount)) {
          continue;
        }

        const anchorDay = computeAnchorDay(uniqueByDate.map((t) => t.booking_date));
        const nextExpected = stepRecurrenceDate(latest.booking_date, cadence, anchorDay);
        const daysOverdue = calendarDaysBetween(nextExpected, asOfDate);

        let initialStatus: "active" | "pending_confirmation" | "possibly_cancelled";
        if (cadence === "yearly") {
          initialStatus = daysOverdue > cadenceGraceDays("yearly") ? "possibly_cancelled" : "pending_confirmation";
        } else {
          const score = recurrenceScore(cl.txs, history(latest), cadence);
          if (score < REVIEW_SCORE) continue;
          initialStatus = daysOverdue > cadenceGraceDays(cadence) ? "possibly_cancelled"
            : score >= ACTIVE_SCORE ? "active" : "pending_confirmation";
        }

        const latestCategory =
          [...cl.txs].reverse().find((t) => t.category && t.category.trim())?.category ?? null;

        detected.push({
          entityId: latest.entity_id,
          accountId: latest.account_id,
          merchantClean: latest.cleanedMerchant,
          merchantKey: latest.merchantKey,
          currency: latest.currency,
          cadence,
          amountNative: round2(latest.absAmount),
          firstSeenDate: first.booking_date,
          lastChargeDate: latest.booking_date,
          nextExpectedDate: nextExpected,
          category: latestCategory,
          txs: cl.txs,
          detectionReason: cadence === "yearly" ? "yearly_recurring" : "scored_recurring",
          initialStatus,
          priceHike: cl.priceHike,
        });
      } else if (uniqueByDate.length === 1 && groupTxs.length === 1) {
        // Single-occurrence possible annual candidate
        const tx = uniqueByDate[0];
        if (isRetailWeeklyGuarded(tx) || isNonSubscriptionRetailOrHousing(tx)) continue;
        if (existingMerchantsByEntity.has(`${tx.entity_id}||${tx.merchantKey}`)) continue;
        if (isSuppressedByIgnored(tx.entity_id, tx.merchantKey, tx.currency, tx.absAmount)) continue;

        const daysSince = calendarDaysBetween(tx.booking_date, asOfDate);
        if (daysSince < 0 || daysSince > 365) continue;

        const eurAmt = toEurAmount(fx, tx.absAmount, tx.currency, tx.booking_date);
        if (eurAmt === null) continue;
        const rawText = `${tx.merchant_name ?? ""} ${tx.description ?? ""}`;
        const hasExplicitAnnual = EXPLICIT_ANNUAL_CUE_RE.test(rawText);
        // A single large charge may be prorated, prepaid or a one-off.
        if (!hasExplicitAnnual || eurAmt < 10) continue;

        detected.push({
          entityId: tx.entity_id,
          accountId: tx.account_id,
          merchantClean: tx.cleanedMerchant,
          merchantKey: tx.merchantKey,
          currency: tx.currency,
          cadence: "yearly",
          amountNative: round2(tx.absAmount),
          firstSeenDate: tx.booking_date,
          lastChargeDate: tx.booking_date,
          nextExpectedDate: addYearsIso(tx.booking_date, 1),
          category: tx.category,
          txs: [tx],
          detectionReason: "single_possible_annual",
          initialStatus: "pending_confirmation",
        });
      }
    }
  }

  return detected;
}

/**
 * Persistently updates detected subscriptions, converts matching trials, tracks price hikes,
 * handles card switches, flags duplicate services, transitions stale subscriptions to
 * `possibly_cancelled`, and generates renewal reminders.
 * Runs exclusively during sync/import/write flows (NEVER inside read-only MCP tool calls).
 */
export function refreshSubscriptions(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  options: RefreshSubscriptionsOptions = {}
): RefreshSubscriptionsResult {
  const asOfDate = options.asOfDate && isValidIsoDate(options.asOfDate)
    ? options.asOfDate
    : formatLocalDate();
  const now = db.nowIso();

  const stats: RefreshSubscriptionsResult = {
    newDetected: 0,
    trialsConverted: 0,
    renewalsMatched: 0,
    priceIncreases: 0,
    cardSwitches: 0,
    markedPossiblyCancelled: 0,
    recovered: 0,
    duplicateAlerts: 0,
    remindersSent: 0,
  };

  db.transaction(() => {
    const allCandidates = loadCandidateTransactions(db, {
      entity: options.entityId,
      dateTo: asOfDate,
    });

    // Prune stale subscription_transactions links whose transactions no longer qualify
    // (e.g. re-marked as internal transfer, P2P, one-off, non-booked, or moved to savings/investment)
    const staleLinks = db.all<{ subscription_id: string; transaction_id: string }>(
      `SELECT st.subscription_id, st.transaction_id
       FROM subscription_transactions st
       JOIN transactions t ON t.id = st.transaction_id
       JOIN accounts a ON a.id = t.account_id
       WHERE t.is_internal_transfer = 1
          OR t.is_person_transfer = 1
          OR t.is_one_off = 1
          OR t.status != 'booked'
          OR a.account_type IN ('savings', 'investment')`
    );
    if (staleLinks.length > 0) {
      const affectedSubIds = new Set<string>();
      for (const sl of staleLinks) {
        db.run(
          `DELETE FROM subscription_transactions WHERE subscription_id = ? AND transaction_id = ?`,
          [sl.subscription_id, sl.transaction_id]
        );
        affectedSubIds.add(sl.subscription_id);
      }
      purgeOrphanDetectedSubscriptions(db);
      for (const subId of affectedSubIds) {
        const subRow = db.get<SubscriptionRow>(`SELECT * FROM subscriptions WHERE id = ?`, [subId]);
        if (!subRow) continue;
        restoreRemainingCharges(db, subRow, now);
      }
    }

    const hiddenAccountIds = new Set(
      db.all<{ id: string }>(`SELECT id FROM accounts WHERE hidden = 1`).map((r) => r.id)
    );
    const isSubHidden = (s: SubscriptionRow): boolean =>
      Boolean(s.account_id && hiddenAccountIds.has(s.account_id));

    const storedSubs = options.entityId
      ? db.all<SubscriptionRow>(
          `SELECT * FROM subscriptions WHERE entity_id = ? ORDER BY created_at ASC`,
          [options.entityId]
        )
      : db.all<SubscriptionRow>(`SELECT * FROM subscriptions ORDER BY created_at ASC`);

    type SubLinkWithCcy = SubscriptionTransactionRow & { currency: string };
    const subLinks = db.all<SubLinkWithCcy>(
      `SELECT st.*, UPPER(t.currency) AS currency
       FROM subscription_transactions st
       JOIN transactions t ON t.id = st.transaction_id
       ORDER BY st.charge_date ASC`
    );

    const linkedTxIds = new Set<string>(subLinks.map((l) => l.transaction_id));
    const linksBySub = new Map<string, SubLinkWithCcy[]>();
    for (const link of subLinks) {
      const list = linksBySub.get(link.subscription_id) ?? [];
      list.push(link);
      linksBySub.set(link.subscription_id, list);
    }

    const byId = new Map(allCandidates.map(t => [t.id, t]));
    const reconsider = new Map<string, SubscriptionRow>();
    const subs = storedSubs.filter(sub => {
      const links = linksBySub.get(sub.id) ?? [];
      if (!isAmountOnlyGuess(sub, links, byId)) return true;
      resolveAlertByDedupKey(db, "sub:new:" + sub.id, sub.entity_id);
      reconsider.set(links[0].transaction_id, sub);
      return false;
    });

    const linkTx = (sub: SubscriptionRow, tx: CandidateTx) => {
      db.run(
        `INSERT OR IGNORE INTO subscription_transactions (subscription_id, transaction_id, amount_native, charge_date)
         VALUES (?, ?, ?, ?)`,
        [sub.id, tx.id, round2(tx.absAmount), tx.booking_date]
      );
      linkedTxIds.add(tx.id);
      const list = linksBySub.get(sub.id) ?? [];
      list.push({
        subscription_id: sub.id,
        transaction_id: tx.id,
        amount_native: round2(tx.absAmount),
        charge_date: tx.booking_date,
        currency: tx.currency.toUpperCase(),
      });
      list.sort((a, b) => a.charge_date.localeCompare(b.charge_date));
      linksBySub.set(sub.id, list);
    };

    const isSuppressedByIgnored = ignoredPlanFilter(subs);

    const getUnlinked = (): CandidateTx[] =>
      allCandidates.filter((c) => !linkedTxIds.has(c.id));

    // -------------------------------------------------------------------------
    // STAGE 1: Match active `trial` rows against unlinked debits
    // -------------------------------------------------------------------------
    for (const sub of subs) {
      if (sub.status !== "trial" || isSubHidden(sub)) continue;
      const baseDueDate = sub.trial_end_date ?? sub.next_expected_date ?? asOfDate;
      const minDate = addDaysIso(baseDueDate, -3);
      const maxDate = addDaysIso(baseDueDate, 14);
      const unlinked = getUnlinked();

      // Prefer exact account_id match, then fallback to same entity_id
      const matches = unlinked.filter((tx) => {
        if (sub.account_id ? tx.account_id !== sub.account_id && tx.entity_id !== sub.entity_id : tx.entity_id !== sub.entity_id) {
          return false;
        }
        const merchantMatched =
          tx.merchantKey === sub.merchant_key ||
          merchantsMatchForDedup(tx.cleanedMerchant, tx.description, sub.merchant_clean, sub.merchant_key);
        if (!merchantMatched) return false;
        if (tx.booking_date < minDate || tx.booking_date > maxDate) return false;
        const targetPrice = sub.trial_price_after ?? sub.amount_native;
        if (targetPrice && targetPrice > 0) {
          const txInSubCcy = convertAmount(fx, tx.absAmount, tx.currency, sub.currency, tx.booking_date);
          if (txInSubCcy === null) return false;
          const rel = Math.abs(txInSubCcy - targetPrice) / Math.max(0.01, targetPrice);
          if (rel > 0.2) return false;
        }
        return true;
      });

      matches.sort((a, b) => {
        const accA = sub.account_id && a.account_id === sub.account_id ? 0 : 1;
        const accB = sub.account_id && b.account_id === sub.account_id ? 0 : 1;
        if (accA !== accB) return accA - accB;
        return a.booking_date.localeCompare(b.booking_date);
      });

      const tx = matches[0];
      if (!tx) continue;

      linkTx(sub, tx);
      const nextExpected = stepRecurrenceDate(tx.booking_date, sub.cadence);
      const oldDue = sub.trial_end_date ?? sub.next_expected_date;

      sub.status = "active";
      sub.account_id = tx.account_id;
      sub.merchant_key = tx.merchantKey;
      sub.amount_native = round2(tx.absAmount);
      sub.currency = tx.currency;
      sub.price_anchor_cents = Math.round(tx.absAmount * 100);
      sub.first_seen_date = sub.first_seen_date ?? tx.booking_date;
      sub.last_charge_date = tx.booking_date;
      sub.next_expected_date = nextExpected;
      sub.category = sub.category ?? tx.category;
      sub.updated_at = now;

      db.run(
        `UPDATE subscriptions
         SET status = 'active', account_id = ?, merchant_key = ?, amount_native = ?, currency = ?,
             price_anchor_cents = ?, first_seen_date = ?, last_charge_date = ?,
             next_expected_date = ?, category = ?, updated_at = ?
         WHERE id = ?`,
        [
          sub.account_id,
          sub.merchant_key,
          sub.amount_native,
          sub.currency,
          sub.price_anchor_cents,
          sub.first_seen_date,
          sub.last_charge_date,
          sub.next_expected_date,
          sub.category,
          now,
          sub.id,
        ]
      );

      if (oldDue) {
        resolveAlertByDedupKey(db, `sub:reminder:${sub.id}:${oldDue}`, sub.entity_id);
      }
      upsertFinancialAlert(db, {
        entityId: sub.entity_id,
        kind: "trial_converted",
        severity: "warning",
        title: `Free trial converted to paid: ${sub.merchant_clean}`,
        message: `${sub.merchant_clean} charged ${sub.amount_native.toFixed(2)} ${sub.currency} on ${tx.booking_date}. It is now tracked as a ${sub.cadence} subscription (next renewal ${nextExpected}).`,
        relatedType: "subscription",
        relatedId: sub.id,
        dedupKey: `sub:trial_converted:${sub.id}:${tx.id}`,
        metadata: {
          subscriptionId: sub.id,
          transactionId: tx.id,
          amount: sub.amount_native,
          currency: sub.currency,
          chargeDate: tx.booking_date,
        },
      });
      stats.trialsConverted++;
    }

    // -------------------------------------------------------------------------
    // STAGE 2: Multi-tier safe renewal matching (Pass 2A -> Pass 2B -> Pass 2C)
    // -------------------------------------------------------------------------
    const applyRenewalMatch = (
      sub: SubscriptionRow,
      tx: CandidateTx,
      opts: { isCardSwitch?: boolean } = {}
    ) => {
      const priorLinks = linksBySub.get(sub.id) ?? [];
      // Filter to SAME currency (prevents false price_increase after cross-currency card switch)
      // and exclude small trial auth charges (< 35% of current price) from trailing median
      const priorFullAmounts = priorLinks
        .filter((l) => l.currency === tx.currency.toUpperCase())
        .map((l) => l.amount_native)
        .filter((a) => a >= sub.amount_native * 0.35);

      const wasPossiblyCancelled = sub.status === "possibly_cancelled";
      const oldDue = sub.next_expected_date;

      // Check price hike before mutating sub.amount_native
      if ((!opts.isCardSwitch || tx.currency === sub.currency) && (priorFullAmounts.length > 0 || tx.currency === sub.currency.toUpperCase())) {
        const hike = detectPriceHikeOverHistory(
          priorFullAmounts.length > 0 ? priorFullAmounts : [sub.amount_native],
          tx.absAmount,
          tx.currency,
          baseCurrency
        );
        if (hike.isHike && calendarDaysBetween(tx.booking_date, asOfDate) <= 90) {
          upsertFinancialAlert(db, {
            entityId: sub.entity_id,
            kind: "price_increase",
            severity: "warning",
            title: `Price increase: ${sub.merchant_clean}`,
            message: `${sub.merchant_clean} increased from ${hike.prevMedian.toFixed(2)} to ${tx.absAmount.toFixed(2)} ${tx.currency} (+${Math.round(hike.pctIncrease * 100)}%) on ${tx.booking_date}.`,
            relatedType: "subscription",
            relatedId: sub.id,
            dedupKey: `sub:price_increase:${sub.id}:${tx.id}`,
            metadata: {
              subscriptionId: sub.id,
              transactionId: tx.id,
              previousAmount: hike.prevMedian,
              newAmount: round2(tx.absAmount),
              currency: tx.currency,
              pctIncrease: round2(hike.pctIncrease * 100),
            },
          });
          stats.priceIncreases++;
        }
      }

      linkTx(sub, tx);
      const updatedLinks = linksBySub.get(sub.id) ?? [];
      const allDates = updatedLinks.map((l) => l.charge_date);
      const anchorDay = computeAnchorDay(allDates);
      const latestDate = allDates[allDates.length - 1] ?? tx.booking_date;
      const nextExpected = stepRecurrenceDate(latestDate, sub.cadence, anchorDay);

      if (wasPossiblyCancelled) {
        sub.status = "active";
        stats.recovered++;
      }
      if (opts.isCardSwitch) {
        sub.account_id = tx.account_id;
        sub.currency = tx.currency;
        stats.cardSwitches++;
      } else if (!sub.account_id) {
        sub.account_id = tx.account_id;
      }

      sub.amount_native = round2(tx.absAmount);
      sub.price_anchor_cents = Math.round(tx.absAmount * 100);
      sub.first_seen_date = sub.first_seen_date ?? allDates[0] ?? tx.booking_date;
      sub.last_charge_date = latestDate;
      sub.next_expected_date = nextExpected;
      sub.category = sub.category ?? tx.category;
      sub.updated_at = now;

      db.run(
        `UPDATE subscriptions
         SET status = ?, account_id = ?, amount_native = ?, currency = ?,
             price_anchor_cents = ?, first_seen_date = ?, last_charge_date = ?,
             next_expected_date = ?, category = ?, updated_at = ?
         WHERE id = ?`,
        [
          sub.status,
          sub.account_id,
          sub.amount_native,
          sub.currency,
          sub.price_anchor_cents,
          sub.first_seen_date,
          sub.last_charge_date,
          sub.next_expected_date,
          sub.category,
          now,
          sub.id,
        ]
      );

      if (oldDue) {
        resolveAlertByDedupKey(db, `sub:reminder:${sub.id}:${oldDue}`, sub.entity_id);
      }
      stats.renewalsMatched++;
    };

    const renewableSubs = () =>
      subs.filter(
        (s) =>
          !isSubHidden(s) &&
          (s.status === "active" ||
            s.status === "pending_confirmation" ||
            s.status === "possibly_cancelled")
      );

    // Process each charge chronologically so a later renewal on the original
    // card cannot consume the next cycle before an intervening card switch.
    const renewalHistory = indexMerchantHistory(allCandidates);
    const plansFor = (tx: CandidateTx) =>
      renewableSubs().filter(s => s.entity_id === tx.entity_id && s.merchant_key === tx.merchantKey);
    const switchTarget = (tx: CandidateTx, plans: SubscriptionRow[]) => {
      // 2C: switching cards requires one possible plan and one payment in
      // the cycle. Do not mix parallel plans, split bills or retail visits.
      if (plans.some(s => s.account_id === tx.account_id) || isNonSubscriptionRetailOrHousing(tx)) return;
      const switches = plans.filter(s => {
        if (!s.account_id || !s.last_charge_date || !s.next_expected_date) return false;
        if (calendarDaysBetween(s.last_charge_date, tx.booking_date) < cadenceMinGapDays(s.cadence)) return false;
        const flexible = s.cadence === "monthly" && s.merchant_key !== "apple.com/bill" &&
          (s.source !== "detected" || s.detection_reason === "user_confirmed" || hasSubscriptionEvidence(tx));
        // Reactivation advances the reminder, even if a statement covering
        // the intervening cycles has yet to arrive from the new bank.
        const expected = flexible && calendarDaysBetween(s.last_charge_date, s.next_expected_date) > 45 &&
            tx.booking_date < addDaysIso(s.next_expected_date, -cadenceGraceDays(s.cadence))
          ? addMonthsIso(s.last_charge_date, 1) : s.next_expected_date;
        const diff = calendarDaysBetween(expected, tx.booking_date);
        if (diff < -cadenceGraceDays(s.cadence)) return false;
        if (diff > cadenceGraceDays(s.cadence) + 14 &&
            !(flexible && nearLaterCycle(expected, tx.booking_date))) return false;
        if (!canSwitchPrice(fx, tx, s.amount_native, s.currency, flexible)) return false;
        return !renewalHistory(tx).some(other => other.id !== tx.id &&
          Math.abs(calendarDaysBetween(other.booking_date, tx.booking_date)) < cadenceMinGapDays(s.cadence));
      });
      return switches.length === 1 ? switches[0] : undefined;
    };
    for (const tx of getUnlinked()) {
      if (isSuppressedByIgnored(tx.entity_id, tx.merchantKey, tx.currency, tx.absAmount, tx.account_id)) continue;
      const plans = plansFor(tx);
      const eligible = plans.filter(s => !s.last_charge_date ||
        calendarDaysBetween(s.last_charge_date, tx.booking_date) >= cadenceMinGapDays(s.cadence));
      const sameCard = eligible.filter(s => (!s.account_id || s.account_id === tx.account_id) &&
        s.currency.toUpperCase() === tx.currency);
      const priceDiff = (s: SubscriptionRow) =>
        Math.abs(tx.absAmount - s.amount_native) / Math.max(0.01, s.amount_native);
      const dueDiff = (s: SubscriptionRow) => s.next_expected_date
        ? Math.abs(calendarDaysBetween(s.next_expected_date, tx.booking_date)) : Infinity;

      // 2A: prefer close prices, then the closest due date for sibling plans.
      const tight = sameCard.filter(s => priceDiff(s) <= 0.15);
      if (tight.length) {
        tight.sort((a,b) => Math.abs(priceDiff(a) - priceDiff(b)) > 0.005
          ? priceDiff(a) - priceDiff(b) : dueDiff(a) - dueDiff(b));
        applyRenewalMatch(tight[0], tx);
        continue;
      }

      // 2B: allow larger changes only for a single due plan on this card.
      const due = sameCard.filter(s => s.last_charge_date && dueDiff(s) <= cadenceGraceDays(s.cadence) + 7);
      if (due.length === 1) {
        const plan = due[0];
        const ratio = tx.absAmount / Math.max(0.01, plan.amount_native);
        // Prefer a regular renewal over an earlier add-on in the same cycle.
        if (renewalHistory(tx).some(other => other.id !== tx.id && !linkedTxIds.has(other.id) &&
            other.account_id === tx.account_id && other.currency === tx.currency &&
            other.booking_date >= tx.booking_date &&
            calendarDaysBetween(tx.booking_date, other.booking_date) < cadenceMinGapDays(plan.cadence) &&
            Math.abs(other.absAmount - plan.amount_native) <= plan.amount_native * 0.15)) continue;
        if (ratio >= 0.35 && ratio <= 2.5) {
          applyRenewalMatch(plan, tx);
          continue;
        }
      }

      const match = switchTarget(tx, plans);
      if (match) applyRenewalMatch(match, tx, { isCardSwitch: true });
    }

    // Pass 2D (Historical Backfill): Attach older statement-imported charges (booking_date < first_seen_date)
    // onto existing subscriptions so backfilling older PDFs/CSVs never creates duplicate subscriptions!
    const historicalUnlinked = [...getUnlinked()].sort(
      (a, b) => b.booking_date.localeCompare(a.booking_date) || a.id.localeCompare(b.id)
    );
    for (const tx of historicalUnlinked) {
      const matchingSubs = renewableSubs().filter((s) => {
        if (!s.first_seen_date || tx.booking_date >= s.first_seen_date) return false;
        if (s.account_id ? s.account_id !== tx.account_id : s.entity_id !== tx.entity_id) return false;
        if (s.merchant_key !== tx.merchantKey) return false;
        if (s.currency.toUpperCase() !== tx.currency) return false;
        const gapBefore = calendarDaysBetween(tx.booking_date, s.first_seen_date);
        if (gapBefore < cadenceMinGapDays(s.cadence)) return false;
        const relPrice = Math.abs(tx.absAmount - s.amount_native) / Math.max(0.01, s.amount_native);
        return relPrice <= 0.25;
      });
      if (matchingSubs.length === 0) continue;
      matchingSubs.sort((a, b) => {
        const ra = Math.abs(tx.absAmount - a.amount_native) / Math.max(0.01, a.amount_native);
        const rb = Math.abs(tx.absAmount - b.amount_native) / Math.max(0.01, b.amount_native);
        return ra - rb;
      });
      const sub = matchingSubs[0];
      linkTx(sub, tx);
      sub.first_seen_date = tx.booking_date;
      sub.updated_at = now;
      db.run(
        `UPDATE subscriptions SET first_seen_date = ?, updated_at = ? WHERE id = ?`,
        [sub.first_seen_date, now, sub.id]
      );
    }

    // -------------------------------------------------------------------------
    // STAGE 3: Auth-to-full-charge free trial conversion (<=2 EUR -> 5-35d -> >=3x & >=5 EUR)
    // -------------------------------------------------------------------------
    const unlinkedByGroup = new Map<string, CandidateTx[]>();
    for (const tx of getUnlinked()) {
      const k = `${tx.entity_id}||${tx.account_id}||${tx.merchantKey}`;
      const list = unlinkedByGroup.get(k) ?? [];
      list.push(tx);
      unlinkedByGroup.set(k, list);
    }

    for (const group of unlinkedByGroup.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => a.booking_date.localeCompare(b.booking_date) || a.id.localeCompare(b.id));

      for (let i = 0; i < group.length; i++) {
        const small = group[i];
        if (linkedTxIds.has(small.id)) continue;
        if (isNonSubscriptionRetailOrHousing(small) || isRetailWeeklyGuarded(small)) continue;
        const smallEur = toEurAmount(fx, small.absAmount, small.currency, small.booking_date);
        if (smallEur === null || smallEur > 2.05) continue;

        const fullIdx = group.findIndex((cand, j) => {
          if (j <= i || linkedTxIds.has(cand.id)) return false;
          if (isNonSubscriptionRetailOrHousing(cand) || isRetailWeeklyGuarded(cand)) return false;
          const gap = calendarDaysBetween(small.booking_date, cand.booking_date);
          if (gap < 5 || gap > 35) return false;
          const fullEur = toEurAmount(fx, cand.absAmount, cand.currency, cand.booking_date);
          if (fullEur === null || fullEur < 5.0) return false;
          return smallEur === 0 ? fullEur >= 5.0 : fullEur >= smallEur * 3;
        });

        if (fullIdx < 0) continue;
        const full = group[fullIdx];
        if (
          isSuppressedByIgnored(
            full.entity_id,
            full.merchantKey,
            full.currency,
            full.absAmount,
            full.account_id
          )
        ) {
          continue;
        }
        // Skip if an active subscription already exists for this exact account+merchant+currency+price
        const alreadyTracked = subs.some(
          (s) =>
            s.entity_id === full.entity_id &&
            s.account_id === full.account_id &&
            s.merchant_key === full.merchantKey &&
            s.currency.toUpperCase() === full.currency &&
            s.status !== "ignored" &&
            Math.abs(s.amount_native - full.absAmount) / Math.max(0.01, full.absAmount) <= 0.15
        );
        if (alreadyTracked) continue;

        // Gather any subsequent matching full-price charges in this backfill group so we infer true cadence
        // and link them onto the SAME subscription instead of letting Stage 4 spawn a duplicate!
        const fullSeries: CandidateTx[] = [full];
        for (let k = fullIdx + 1; k < group.length; k++) {
          const next = group[k];
          if (linkedTxIds.has(next.id)) continue;
          if (next.currency !== full.currency) continue;
          const rel = Math.abs(next.absAmount - full.absAmount) / Math.max(0.01, full.absAmount);
          if (rel <= 0.15) {
            fullSeries.push(next);
          }
        }
        if (!credibleTrial(small, fullSeries)) continue;
        let inferredCadence: RecurrenceCadence = "monthly";
        if (fullSeries.length >= 2) {
          const gaps = fullSeries
            .slice(1)
            .map((t, idx) => calendarDaysBetween(fullSeries[idx].booking_date, t.booking_date));
          const detectedCad = inferCadenceFromGaps(gaps);
          if (detectedCad) inferredCadence = detectedCad;
        }

        const latestFull = fullSeries[fullSeries.length - 1];
        const anchorDay = computeAnchorDay(fullSeries.map((t) => t.booking_date));
        const subId = `sub_${crypto.randomBytes(6).toString("hex")}`;
        const nextExpected = stepRecurrenceDate(latestFull.booking_date, inferredCadence, anchorDay);
        const daysOverdue = calendarDaysBetween(nextExpected, asOfDate);
        const initialStatus: SubscriptionStatus =
          daysOverdue > cadenceGraceDays(inferredCadence) ? "possibly_cancelled" : "active";

        const newSub: SubscriptionRow = {
          id: subId,
          entity_id: full.entity_id,
          account_id: full.account_id,
          merchant_clean: full.cleanedMerchant,
          merchant_key: full.merchantKey,
          amount_native: round2(latestFull.absAmount),
          currency: full.currency,
          cadence: inferredCadence,
          status: initialStatus,
          source: "detected",
          detection_reason: "trial_auth_conversion",
          price_anchor_cents: Math.round(latestFull.absAmount * 100),
          first_seen_date: small.booking_date,
          last_charge_date: latestFull.booking_date,
          next_expected_date: nextExpected,
          trial_end_date: full.booking_date,
          trial_price_after: round2(full.absAmount),
          reminder_days_before: defaultReminderDays(inferredCadence),
          category: full.category,
          priority: null,
          user_note: null,
          last_reminded_for_date: null,
          created_at: now,
          updated_at: now,
        };

        db.run(
          `INSERT INTO subscriptions (
            id, entity_id, account_id, merchant_clean, merchant_key, amount_native, currency,
            cadence, status, source, detection_reason, price_anchor_cents,
            first_seen_date, last_charge_date, next_expected_date, trial_end_date, trial_price_after,
            reminder_days_before, category, priority, user_note, last_reminded_for_date, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
          [
            newSub.id,
            newSub.entity_id,
            newSub.account_id,
            newSub.merchant_clean,
            newSub.merchant_key,
            newSub.amount_native,
            newSub.currency,
            newSub.cadence,
            newSub.status,
            newSub.source,
            newSub.detection_reason,
            newSub.price_anchor_cents,
            newSub.first_seen_date,
            newSub.last_charge_date,
            newSub.next_expected_date,
            newSub.trial_end_date,
            newSub.trial_price_after,
            newSub.reminder_days_before,
            newSub.category,
            now,
            now,
          ]
        );
        subs.push(newSub);
        linkTx(newSub, small);
        for (const ftx of fullSeries) {
          linkTx(newSub, ftx);
        }

        stats.newDetected++;
        if (initialStatus !== "active" || calendarDaysBetween(full.booking_date, asOfDate) > 90) continue;
        upsertFinancialAlert(db, {
          entityId: newSub.entity_id,
          kind: "trial_converted",
          severity: "warning",
          title: `Trial converted to paid plan: ${newSub.merchant_clean}`,
          message: `Small authorization charge (${small.absAmount.toFixed(2)} ${small.currency} on ${small.booking_date}) was followed by ${full.absAmount.toFixed(2)} ${full.currency} on ${full.booking_date}.`,
          relatedType: "subscription",
          relatedId: newSub.id,
          dedupKey: `sub:trial_converted_auth:${newSub.id}:${full.id}`,
          metadata: {
            subscriptionId: newSub.id,
            authTransactionId: small.id,
            fullTransactionId: full.id,
            amount: newSub.amount_native,
            currency: newSub.currency,
          },
        });
        stats.trialsConverted++;
      }
    }

    // -------------------------------------------------------------------------
    // STAGE 4: Detect new recurring subscriptions & single-occurrence annual candidates
    // -------------------------------------------------------------------------
    const existingMerchantsByEntity = new Set<string>(
      subs
        .filter((s) => s.status !== "ignored")
        .map((s) => `${s.entity_id}||${s.merchant_key}`)
    );

    const newlyDetected = detectClustersFromUnlinked(
      allCandidates.filter(tx => !linkedTxIds.has(tx.id) || reconsider.has(tx.id)),
      fx,
      baseCurrency,
      asOfDate,
      isSuppressedByIgnored,
      existingMerchantsByEntity,
      allCandidates
    );

    const created = new Map<SubscriptionRow, DetectedClusterResult>();
    for (const det of newlyDetected) {
      const prior = det.txs.flatMap(t => reconsider.get(t.id) ?? []);
      if (prior.length > 1) continue; // Never merge multiple old records implicitly.
      const legacy = prior[0];
      const subId = legacy?.id ?? `sub_${crypto.randomBytes(6).toString("hex")}`;
      const remDays = defaultReminderDays(det.cadence);
      let newSub: SubscriptionRow = {
        id: subId,
        entity_id: det.entityId,
        account_id: det.accountId,
        merchant_clean: det.merchantClean,
        merchant_key: det.merchantKey,
        amount_native: det.amountNative,
        currency: det.currency,
        cadence: det.cadence,
        status: det.initialStatus,
        source: "detected",
        detection_reason: det.detectionReason,
        price_anchor_cents: Math.round(det.amountNative * 100),
        first_seen_date: det.firstSeenDate,
        last_charge_date: det.lastChargeDate,
        next_expected_date: det.nextExpectedDate,
        trial_end_date: null,
        trial_price_after: null,
        reminder_days_before: remDays,
        category: det.category,
        priority: null,
        user_note: null,
        last_reminded_for_date: null,
        created_at: now,
        updated_at: now,
      };

      if (legacy) {
        // Only reclassify the unconfirmed guess. Retain the original link,
        // user note, reminder preferences, priority and any assigned category.
        db.run(
          `UPDATE subscriptions SET account_id = ?, currency = ?, amount_native = ?, cadence = ?, status = ?,
             detection_reason = ?, price_anchor_cents = ?, first_seen_date = ?,
             last_charge_date = ?, next_expected_date = ?, updated_at = ?
           WHERE id = ? AND status = 'pending_confirmation'
             AND detection_reason = 'single_possible_annual'`,
          [newSub.account_id, newSub.currency, newSub.amount_native, newSub.cadence, newSub.status, newSub.detection_reason,
           newSub.price_anchor_cents, newSub.first_seen_date, newSub.last_charge_date,
           newSub.next_expected_date, now, subId]
        );
        newSub = db.get<SubscriptionRow>("SELECT * FROM subscriptions WHERE id = ?", [subId])!;
      } else {
        db.run(
          `INSERT INTO subscriptions (
            id, entity_id, account_id, merchant_clean, merchant_key, amount_native, currency,
            cadence, status, source, detection_reason, price_anchor_cents,
            first_seen_date, last_charge_date, next_expected_date, trial_end_date, trial_price_after,
            reminder_days_before, category, priority, user_note, last_reminded_for_date, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL, NULL, NULL, ?, ?)`,
          [
            newSub.id,
            newSub.entity_id,
            newSub.account_id,
            newSub.merchant_clean,
            newSub.merchant_key,
            newSub.amount_native,
            newSub.currency,
            newSub.cadence,
            newSub.status,
            newSub.source,
            newSub.detection_reason,
            newSub.price_anchor_cents,
            newSub.first_seen_date,
            newSub.last_charge_date,
            newSub.next_expected_date,
            newSub.reminder_days_before,
            newSub.category,
            now,
            now,
          ]
        );
        stats.newDetected++;
      }
      subs.push(newSub);
      created.set(newSub, det);
      for (const tx of det.txs) {
        if (!reconsider.has(tx.id)) linkTx(newSub, tx);
      }
    }

    // -------------------------------------------------------------------------
    // A first import may reveal both an older recurring plan and a single
    // charge on the new card. Use the same safeguards without waiting for
    // another sync. Leave existing and parallel plans alone.
    if (created.size) {
      for (const tx of getUnlinked()) {
        const plans = plansFor(tx);
        if (plans.length !== 1 || plans[0].cadence !== "monthly" || !created.has(plans[0]) ||
            isSuppressedByIgnored(tx.entity_id, tx.merchantKey, tx.currency, tx.absAmount, tx.account_id)) continue;
        const match = switchTarget(tx, plans);
        if (match) applyRenewalMatch(match, tx, { isCardSwitch: true });
      }
    }

    // -------------------------------------------------------------------------
    // Re-evaluate historical detections and newly matched renewals. Keep
    // low-score links for audit/recovery, but suppress them in every report.
    const scores = scoreTrackedPlans(db, subs, allCandidates);
    for (const sub of subs) {
      const score = scores.get(sub.id);
      if (score === undefined || isSubHidden(sub)) continue;
      if (score < REVIEW_SCORE) {
        resolveAlertsByRelated(db, "subscription", sub.id, "trial_converted", sub.entity_id);
        resolveAlertsByRelated(db, "subscription", sub.id, "price_increase", sub.entity_id);
        if (sub.status === "possibly_cancelled") continue;
      }
      const next = score >= ACTIVE_SCORE ? "active" : "pending_confirmation";
      const changed = sub.status !== next;
      if (changed) {
        if (next !== "active") {
          resolveAlertsByRelated(db, "subscription", sub.id, "renewal_reminder", sub.entity_id);
        }
        sub.status = next;
        if (sub.detection_reason !== "trial_auth_conversion") sub.detection_reason = "scored_recurring";
        db.run("UPDATE subscriptions SET status = ?, detection_reason = ?, updated_at = ? WHERE id = ?",
          [next, sub.detection_reason, now, sub.id]);
      }
      if (created.has(sub)) continue;
      if (score < REVIEW_SCORE || (changed && next === "active")) {
        resolveAlertByDedupKey(db, "sub:new:" + sub.id, sub.entity_id);
      } else if (changed) {
        upsertFinancialAlert(db, {
          entityId: sub.entity_id, kind: "new_subscription", severity: "action_required",
          title: `Confirm ${sub.cadence} subscription: ${sub.merchant_clean}`,
          message: "Recurring payment needs confirmation before inclusion in fixed expenses.",
          relatedType: "subscription", relatedId: sub.id, dedupKey: "sub:new:" + sub.id,
        });
      }
    }

    // Announce the final card, currency and next due date after matching.
    for (const [newSub, det] of created) {
      if ((scores.get(newSub.id) ?? REVIEW_SCORE) < REVIEW_SCORE) continue;
      if (newSub.status === "pending_confirmation") {
        upsertFinancialAlert(db, {
          entityId: newSub.entity_id,
          kind: "new_subscription",
          severity: "action_required",
          title: `Confirm ${newSub.cadence} subscription: ${newSub.merchant_clean}`,
          message: `Detected possible ${newSub.cadence} subscription ${newSub.merchant_clean} (${newSub.amount_native.toFixed(2)} ${newSub.currency}, last charged ${newSub.last_charge_date}). Call review_subscription('${newSub.id}', 'confirm' | 'ignore').`,
          relatedType: "subscription",
          relatedId: newSub.id,
          dedupKey: `sub:new:${newSub.id}`,
          metadata: {
            subscriptionId: newSub.id,
            cadence: newSub.cadence,
            amount: newSub.amount_native,
            currency: newSub.currency,
            detectionReason: newSub.detection_reason,
          },
        });
      } else if (newSub.status === "active") {
        upsertFinancialAlert(db, {
          entityId: newSub.entity_id,
          kind: "new_subscription",
          severity: "info",
          title: `New ${newSub.cadence} subscription detected: ${newSub.merchant_clean}`,
          message: `${newSub.merchant_clean} (${newSub.amount_native.toFixed(2)} ${newSub.currency} ${newSub.cadence}, next expected ${newSub.next_expected_date}).`,
          relatedType: "subscription",
          relatedId: newSub.id,
          dedupKey: `sub:new:${newSub.id}`,
          metadata: {
            subscriptionId: newSub.id,
            cadence: newSub.cadence,
            amount: newSub.amount_native,
            currency: newSub.currency,
          },
        });
      }

      if (det.priceHike && newSub.status !== "possibly_cancelled" &&
          calendarDaysBetween(det.priceHike.chargeDate, asOfDate) <= 90) {
        const pct = Math.round(
          ((det.priceHike.newAmount - det.priceHike.previousMedian) /
            Math.max(0.01, det.priceHike.previousMedian)) *
            100
        );
        upsertFinancialAlert(db, {
          entityId: newSub.entity_id,
          kind: "price_increase",
          severity: "warning",
          title: `Price increase: ${newSub.merchant_clean}`,
          message: `${newSub.merchant_clean} increased from ${det.priceHike.previousMedian.toFixed(2)} to ${det.priceHike.newAmount.toFixed(2)} ${det.currency} (+${pct}%) on ${det.priceHike.chargeDate}.`,
          relatedType: "subscription",
          relatedId: newSub.id,
          dedupKey: `sub:price_increase:${newSub.id}:${det.priceHike.txId}`,
          metadata: {
            subscriptionId: newSub.id,
            transactionId: det.priceHike.txId,
            previousAmount: det.priceHike.previousMedian,
            newAmount: round2(det.priceHike.newAmount),
            currency: det.currency,
            pctIncrease: pct,
          },
        });
        stats.priceIncreases++;
      }
    }

    // STAGE 5A: Grace transition to `possibly_cancelled`
    // -------------------------------------------------------------------------
    for (const sub of subs) {
      if (isSubHidden(sub)) {
        resolveAlertsByRelated(db, "subscription", sub.id, "renewal_reminder", sub.entity_id);
        continue;
      }
      if ((sub.status === "active" || (sub.status === "pending_confirmation" && sub.detection_reason === "scored_recurring")) && sub.next_expected_date) {
        const daysOverdue = calendarDaysBetween(sub.next_expected_date, asOfDate);
        if (daysOverdue > cadenceGraceDays(sub.cadence)) {
          sub.status = "possibly_cancelled";
          sub.updated_at = now;
          db.run(
            `UPDATE subscriptions SET status = 'possibly_cancelled', updated_at = ? WHERE id = ?`,
            [now, sub.id]
          );
          resolveAlertsByRelated(db, "subscription", sub.id, "renewal_reminder", sub.entity_id);
          if (sub.detection_reason === "scored_recurring") {
            resolveAlertByDedupKey(db, "sub:new:" + sub.id, sub.entity_id);
          }
          stats.markedPossiblyCancelled++;
        }
      } else if (sub.status === "trial" && sub.trial_end_date) {
        const daysPastEnd = calendarDaysBetween(sub.trial_end_date, asOfDate);
        if (daysPastEnd > 14) {
          sub.status = "possibly_cancelled";
          sub.updated_at = now;
          db.run(
            `UPDATE subscriptions SET status = 'possibly_cancelled', updated_at = ? WHERE id = ?`,
            [now, sub.id]
          );
          resolveAlertsByRelated(db, "subscription", sub.id, "renewal_reminder", sub.entity_id);
          stats.markedPossiblyCancelled++;
        }
      }
    }

    for (const sub of subs) {
      if (sub.status === "ignored" || (sub.status === "possibly_cancelled" &&
          sub.last_charge_date && calendarDaysBetween(sub.last_charge_date, asOfDate) > 90)) {
        resolveAlertsByRelated(db, "subscription", sub.id, "price_increase", sub.entity_id);
        resolveAlertsByRelated(db, "subscription", sub.id, "trial_converted", sub.entity_id);
      }
    }

    // -------------------------------------------------------------------------
    // STAGE 5B: Duplicate service detection (overlapping recent billing cycle on 2+ visible accounts)
    // -------------------------------------------------------------------------
    const activeSubs = subs.filter(
      (s) =>
        !isSubHidden(s) &&
        (scores.get(s.id) ?? REVIEW_SCORE) >= REVIEW_SCORE &&
        (s.status === "active" || s.status === "pending_confirmation") &&
        s.account_id
    );
    const activeDuplicateKeys = new Set<string>();

    const subsByEntityMerchant = new Map<string, SubscriptionRow[]>();
    for (const s of activeSubs) {
      const k = `${s.entity_id}||${s.merchant_key}`;
      const list = subsByEntityMerchant.get(k) ?? [];
      list.push(s);
      subsByEntityMerchant.set(k, list);
    }

    for (const list of subsByEntityMerchant.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const s1 = list[i];
          const s2 = list[j];
          if (!s1.account_id || !s2.account_id || s1.account_id === s2.account_id) continue;

          // For multi-tier platform merchants like Apple.com/bill, require similar price (±25%)
          const s2InS1Ccy = convertAmount(fx, s2.amount_native, s2.currency, s1.currency, asOfDate);
          const similarPrice =
            s2InS1Ccy !== null &&
            Math.abs(s2InS1Ccy - s1.amount_native) / Math.max(0.01, s1.amount_native) <= 0.25;
          if (s1.merchant_key === "apple.com/bill" && !similarPrice) continue;

          // Strictly verify overlapping RECENT billing-cycle charges (not an ancient one-off or sequential card switch)
          const links1 = linksBySub.get(s1.id) ?? [];
          const links2 = linksBySub.get(s2.id) ?? [];
          const overlapWindow = Math.min(
            cadenceCycleOverlapDays(s1.cadence),
            cadenceCycleOverlapDays(s2.cadence)
          );
          const recencyCutoff = addDaysIso(asOfDate, -Math.max(90, overlapWindow * 2));
          const recentLinks1 = links1.filter((l) => l.charge_date >= recencyCutoff);
          const recentLinks2 = links2.filter((l) => l.charge_date >= recencyCutoff);
          const hasOverlap = recentLinks1.some((l1) =>
            recentLinks2.some((l2) => Math.abs(calendarDaysBetween(l1.charge_date, l2.charge_date)) <= overlapWindow)
          );
          if (!hasOverlap) continue;

          const accPair = [s1.account_id, s2.account_id].sort().join("+");
          const dedupKey = `sub:duplicate:${s1.entity_id}:${s1.merchant_key}:${accPair}`;
          activeDuplicateKeys.add(`${s1.entity_id}||${dedupKey}`);

          upsertFinancialAlert(db, {
            entityId: s1.entity_id,
            kind: "duplicate_service",
            severity: "warning",
            title: `Possible duplicate subscription: ${s1.merchant_clean}`,
            message: `${s1.merchant_clean} is being charged on two different accounts (${s1.amount_native.toFixed(2)} ${s1.currency} and ${s2.amount_native.toFixed(2)} ${s2.currency}) during the same billing cycle.`,
            relatedType: "subscription",
            relatedId: s1.id,
            dedupKey,
            metadata: {
              subscriptionIds: [s1.id, s2.id],
              accountIds: [s1.account_id, s2.account_id],
              merchantKey: s1.merchant_key,
            },
          });
          stats.duplicateAlerts++;
        }
      }
    }

    // Also check active sub on Account A overlapping an unlinked recent charge on Account B in the SAME cycle
    const remainingUnlinked = getUnlinked();
    for (const s1 of activeSubs) {
      if (!s1.account_id) continue;
      const links1 = linksBySub.get(s1.id) ?? [];
      if (links1.length === 0) continue;
      const overlapWindow = cadenceCycleOverlapDays(s1.cadence);
      const recencyCutoff = addDaysIso(asOfDate, -Math.max(90, overlapWindow * 2));
      const recentLinks1 = links1.filter((l) => l.charge_date >= recencyCutoff);
      if (recentLinks1.length === 0) continue;

      for (const tx of remainingUnlinked) {
        if (tx.entity_id !== s1.entity_id) continue;
        if (tx.merchantKey !== s1.merchant_key) continue;
        if (tx.account_id === s1.account_id) continue;
        if (tx.booking_date < recencyCutoff) continue;
        if (isSuppressedByIgnored(tx.entity_id, tx.merchantKey, tx.currency, tx.absAmount, tx.account_id)) {
          continue;
        }

        const txInS1Ccy = convertAmount(fx, tx.absAmount, tx.currency, s1.currency, tx.booking_date);
        if (txInS1Ccy === null) continue;
        const relDiff = Math.abs(txInS1Ccy - s1.amount_native) / Math.max(0.01, s1.amount_native);
        if (relDiff > 0.25) continue;

        const overlaps = recentLinks1.some(
          (l) => Math.abs(calendarDaysBetween(l.charge_date, tx.booking_date)) <= overlapWindow
        );
        if (!overlaps) continue;

        const accPair = [s1.account_id, tx.account_id].sort().join("+");
        const dedupKey = `sub:duplicate:${s1.entity_id}:${s1.merchant_key}:${accPair}`;
        const scopedKey = `${s1.entity_id}||${dedupKey}`;
        if (activeDuplicateKeys.has(scopedKey)) continue;
        activeDuplicateKeys.add(scopedKey);

        upsertFinancialAlert(db, {
          entityId: s1.entity_id,
          kind: "duplicate_service",
          severity: "warning",
          title: `Possible duplicate subscription: ${s1.merchant_clean}`,
          message: `${s1.merchant_clean} was charged ${tx.absAmount.toFixed(2)} ${tx.currency} on ${tx.account_alias} (${tx.booking_date}) in the same billing cycle as your active subscription on another account.`,
          relatedType: "subscription",
          relatedId: s1.id,
          dedupKey,
          metadata: {
            subscriptionIds: [s1.id],
            transactionId: tx.id,
            accountIds: [s1.account_id, tx.account_id],
          },
        });
        stats.duplicateAlerts++;
      }
    }

    // Auto-resolve stale duplicate_service alerts whose overlap no longer exists (entity-scoped)
    const openDupAlerts = options.entityId
      ? db.all<{ entity_id: string; dedup_key: string }>(
          `SELECT entity_id, dedup_key FROM financial_alerts WHERE kind = 'duplicate_service' AND status = 'open' AND entity_id = ?`,
          [options.entityId]
        )
      : db.all<{ entity_id: string; dedup_key: string }>(
          `SELECT entity_id, dedup_key FROM financial_alerts WHERE kind = 'duplicate_service' AND status = 'open'`
        );
    for (const row of openDupAlerts) {
      if (!activeDuplicateKeys.has(`${row.entity_id}||${row.dedup_key}`)) {
        resolveAlertByDedupKey(db, row.dedup_key, row.entity_id);
      }
    }

    // -------------------------------------------------------------------------
    // STAGE 5C: Renewal & Trial-ending reminders (visible accounts only)
    // -------------------------------------------------------------------------
    for (const sub of subs) {
      if (isSubHidden(sub)) continue;
      if (sub.status !== "active" && sub.status !== "trial") continue;
      if (sub.reminder_days_before === null || sub.reminder_days_before === undefined) continue;

      const dueDate =
        sub.status === "trial"
          ? (sub.trial_end_date ?? sub.next_expected_date)
          : sub.next_expected_date;
      if (!dueDate) continue;

      const daysUntil = calendarDaysBetween(asOfDate, dueDate);
      if (daysUntil < 0 || daysUntil > sub.reminder_days_before) continue;

      const amt = sub.status === "trial" ? (sub.trial_price_after ?? sub.amount_native) : sub.amount_native;
      const noteText = sub.user_note ? ` Note: ${sub.user_note}.` : "";
      const dedupKey = `sub:reminder:${sub.id}:${dueDate}`;

      upsertFinancialAlert(db, {
        entityId: sub.entity_id,
        kind: "renewal_reminder",
        severity: sub.status === "trial" ? "action_required" : "info",
        title:
          sub.status === "trial"
            ? `Free trial ending in ${daysUntil}d: ${sub.merchant_clean}`
            : `Upcoming renewal in ${daysUntil}d: ${sub.merchant_clean}`,
        message:
          sub.status === "trial"
            ? `${sub.merchant_clean} trial ends on ${dueDate} (${daysUntil} day(s) left) and converts to ${amt.toFixed(2)} ${sub.currency}/${sub.cadence}.${noteText} Decide whether to keep or cancel.`
            : `${sub.merchant_clean} renews on ${dueDate} (${daysUntil} day(s) left) for ${amt.toFixed(2)} ${sub.currency} (${sub.cadence}).${noteText} Ask whether to keep or cancel.`,
        relatedType: "subscription",
        relatedId: sub.id,
        dedupKey,
        metadata: {
          subscriptionId: sub.id,
          dueDate,
          daysUntil,
          amount: amt,
          currency: sub.currency,
          isTrial: sub.status === "trial",
        },
      });

      if (sub.last_reminded_for_date !== dueDate) {
        db.run(
          `UPDATE subscriptions SET last_reminded_for_date = ?, updated_at = ? WHERE id = ?`,
          [dueDate, now, sub.id]
        );
        stats.remindersSent++;
      }
    }
  });

  return stats;
}

export interface SubscriptionViewItem {
  id: string;
  entityId: string;
  entityName: string;
  entityKind: "personal" | "business";
  accountId: string | null;
  accountAlias: string | null;
  bankName: string | null;
  merchant: string;
  merchantKey: string;
  amountNative: number;
  currency: string;
  amountBase: number | null;
  cadence: RecurrenceCadence;
  monthlyEquivalentBase: number;
  annualEquivalentBase: number;
  status: SubscriptionStatus;
  source: string;
  detectionReason: string | null;
  confidenceScore?: number;
  category: string | null;
  priority: "essential" | "important" | "nice_to_have" | null;
  firstSeenDate: string | null;
  lastChargeDate: string | null;
  nextExpectedDate: string | null;
  daysUntilNext: number | null;
  trialEndDate: string | null;
  trialPriceAfter: number | null;
  reminderDaysBefore: number | null;
  userNote: string | null;
  occurrences: number;
}

/**
 * Strictly read-only subscription listing with filters for status, account, and entity.
 * Excludes subscriptions attached to hidden accounts.
 */
export function listSubscriptions(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: {
    emailEvidence?: EmailEvidence;
    status?: SubscriptionStatus | "all";
    accountId?: string;
    entity?: string;
    asOfDate?: string;
  } = {}
): {
  securityNotice: string;
  baseCurrency: string;
  entityScope: string;
  count: number;
  fxWarnings?: string[];
  subscriptions: SubscriptionViewItem[];
  emailReview?: ReturnType<typeof reconcileEmailEvidence>;
} {
  const scope = buildEntityScope(db, options.entity);
  const asOfDate = options.asOfDate && isValidIsoDate(options.asOfDate)
    ? options.asOfDate
    : formatLocalDate();

  const conds: string[] = [`(s.account_id IS NULL OR a.hidden = 0)`];
  const params: SQLInputValue[] = [];

  if (scope.sql) {
    conds.push(scope.sql);
    params.push(...scope.params);
  }
  if (options.accountId) {
    conds.push(`s.account_id = ?`);
    params.push(options.accountId);
  }
  if (!options.status) {
    conds.push(`s.status != 'ignored'`);
  }

  const rows = db.all<
    SubscriptionRow & {
      entity_name: string;
      entity_kind: "personal" | "business";
      account_alias: string | null;
      bank_name: string | null;
      occurrences: number;
    }
  >(
    `SELECT s.*, e.name AS entity_name, e.kind AS entity_kind,
            a.alias AS account_alias, a.bank_name,
            (SELECT COUNT(*) FROM subscription_transactions st WHERE st.subscription_id = s.id) AS occurrences
     FROM subscriptions s
     JOIN entities e ON e.id = s.entity_id
     LEFT JOIN accounts a ON a.id = s.account_id
     WHERE ${conds.join(" AND ")}
     ORDER BY
       CASE s.status
         WHEN 'trial' THEN 0
         WHEN 'pending_confirmation' THEN 1
         WHEN 'active' THEN 2
         WHEN 'possibly_cancelled' THEN 3
         ELSE 4
       END ASC,
       COALESCE(s.trial_end_date, s.next_expected_date, '9999-12-31') ASC`,
    params
  );

  const missingFx = new Set<string>();
  // Read-only clients must also see corrected totals before the next sync.
  if (options.emailEvidence && (!scope.entityId || options.status)) {
    throw new Error("Email review requires one entity and no status filter");
  }
  // Only inferred plans and email review need the complete debit history.
  const needsHistory = options.emailEvidence || rows.some(r => r.source === "detected");
  const candidates = needsHistory
    ? db.readOnce(["subscriptionHistory", options.entity, asOfDate], () =>
        loadCandidateTransactions(db, { entity: options.entity, dateTo: asOfDate }))
    : [];
  const scores = scoreTrackedPlans(db, rows, candidates);
  // Hide old amount-only guesses on read, without changing manual confirmations.
  const byId = new Map(candidates.map(tx => [tx.id, tx]));
  const subscriptions: SubscriptionViewItem[] = rows.filter(r => {
    if (r.detection_reason === "single_possible_annual" &&
        isAmountOnlyGuess(r, db.all<{transaction_id: string}>(
          "SELECT transaction_id FROM subscription_transactions WHERE subscription_id = ?", [r.id]
        ), byId)) return false;
    const score = scores.get(r.id);
    if (score !== undefined) {
      if (score < REVIEW_SCORE) return false;
      r.status = score >= ACTIVE_SCORE ? "active" : "pending_confirmation";
    }
    return !options.status || options.status === "all" || options.status === r.status;
  }).map((r) => {
    const effectiveAmt = r.status === "trial" ? (r.trial_price_after ?? r.amount_native) : r.amount_native;
    const conv = convertAmount(fx, effectiveAmt, r.currency, baseCurrency, asOfDate);
    if (conv === null) missingFx.add(r.currency.toUpperCase());
    const amountBase = conv !== null ? round2(conv) : null;
    const monthlyEquiv = conv !== null ? round2(conv * cadenceMonthlyMultiplier(r.cadence)) : 0;
    const annualEquiv = conv !== null ? round2(conv * cadenceAnnualMultiplier(r.cadence)) : 0;
    const dueDate = r.status === "trial" ? (r.trial_end_date ?? r.next_expected_date) : r.next_expected_date;

    return {
      id: r.id,
      entityId: r.entity_id,
      entityName: r.entity_name,
      entityKind: r.entity_kind,
      accountId: r.account_id,
      accountAlias: r.account_alias,
      bankName: r.bank_name,
      merchant: redactSensitivePatterns(sanitizeBankText(r.merchant_clean, 120)) ?? r.merchant_clean,
      merchantKey: r.merchant_key,
      amountNative: round2(r.amount_native),
      currency: r.currency,
      amountBase,
      cadence: r.cadence,
      monthlyEquivalentBase: monthlyEquiv,
      annualEquivalentBase: annualEquiv,
      status: r.status,
      source: r.source,
      detectionReason: r.detection_reason,
      confidenceScore: scores.get(r.id),
      category: r.category,
      priority: r.priority,
      firstSeenDate: r.first_seen_date,
      lastChargeDate: r.last_charge_date,
      nextExpectedDate: r.next_expected_date,
      daysUntilNext: dueDate ? calendarDaysBetween(asOfDate, dueDate) : null,
      trialEndDate: r.trial_end_date,
      trialPriceAfter: r.trial_price_after !== null ? round2(r.trial_price_after) : null,
      reminderDaysBefore: r.reminder_days_before,
      userNote: r.user_note ? redactSensitivePatterns(sanitizeBankText(r.user_note, 300)) : null,
      occurrences: r.occurrences,
    };
  });

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    count: subscriptions.length,
    ...(missingFx.size > 0
      ? {
          fxWarnings: [...missingFx].map(
            (ccy) => `No FX rate available for ${ccy} -> ${baseCurrency}; base totals omit ${ccy} items.`
          ),
        }
      : {}),
    subscriptions,
    ...(options.emailEvidence ? {
      emailReview: reconcileEmailEvidence(options.emailEvidence,
        evidenceDebits(db, candidates, subscriptions, scope.entityId!, options.accountId), fx, asOfDate),
    } : {}),
  };
}

// Link only rows that the requesting client can already see. Never bring back
// ignored transactions as newly discovered plans, even through another card.
function evidenceDebits(db: BankDatabase, candidates: CandidateTx[], visible: SubscriptionViewItem[],
  entityId: string, accountId?: string) {
  const links = db.all<{transaction_id: string; subscription_id: string; status: string}>(
    `SELECT st.transaction_id, st.subscription_id, s.status
     FROM subscription_transactions st JOIN subscriptions s ON s.id=st.subscription_id
     WHERE s.entity_id = ?`, [entityId]);
  const ignored = new Set(links.filter(l => l.status === "ignored").map(l => l.transaction_id));
  const suppress = ignoredPlanFilter(db.all<IgnoreRule>(
    `SELECT s.entity_id, s.account_id, s.status, s.merchant_key, s.currency, s.price_anchor_cents
     FROM subscriptions s LEFT JOIN accounts a ON a.id = s.account_id
     WHERE s.entity_id = ? AND s.status = 'ignored' AND (s.account_id IS NULL OR a.hidden = 0)`,
    [entityId]));
  const ids = new Set(visible.map(s => s.id));
  const tracked = new Map(links.filter(l => ids.has(l.subscription_id))
    .map(l => [l.transaction_id, l.subscription_id]));
  return candidates.filter(t => t.entity_id === entityId &&
    (!accountId || t.account_id === accountId) && !ignored.has(t.id) &&
    (tracked.has(t.id) || !suppress(t.entity_id, t.merchantKey, t.currency, t.absAmount, t.account_id)))
    .map(t => ({id: t.id, merchantKey: t.merchantKey, booking_date: t.booking_date,
      merchant_name: t.merchant_name, absAmount: t.absAmount, currency: t.currency, subscriptionId: tracked.get(t.id)}));
}

/**
 * Total monthly & annual subscription burn in baseCurrency, split by Personal and Business.
 * Strictly read-only.
 */
export function getSubscriptionTotal(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string } = {}
) {
  const all = listSubscriptions(db, fx, baseCurrency, {
    status: "all",
    entity: options.entity,
    asOfDate: options.asOfDate,
  });

  const active = all.subscriptions.filter((s) => s.status === "active");
  const pending = all.subscriptions.filter((s) => s.status === "pending_confirmation");
  const trials = all.subscriptions.filter((s) => s.status === "trial");
  const possiblyCancelled = all.subscriptions.filter((s) => s.status === "possibly_cancelled");

  let personalMonthly = 0;
  let personalAnnual = 0;
  let personalCount = 0;
  let businessMonthly = 0;
  let businessAnnual = 0;
  let businessCount = 0;
  const byEntityMap = new Map<
    string,
    { entityId: string; entityName: string; entityKind: "personal" | "business"; activeCount: number; monthlyBase: number; annualBase: number }
  >();

  for (const sub of active) {
    const exactMonthly =
      sub.amountBase !== null ? sub.amountBase * cadenceMonthlyMultiplier(sub.cadence) : 0;
    const exactAnnual =
      sub.amountBase !== null ? sub.amountBase * cadenceAnnualMultiplier(sub.cadence) : 0;
    if (sub.entityKind === "personal") {
      personalMonthly += exactMonthly;
      personalAnnual += exactAnnual;
      personalCount++;
    } else {
      businessMonthly += exactMonthly;
      businessAnnual += exactAnnual;
      businessCount++;
    }
    const existing = byEntityMap.get(sub.entityId) ?? {
      entityId: sub.entityId,
      entityName: sub.entityName,
      entityKind: sub.entityKind,
      activeCount: 0,
      monthlyBase: 0,
      annualBase: 0,
    };
    existing.activeCount++;
    existing.monthlyBase += exactMonthly;
    existing.annualBase += exactAnnual;
    byEntityMap.set(sub.entityId, existing);
  }

  const totalMonthly = personalMonthly + businessMonthly;
  const totalAnnual = personalAnnual + businessAnnual;
  const trialsPotentialMonthly = trials.reduce(
    (s, t) => s + (t.amountBase !== null ? t.amountBase * cadenceMonthlyMultiplier(t.cadence) : 0),
    0
  );

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: all.entityScope,
    ...(all.fxWarnings ? { fxWarnings: all.fxWarnings } : {}),
    activeCount: active.length,
    totalMonthlyBase: round2(totalMonthly),
    totalAnnualBase: round2(totalAnnual),
    personal: {
      count: personalCount,
      monthlyBase: round2(personalMonthly),
      annualBase: round2(personalAnnual),
    },
    business: {
      count: businessCount,
      monthlyBase: round2(businessMonthly),
      annualBase: round2(businessAnnual),
    },
    byEntity: [...byEntityMap.values()]
      .map((e) => ({
        entityId: e.entityId,
        entityName: e.entityName,
        entityKind: e.entityKind,
        activeCount: e.activeCount,
        monthlyBase: round2(e.monthlyBase),
        annualBase: round2(e.annualBase),
      }))
      .sort((a, b) => b.monthlyBase - a.monthlyBase),
    pendingConfirmationCount: pending.length,
    possiblyCancelledCount: possiblyCancelled.length,
    activeTrialsCount: trials.length,
    trialsPotentialMonthlyBase: round2(trialsPotentialMonthly),
  };
}

export interface UpcomingChargeItem {
  id: string;
  kind: "subscription" | "trial" | "debt";
  name: string;
  expectedDate: string;
  daysUntil: number;
  amountNative: number;
  currency: string;
  amountBase: number | null;
  cadence: RecurrenceCadence | "monthly";
  accountAlias: string | null;
  entityId: string;
  entityName: string;
  entityKind: "personal" | "business";
  userNote: string | null;
}

/**
 * Expands EVERY scheduled occurrence of active subscriptions, converting trials,
 * (and in Phase 5, active fixed-schedule debts) inside `[asOfDate, asOfDate + days]`.
 * Strictly read-only.
 */
export function getUpcomingCharges(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { days?: number; entity?: string; asOfDate?: string } = {}
): {
  securityNotice: string;
  baseCurrency: string;
  entityScope: string;
  windowStart: string;
  windowEnd: string;
  days: number;
  chargeCount: number;
  totalExpectedBase: number;
  charges: UpcomingChargeItem[];
} {
  const rawDays = typeof options.days === "number" && Number.isFinite(options.days) ? options.days : 30;
  const days = Math.min(Math.max(Math.round(rawDays), 1), 365);
  const asOfDate = options.asOfDate && isValidIsoDate(options.asOfDate)
    ? options.asOfDate
    : formatLocalDate();
  const windowEnd = addDaysIso(asOfDate, days);

  const list = listSubscriptions(db, fx, baseCurrency, {
    status: "all",
    entity: options.entity,
    asOfDate,
  });

  const charges: UpcomingChargeItem[] = [];

  for (const sub of list.subscriptions) {
    if (sub.status !== "active" && sub.status !== "trial") continue;

    const startDate =
      sub.status === "trial"
        ? (sub.trialEndDate ?? sub.nextExpectedDate)
        : sub.nextExpectedDate;
    if (!startDate) continue;
    // Do not project phantom future conversion dates for an overdue un-converted trial
    if (sub.status === "trial" && startDate < asOfDate) continue;

    // Fetch historical charge dates for anchor day preservation on Feb 28 -> Mar 31
    const historyDates = db
      .all<{ charge_date: string }>(
        `SELECT charge_date FROM subscription_transactions WHERE subscription_id = ? ORDER BY charge_date ASC`,
        [sub.id]
      )
      .map((r) => r.charge_date);
    const anchorDay =
      historyDates.length > 0
        ? computeAnchorDay(historyDates)
        : Number(startDate.split("-")[2]);

    const occurrences = expandOccurrencesInWindow({
      windowStart: asOfDate,
      windowEnd,
      cadence: sub.cadence,
      startDate,
      dueDay: sub.cadence === "weekly" ? undefined : anchorDay,
    });

    const amtNative =
      sub.status === "trial" ? (sub.trialPriceAfter ?? sub.amountNative) : sub.amountNative;

    for (let idx = 0; idx < occurrences.length; idx++) {
      const occDate = occurrences[idx];
      const conv = convertAmount(fx, amtNative, sub.currency, baseCurrency, asOfDate);
      charges.push({
        id: sub.id,
        kind: sub.status === "trial" && idx === 0 ? "trial" : "subscription",
        name: sub.merchant,
        expectedDate: occDate,
        daysUntil: calendarDaysBetween(asOfDate, occDate),
        amountNative: round2(amtNative),
        currency: sub.currency,
        amountBase: conv !== null ? round2(conv) : null,
        cadence: sub.cadence,
        accountAlias: sub.accountAlias,
        entityId: sub.entityId,
        entityName: sub.entityName,
        entityKind: sub.entityKind,
        userNote: sub.userNote,
      });
    }
  }

  // Phase 5 plug-in: include fixed-schedule debts if `debts` table exists (hidden accounts excluded, capped by balance_left & start/end dates)
  if (tableExists(db, "debts")) {
    const scope = buildEntityScope(db, options.entity);
    const debtConds = [
      `d.status = 'active'`,
      `d.balance_left > 0`,
      `d.monthly_payment IS NOT NULL`,
      `d.monthly_payment > 0`,
      `d.due_day IS NOT NULL`,
      `(d.account_id IS NULL OR a.hidden = 0)`,
      `(d.linked_liability_account_id IS NULL OR la.hidden = 0)`,
    ];
    const debtParams: SQLInputValue[] = [];
    if (scope.sql) {
      debtConds.push(scope.sql);
      debtParams.push(...scope.params);
    }

    const debtRows = db.all<{
      id: string;
      lender: string;
      balance_left: number;
      interest_rate_apr: number;
      monthly_payment: number;
      currency: string;
      due_day: number;
      start_date: string | null;
      end_date: string | null;
      entity_id: string;
      entity_name: string;
      entity_kind: "personal" | "business";
      account_alias: string | null;
      notes: string | null;
    }>(
      `SELECT d.id, d.lender, d.balance_left, d.interest_rate_apr, d.monthly_payment,
              d.currency, d.due_day, d.start_date, d.end_date,
              d.entity_id, e.name AS entity_name, e.kind AS entity_kind,
              a.alias AS account_alias, d.notes
       FROM debts d
       JOIN entities e ON e.id = d.entity_id
       LEFT JOIN accounts a ON a.id = d.account_id
       LEFT JOIN accounts la ON la.id = d.linked_liability_account_id
       WHERE ${debtConds.join(" AND ")}`,
      debtParams
    );

    for (const d of debtRows) {
      const occurrences = expandOccurrencesInWindow({
        windowStart: asOfDate,
        windowEnd,
        dueDay: d.due_day,
      });
      let remainingBal = d.balance_left;
      const monthlyRate = Math.max(0, d.interest_rate_apr ?? 0) / 100 / 12;

      for (const occDate of occurrences) {
        if (remainingBal <= 0.01) break;
        if (d.start_date && occDate < d.start_date) continue;
        if (d.end_date && occDate > d.end_date) break;

        // Skip if already paid for this due date within [occDate - 7d, asOfDate]
        const alreadyPaid = db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM debt_payments
           WHERE debt_id = ? AND payment_date >= ? AND payment_date <= ?`,
          [d.id, addDaysIso(occDate, -7), asOfDate]
        );
        if ((alreadyPaid?.cnt ?? 0) > 0) continue;

        const interest = remainingBal * monthlyRate;
        const maxNeeded = remainingBal + interest;
        const projectedPayment = round2(Math.min(d.monthly_payment, maxNeeded));
        const principal = Math.max(0, projectedPayment - interest);
        remainingBal = Math.max(0, remainingBal - principal);

        const conv = convertAmount(fx, projectedPayment, d.currency, baseCurrency, asOfDate);
        charges.push({
          id: d.id,
          kind: "debt",
          name: redactSensitivePatterns(sanitizeBankText(d.lender, 120)) ?? d.lender,
          expectedDate: occDate,
          daysUntil: calendarDaysBetween(asOfDate, occDate),
          amountNative: projectedPayment,
          currency: d.currency,
          amountBase: conv !== null ? round2(conv) : null,
          cadence: "monthly",
          accountAlias: d.account_alias,
          entityId: d.entity_id,
          entityName: d.entity_name,
          entityKind: d.entity_kind,
          userNote: d.notes ? redactSensitivePatterns(sanitizeBankText(d.notes, 300)) : null,
        });
      }
    }
  }

  charges.sort((a, b) => a.expectedDate.localeCompare(b.expectedDate) || (b.amountBase ?? 0) - (a.amountBase ?? 0));
  const totalExpectedBase = round2(charges.reduce((s, c) => s + (c.amountBase ?? 0), 0));

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: list.entityScope,
    windowStart: asOfDate,
    windowEnd,
    days,
    chargeCount: charges.length,
    totalExpectedBase,
    charges,
  };
}

/**
 * Combined renewal countdown sorted soonest first across active subscriptions,
 * free trials, and pending confirmation annual plans. Strictly read-only.
 */
export function listRenewals(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; includePending?: boolean; asOfDate?: string } = {}
) {
  const asOfDate = options.asOfDate && isValidIsoDate(options.asOfDate)
    ? options.asOfDate
    : formatLocalDate();
  const list = listSubscriptions(db, fx, baseCurrency, {
    status: "all",
    entity: options.entity,
    asOfDate,
  });

  const allowedStatuses = new Set<SubscriptionStatus>(["active", "trial"]);
  if (options.includePending !== false) {
    allowedStatuses.add("pending_confirmation");
  }

  const items = list.subscriptions
    .filter((s) => allowedStatuses.has(s.status))
    .map((s) => {
      const dueDate = s.status === "trial" ? (s.trialEndDate ?? s.nextExpectedDate) : s.nextExpectedDate;
      const daysLeft = dueDate ? calendarDaysBetween(asOfDate, dueDate) : null;
      const reminderDueNow =
        daysLeft !== null &&
        s.reminderDaysBefore !== null &&
        daysLeft >= 0 &&
        daysLeft <= s.reminderDaysBefore;
      return {
        id: s.id,
        kind: (s.status === "trial" ? "trial" : "subscription") as "trial" | "subscription",
        merchant: s.merchant,
        status: s.status,
        dueDate,
        daysLeft,
        amountNative: s.status === "trial" ? (s.trialPriceAfter ?? s.amountNative) : s.amountNative,
        currency: s.currency,
        amountBase: s.amountBase,
        cadence: s.cadence,
        monthlyEquivalentBase: s.monthlyEquivalentBase,
        accountId: s.accountId,
        accountAlias: s.accountAlias,
        entityId: s.entityId,
        entityName: s.entityName,
        entityKind: s.entityKind,
        reminderDaysBefore: s.reminderDaysBefore,
        reminderDueNow,
        userNote: s.userNote,
      };
    })
    .sort((a, b) => {
      const da = a.daysLeft ?? 99999;
      const dbv = b.daysLeft ?? 99999;
      return da - dbv;
    });

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: list.entityScope,
    asOfDate,
    count: items.length,
    dueForReminderCount: items.filter((i) => i.reminderDueNow).length,
    renewals: items,
  };
}

function resolveDuplicateAlertsReferencingSub(
  db: BankDatabase,
  entityId: string,
  subId: string
): void {
  const openDups = db.all<{ dedup_key: string; metadata_json: string | null }>(
    `SELECT dedup_key, metadata_json
     FROM financial_alerts
     WHERE entity_id = ? AND kind = 'duplicate_service' AND status = 'open'`,
    [entityId]
  );
  for (const row of openDups) {
    if (row.metadata_json && row.metadata_json.includes(subId)) {
      resolveAlertByDedupKey(db, row.dedup_key, entityId);
    }
  }
}

export function reviewSubscription(
  db: BankDatabase,
  input: {
    id: string;
    action: "confirm" | "ignore" | "retag" | "set_note" | "reactivate" | "delete";
    entity?: string;
    category?: string | null;
    cadence?: RecurrenceCadence;
    note?: string | null;
  }
) {
  if (typeof input.id !== "string" || !input.id.trim()) {
    throw new Error("Subscription id is required.");
  }
  if (!SUBSCRIPTION_REVIEW_ACTIONS.includes(input.action)) {
    throw new Error(`Invalid action '${String(input.action)}'.`);
  }
  if (input.cadence !== undefined && !SUBSCRIPTION_CADENCES.includes(input.cadence)) {
    throw new Error(`Invalid cadence '${String(input.cadence)}'.`);
  }
  if (input.category !== undefined && input.category !== null && typeof input.category !== "string") {
    throw new Error("category must be a string or null.");
  }
  if (input.note !== undefined && input.note !== null && typeof input.note !== "string") {
    throw new Error("note must be a string or null.");
  }
  if (input.entity !== undefined && (typeof input.entity !== "string" || !input.entity.trim())) {
    throw new Error("entity must be a non-empty string.");
  }

  const cleanId = input.id.trim();
  const now = db.nowIso();

  if (input.action === "delete") {
    let deletedRow: SubscriptionRow | undefined;
    db.transaction(() => {
      const existing = db.get<SubscriptionRow>(`SELECT * FROM subscriptions WHERE id = ?`, [cleanId]);
      if (!existing) {
        throw new Error(`Subscription not found: ${input.id}`);
      }
      deletedRow = existing;
      resolveAlertsByRelated(db, "subscription", existing.id, undefined, existing.entity_id);
      resolveDuplicateAlertsReferencingSub(db, existing.entity_id, existing.id);
      db.run(`DELETE FROM subscriptions WHERE id = ?`, [existing.id]);
    });
    return {
      deleted: true,
      id: deletedRow!.id,
      merchant: redactSensitivePatterns(sanitizeBankText(deletedRow!.merchant_clean, 120)) ?? deletedRow!.merchant_clean,
    };
  }

  let updatedRow: SubscriptionRow | undefined;
  db.transaction(() => {
    const existing = db.get<SubscriptionRow>(`SELECT * FROM subscriptions WHERE id = ?`, [cleanId]);
    if (!existing) {
      throw new Error(`Subscription not found: ${input.id}`);
    }

    let nextStatus = existing.status;
    let nextEntityId = existing.entity_id;
    let nextCategory = existing.category;
    let nextCadence = existing.cadence;
    let nextExpected = existing.next_expected_date;
    let nextNote = existing.user_note;

    if (input.entity !== undefined) {
      const resolved = resolveEntity(db, input.entity);
      if (!resolved) {
        throw new Error(`Entity not found: ${input.entity}`);
      }
      nextEntityId = resolved.id;
    }
    if (input.category !== undefined) {
      nextCategory = input.category?.trim() ? sanitizeBankText(input.category, 80) : null;
    }
    if (input.cadence !== undefined && input.cadence !== existing.cadence) {
      nextCadence = input.cadence;
      if (existing.last_charge_date) {
        nextExpected = stepRecurrenceDate(existing.last_charge_date, nextCadence);
      }
    }
    if (input.note !== undefined) {
      nextNote = input.note?.trim()
        ? redactSensitivePatterns(sanitizeBankText(input.note, 300))
        : null;
    }

    if (input.action === "confirm") {
      nextStatus = "active";
    } else if (input.action === "reactivate") {
      nextStatus = "active";
      // Step stale nextExpected forward so Stage 5A does not immediately revert reactivation on next sync
      const today = formatLocalDate();
      if (nextExpected && nextExpected < today) {
        let guard = 0;
        while (nextExpected < today && guard < 120) {
          nextExpected = stepRecurrenceDate(nextExpected, nextCadence);
          guard++;
        }
      }
    } else if (input.action === "ignore") {
      nextStatus = "ignored";
    }

    db.run(
      `UPDATE subscriptions
       SET status = ?, entity_id = ?, category = ?, cadence = ?, next_expected_date = ?,
           user_note = ?, updated_at = ?
       WHERE id = ?`,
      [nextStatus, nextEntityId, nextCategory, nextCadence, nextExpected, nextNote, now, existing.id]
    );

    if (existing.source === "detected" && (input.action === "confirm" || input.action === "reactivate")) {
      db.run("UPDATE subscriptions SET detection_reason = 'user_confirmed' WHERE id = ?", [existing.id]);
    }

    // Migrate open/existing alerts when retagging across entities
    if (nextEntityId !== existing.entity_id) {
      resolveDuplicateAlertsReferencingSub(db, existing.entity_id, existing.id);
      db.run(
        `DELETE FROM financial_alerts
         WHERE entity_id = ?
           AND dedup_key IN (
             SELECT dedup_key FROM financial_alerts
             WHERE entity_id = ? AND related_type = 'subscription' AND related_id = ?
           )`,
        [nextEntityId, existing.entity_id, existing.id]
      );
      db.run(
        `UPDATE financial_alerts
         SET entity_id = ?
         WHERE entity_id = ? AND related_type = 'subscription' AND related_id = ?`,
        [nextEntityId, existing.entity_id, existing.id]
      );
    }

    if (nextExpected !== existing.next_expected_date) {
      resolveAlertsByRelated(db, "subscription", existing.id, "renewal_reminder", nextEntityId);
    }

    if (input.action === "confirm") {
      resolveAlertsByRelated(db, "subscription", existing.id, "new_subscription", nextEntityId);
    } else if (input.action === "ignore") {
      resolveAlertsByRelated(db, "subscription", existing.id, undefined, nextEntityId);
      resolveDuplicateAlertsReferencingSub(db, nextEntityId, existing.id);
    }

    updatedRow = db.get<SubscriptionRow>(`SELECT * FROM subscriptions WHERE id = ?`, [existing.id])!;
  });

  const updated = updatedRow!;
  return {
    updated: true,
    id: updated.id,
    merchant: redactSensitivePatterns(sanitizeBankText(updated.merchant_clean, 120)) ?? updated.merchant_clean,
    status: updated.status,
    entityId: updated.entity_id,
    category: updated.category,
    cadence: updated.cadence,
    nextExpectedDate: updated.next_expected_date,
    userNote: updated.user_note ? redactSensitivePatterns(sanitizeBankText(updated.user_note, 300)) : null,
  };
}

export function addTrial(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  input: {
    service: string;
    endDate: string;
    priceAfter: number;
    currency?: string;
    cadence?: RecurrenceCadence;
    accountId?: string | null;
    entityId?: string;
    reminderDaysBefore?: number | null;
    note?: string | null;
    category?: string | null;
    asOfDate?: string;
  }
) {
  if (typeof input.service !== "string") {
    throw new Error("Service name is required.");
  }
  const serviceName = redactSensitivePatterns(sanitizeBankText(input.service, 120));
  if (!serviceName) throw new Error("Service name is required.");
  if (typeof input.endDate !== "string" || !isValidIsoDate(input.endDate)) {
    throw new Error("endDate must be a valid YYYY-MM-DD date.");
  }
  if (typeof input.priceAfter !== "number" || !Number.isFinite(input.priceAfter) || round2(input.priceAfter) < 0.01) {
    throw new Error("priceAfter must be a positive number (>= 0.01).");
  }
  const cadence: RecurrenceCadence = input.cadence ?? "monthly";
  if (!SUBSCRIPTION_CADENCES.includes(cadence)) {
    throw new Error(`Invalid cadence '${String(cadence)}'.`);
  }
  const reminderDays = input.reminderDaysBefore === undefined ? 3 : input.reminderDaysBefore;
  if (
    reminderDays !== null &&
    (typeof reminderDays !== "number" || !Number.isInteger(reminderDays) || reminderDays < 0 || reminderDays > 60)
  ) {
    throw new Error("reminderDaysBefore must be an integer between 0 and 60, or null to disable.");
  }
  if (input.asOfDate !== undefined && (typeof input.asOfDate !== "string" || !isValidIsoDate(input.asOfDate))) {
    throw new Error("asOfDate must be a valid YYYY-MM-DD date.");
  }
  if (input.note !== undefined && input.note !== null && typeof input.note !== "string") {
    throw new Error("note must be a string or null.");
  }
  if (input.category !== undefined && input.category !== null && typeof input.category !== "string") {
    throw new Error("category must be a string or null.");
  }

  let account: AccountRow | undefined;
  if (input.accountId !== undefined && input.accountId !== null) {
    if (typeof input.accountId !== "string" || !input.accountId.trim()) {
      throw new Error("Invalid accountId.");
    }
    account = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [input.accountId.trim()]);
    if (!account) throw new Error(`Account not found: ${input.accountId}`);
  }

  let entityId: string;
  if (input.entityId !== undefined) {
    if (typeof input.entityId !== "string" || !input.entityId.trim()) {
      throw new Error("Invalid entityId.");
    }
    const resolved = resolveEntity(db, input.entityId);
    if (!resolved) throw new Error(`Entity not found: ${input.entityId}`);
    entityId = resolved.id;
  } else {
    entityId = account?.entity_id ?? DEFAULT_ENTITY_ID;
  }

  if (account && account.entity_id !== entityId) {
    throw new Error(
      `Account '${account.alias}' belongs to another entity and cannot be attached to this trial.`
    );
  }

  const rawCurrency =
    input.currency !== undefined
      ? typeof input.currency === "string"
        ? input.currency.trim()
        : ""
      : undefined;
  if (input.currency !== undefined && !rawCurrency) {
    throw new Error("Expected a 3-letter currency code.");
  }
  const currency = assertValidCurrencyCode(rawCurrency || account?.currency || baseCurrency);

  const norm = normalizeMerchant(serviceName);
  const subId = `sub_${crypto.randomBytes(6).toString("hex")}`;
  const now = db.nowIso();
  const asOfDate = input.asOfDate ?? formatLocalDate();
  const note = input.note?.trim() ? redactSensitivePatterns(sanitizeBankText(input.note, 300)) : null;
  const category = input.category?.trim()
    ? sanitizeBankText(input.category, 80)
    : "Subscriptions & Software";
  const cleanMerchant =
    redactSensitivePatterns(sanitizeBankText(norm.cleanedMerchant || serviceName, 120)) ?? serviceName;

  db.transaction(() => {
    db.run(
      `INSERT INTO subscriptions (
        id, entity_id, account_id, merchant_clean, merchant_key, amount_native, currency,
        cadence, status, source, detection_reason, price_anchor_cents,
        first_seen_date, last_charge_date, next_expected_date, trial_end_date, trial_price_after,
        reminder_days_before, category, priority, user_note, last_reminded_for_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'trial', 'trial', 'manual_trial', ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)`,
      [
        subId,
        entityId,
        account?.id ?? null,
        cleanMerchant,
        norm.merchantKey || serviceName.toLowerCase(),
        round2(input.priceAfter),
        currency,
        cadence,
        Math.round(round2(input.priceAfter) * 100),
        asOfDate,
        input.endDate,
        input.endDate,
        round2(input.priceAfter),
        reminderDays,
        category,
        note,
        now,
        now,
      ]
    );

    // Immediately evaluate reminders & possible conversion strictly within this entity
    refreshSubscriptions(db, fx, baseCurrency, { asOfDate, entityId });
  });

  const row = db.get<SubscriptionRow>(`SELECT * FROM subscriptions WHERE id = ?`, [subId])!;
  const daysLeft = calendarDaysBetween(asOfDate, row.trial_end_date ?? input.endDate);

  return {
    id: row.id,
    service: redactSensitivePatterns(sanitizeBankText(row.merchant_clean, 120)) ?? row.merchant_clean,
    status: row.status,
    entityId: row.entity_id,
    accountId: row.account_id,
    trialEndDate: row.trial_end_date,
    daysLeft,
    priceAfter: row.trial_price_after,
    currency: row.currency,
    cadence: row.cadence,
    reminderDaysBefore: row.reminder_days_before,
    userNote: row.user_note ? redactSensitivePatterns(sanitizeBankText(row.user_note, 300)) : null,
  };
}

export function setSubscriptionReminder(
  db: BankDatabase,
  subscriptionId: string,
  daysBefore: number | null
) {
  if (typeof subscriptionId !== "string" || !subscriptionId.trim()) {
    throw new Error("Subscription id is required.");
  }
  if (
    daysBefore !== null &&
    (typeof daysBefore !== "number" || !Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > 60)
  ) {
    throw new Error("daysBefore must be an integer between 0 and 60, or null to disable reminders.");
  }

  const now = db.nowIso();
  let row: SubscriptionRow | undefined;
  db.transaction(() => {
    const existing = db.get<SubscriptionRow>(`SELECT * FROM subscriptions WHERE id = ?`, [
      subscriptionId.trim(),
    ]);
    if (!existing) {
      throw new Error(`Subscription not found: ${subscriptionId}`);
    }
    row = existing;
    db.run(
      `UPDATE subscriptions SET reminder_days_before = ?, updated_at = ? WHERE id = ?`,
      [daysBefore, now, existing.id]
    );
    if (daysBefore === null) {
      resolveAlertsByRelated(db, "subscription", existing.id, "renewal_reminder", existing.entity_id);
    }
  });

  return {
    id: row!.id,
    merchant: redactSensitivePatterns(sanitizeBankText(row!.merchant_clean, 120)) ?? row!.merchant_clean,
    reminderDaysBefore: daysBefore,
    enabled: daysBefore !== null,
  };
}

/**
 * Removes orphan auto-detected subscriptions whose linked transactions were all deleted
 * (e.g. after `clearDemoData()` or `deleteConnection()`). Manual trials & manual entries stay intact.
 */
export function purgeOrphanDetectedSubscriptions(db: BankDatabase): number {
  let count = 0;
  db.transaction(() => {
    const orphans = db.all<{ id: string; entity_id: string }>(
      `SELECT s.id, s.entity_id
       FROM subscriptions s
       WHERE s.source = 'detected'
         AND NOT EXISTS (
           SELECT 1 FROM subscription_transactions st WHERE st.subscription_id = s.id
         )`
    );
    for (const o of orphans) {
      resolveAlertsByRelated(db, "subscription", o.id, undefined, o.entity_id);
      resolveDuplicateAlertsReferencingSub(db, o.entity_id, o.id);
      db.run(`DELETE FROM subscriptions WHERE id = ?`, [o.id]);
    }
    count = orphans.length;
  });
  return count;
}

// Account, native price and currency belong to the same last surviving
// charge, whether the newer card was deleted or a payment was reclassified.
function restoreRemainingCharges(db: BankDatabase, sub: SubscriptionRow, now: string): void {
  const remaining = db.all<{ charge_date: string; amount_native: number; account_id: string; currency: string }>(
    `SELECT st.charge_date, st.amount_native, t.account_id, t.currency
     FROM subscription_transactions st
     JOIN transactions t ON t.id = st.transaction_id
     JOIN accounts a ON a.id = t.account_id
     WHERE st.subscription_id = ? AND a.entity_id = ?
     ORDER BY st.charge_date, st.transaction_id`,
    [sub.id, sub.entity_id]
  );
  const last = remaining.at(-1);
  if (!last) return;
  const dates = remaining.map(r => r.charge_date);
  const next = stepRecurrenceDate(last.charge_date, sub.cadence, computeAnchorDay(dates));
  db.run(
    `UPDATE subscriptions SET account_id = ?, currency = ?, first_seen_date = ?,
     last_charge_date = ?, next_expected_date = ?, amount_native = ?, price_anchor_cents = ?, updated_at = ?
     WHERE id = ?`,
    [sub.source === "detected" ? last.account_id : sub.account_id, last.currency, dates[0],
     last.charge_date, next, round2(last.amount_native), Math.round(last.amount_native * 100), now, sub.id]
  );
}

/**
 * Reconciles `last_charge_date`, `next_expected_date`, and `account_id` for subscriptions whose
 * transactions were partially deleted (e.g., after deleting one of two connections after a card switch).
 */
export function reconcileSubscriptionsAfterDelete(db: BankDatabase): void {
  const now = db.nowIso();
  db.transaction(() => {
    purgeOrphanDetectedSubscriptions(db);
    const affected = db.all<SubscriptionRow>(
      `SELECT * FROM subscriptions WHERE source = 'detected' AND account_id IS NULL`
    );
    for (const sub of affected) {
      restoreRemainingCharges(db, sub, now);
    }
  });
}

/**
 * Pure read-only fallback adapter for legacy `detectRecurringExpenses` when the `subscriptions`
 * table has not yet been populated (e.g. raw transactions inserted directly in unit tests).
 */
export function detectRecurringReadOnlyFallback(
  db: BankDatabase,
  baseCurrency: string,
  monthsBack = 6,
  entity?: string,
  fx: FxRateService | null = null
) {
  const scope = buildEntityScope(db, entity);
  const asOfDate = formatLocalDate();
  const scopeCond = scope.sql ? ` AND ${scope.sql}` : "";
  const persistedCount =
    db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM subscriptions s
       JOIN entities e ON e.id = s.entity_id
       LEFT JOIN accounts a ON a.id = s.account_id
       WHERE s.status != 'ignored'
         AND (s.account_id IS NULL OR a.hidden = 0)${scopeCond}`,
      scope.params
    )?.cnt ?? 0;

  if (persistedCount > 0) {
    const listed = listSubscriptions(db, fx, baseCurrency, {
      status: "all",
      entity,
      asOfDate,
    });
    const activeItems = listed.subscriptions
      .filter((s) => s.status === "active")
      .map((s) => ({
        id: s.id,
        merchant: s.merchant,
        category: s.category,
        accountAlias: s.accountAlias ?? "Unknown",
        entityName: s.entityName,
        currency: s.currency,
        cadence: s.cadence,
        status: s.status,
        occurrences: s.occurrences,
        avgAmountNative: s.amountNative,
        avgAmountBase: s.amountBase ?? 0,
        estimatedMonthlyBase: s.monthlyEquivalentBase,
        estimatedAnnualBase: s.annualEquivalentBase,
        lastChargeDate: s.lastChargeDate ?? asOfDate,
        nextExpectedDate: s.nextExpectedDate ?? asOfDate,
      }))
      .sort((a, b) => b.estimatedMonthlyBase - a.estimatedMonthlyBase);

    const totalMonthly = round2(activeItems.reduce((sum, i) => sum + i.estimatedMonthlyBase, 0));
    const totalAnnual = round2(activeItems.reduce((sum, i) => sum + i.estimatedAnnualBase, 0));
    return {
      securityNotice: UNTRUSTED_BANK_DATA_WARNING,
      baseCurrency,
      entityScope: scope.label,
      lookbackMonths: monthsBack,
      recurringCount: activeItems.length,
      totalEstimatedMonthlyBase: totalMonthly,
      totalEstimatedAnnualBase: totalAnnual,
      items: activeItems,
    };
  }

  // Zero persisted subscriptions in this scope: run pure in-memory M5 cluster detection (zero DB writes!)
  const dateFrom = addMonthsIso(asOfDate, -monthsBack);
  const candidates = loadCandidateTransactions(db, { entity, dateFrom, dateTo: asOfDate });
  const detected = detectClustersFromUnlinked(
    candidates,
    fx,
    baseCurrency,
    asOfDate,
    () => false,
    new Set()
  ).filter((d) => d.initialStatus === "active");

  const targetBaseUpper = baseCurrency.toUpperCase();
  const items = detected
    .map((d) => {
      const latest = d.txs[d.txs.length - 1];
      const baseVals = d.txs
        .filter((t) => t.amount_base !== null && (t.base_currency ?? "").toUpperCase() === targetBaseUpper)
        .map((t) => Math.abs(t.amount_base!));
      const avgBase =
        baseVals.length > 0
          ? baseVals.reduce((s, v) => s + v, 0) / baseVals.length
          : (convertAmount(fx, d.amountNative, d.currency, baseCurrency, asOfDate) ?? 0);
      const estMonthly = round2(avgBase * cadenceMonthlyMultiplier(d.cadence));
      const estAnnual = round2(avgBase * cadenceAnnualMultiplier(d.cadence));
      return {
        merchant: redactSensitivePatterns(sanitizeBankText(d.merchantClean, 120)) ?? d.merchantClean,
        category: d.category,
        accountAlias: latest.account_alias,
        entityName: latest.entity_name,
        currency: d.currency,
        cadence: d.cadence,
        status: d.initialStatus,
        occurrences: d.txs.length,
        avgAmountNative: d.amountNative,
        avgAmountBase: round2(avgBase),
        estimatedMonthlyBase: estMonthly,
        estimatedAnnualBase: estAnnual,
        lastChargeDate: d.lastChargeDate,
        nextExpectedDate: d.nextExpectedDate,
      };
    })
    .sort((a, b) => b.estimatedMonthlyBase - a.estimatedMonthlyBase);

  const totalMonthly = round2(items.reduce((sum, i) => sum + i.estimatedMonthlyBase, 0));
  const totalAnnual = round2(items.reduce((sum, i) => sum + i.estimatedAnnualBase, 0));
  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    lookbackMonths: monthsBack,
    recurringCount: items.length,
    totalEstimatedMonthlyBase: totalMonthly,
    totalEstimatedAnnualBase: totalAnnual,
    items,
  };
}
