import crypto from "node:crypto";
import type { BankDatabase, WeeklyBriefingRow } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import { UNTRUSTED_BANK_DATA_WARNING } from "../security/sanitize.js";
import {
  formatLocalDate,
  getIsoWeekStart,
  isValidIsoDate,
} from "../utils/dates.js";
import { financialAlertPage } from "./alerts.js";
import { forecastSummary } from "./forecast.js";
import { buildEntityScope } from "./entities.js";
import { listUnmarkedTransfers } from "./marking.js";
import { getSpendingPatterns } from "./patterns.js";
import { listImportReviews } from "./statement-import.js";
import { getUpcomingCharges, listSubscriptions } from "./subscriptions.js";
import { evaluateWishlist } from "./wishlist.js";
import { countUncategorized } from "./uncategorized.js";

export interface WeeklyBriefingPayload {
  id?: string;
  securityNotice: string;
  baseCurrency: string;
  entityScope: string;
  weekStart: string;
  generatedAt: string;
  deliveredAt: string | null;
  sections: {
    forecast: ReturnType<typeof forecastSummary>;
    spendingVsBaseline: {
      completeMonthsAnalyzed: string[];
      driftingCount: number;
      driftingCategories: Array<{
        category: string;
        baselineMonthlyBase: number;
        latestMonthBase: number;
        vsBaselinePct: number | null;
        driftConsecutiveMonths: number;
      }>;
      topCategories: Array<{
        category: string;
        baselineMonthlyBase: number;
        latestMonthBase: number;
        vsBaselinePct: number | null;
        drifting: boolean;
      }>;
      oneOffCount: number;
    };
    upcomingNext7Days: {
      windowStart: string;
      windowEnd: string;
      chargeCount: number;
      pendingConfirmationCount: number;
      totalExpectedBase: number;
      charges: ReturnType<typeof getUpcomingCharges>["charges"];
    };
    incomeChanges: {
      dropsCount: number;
      incomeDrops: Array<{
        source: string;
        baselineMonthlyBase: number;
        latestMonthBase: number;
        vsBaselinePct: number | null;
      }>;
      sourcesCount: number;
    };
    wishlistUpdates: {
      freeMoneyNowBase: number;
      planningIssues: ReturnType<typeof evaluateWishlist>["summary"]["issues"];
      needsInfoCount: number;
      byEntity: ReturnType<typeof evaluateWishlist>["byEntity"];
      normalizedMonthlySurplusBase: number;
      newlyAffordableCount: number;
      affordableItems: Array<{
        id: string;
        name: string;
        price: number;
        currency: string;
        priceBase: number;
      }>;
      possibleBoughtSuggestions: Array<{
        wishId: string;
        wishName: string;
        transactionId: string;
        merchant: string;
        bookingDate: string;
        amount: number;
        currency: string;
      }>;
    };
    actionItems: {
      openAlertsCount: number;
      unmarkedTransfersCount: number;
      pendingImportReviewsCount: number;
      pendingYearlyConfirmationsCount: number;
      pendingSubscriptionConfirmationsCount: number;
      uncategorizedTransactionsCount: number;
      openAlerts: Array<{
        id: string;
        kind: string;
        severity: string;
        title: string;
        message: string;
      }>;
    };
  };
}

/**
 * Pure computation of the weekly briefing and forecast.
 * Executes ZERO database writes when `persist` is false (safe for remote `read_only` tokens!).
 */
export function buildWeeklyBriefingPayload(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string } = {}
): WeeklyBriefingPayload {
  return db.readSnapshot(() => weeklyReport(db, fx, baseCurrency, options));
}

function weeklyReport(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string } = {}
): WeeklyBriefingPayload {
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const scope = buildEntityScope(db, options.entity);
  const weekStart = getIsoWeekStart(asOfDate);
  const now = db.nowIso();

  // 1. Spending vs baseline & drifting categories
  const patterns = getSpendingPatterns(db, fx, baseCurrency, {
    months: 6,
    entity: options.entity,
    asOfDate,
    persistAlerts: false,
  });

  // 2. Charges, renewals & debt payments due in next 7 days
  const upcoming7 = getUpcomingCharges(db, fx, baseCurrency, {
    days: 7,
    entity: options.entity,
    asOfDate,
  });

  // 3. Wish list items that became affordable + possible bought matches
  const wishEval = evaluateWishlist(db, fx, baseCurrency, {
    entity: options.entity,
    includeClosed: false,
    asOfDate,
    persist: false,
  });

  // 4. Action items: open alerts, unmarked P2P transfers, pending import reviews, pending yearly subs, uncategorized txs
  const openAlerts = financialAlertPage(db, {
    entity: options.entity,
    status: "open",
    limit: 10,
  });
  const unmarkedTransfers = listUnmarkedTransfers(db, {
    entity: options.entity,
    limit: 50,
  });
  const pendingImports = listImportReviews(db, {
    entity: options.entity,
    status: "pending",
    limit: 1,
  });
  const pendingSubs = listSubscriptions(db, fx, baseCurrency, {
    entity: options.entity,
    status: "pending_confirmation",
    asOfDate,
  });

  const uncategorizedCount = countUncategorized(db, options.entity);

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    weekStart,
    generatedAt: now,
    deliveredAt: null,
    sections: {
      forecast: forecastSummary(db,fx,baseCurrency,{entity:options.entity,asOfDate}),
      spendingVsBaseline: {
        completeMonthsAnalyzed: patterns.completeMonthsAnalyzed,
        driftingCount: patterns.driftingCategories.length,
        driftingCategories: patterns.driftingCategories.map((c) => ({
          category: c.category,
          baselineMonthlyBase: c.baselineMonthlyBase,
          latestMonthBase: c.latestMonthBase,
          vsBaselinePct: c.vsBaselinePct,
          driftConsecutiveMonths: c.driftConsecutiveMonths,
        })),
        topCategories: patterns.categories.slice(0, 6).map((c) => ({
          category: c.category,
          baselineMonthlyBase: c.baselineMonthlyBase,
          latestMonthBase: c.latestMonthBase,
          vsBaselinePct: c.vsBaselinePct,
          drifting: c.drifting,
        })),
        oneOffCount: patterns.oneOffPayments.length,
      },
      upcomingNext7Days: {
        windowStart: upcoming7.windowStart,
        windowEnd: upcoming7.windowEnd,
        chargeCount: upcoming7.chargeCount,
        pendingConfirmationCount: pendingSubs.subscriptions.filter(s =>
          s.nextExpectedDate && s.nextExpectedDate >= upcoming7.windowStart && s.nextExpectedDate <= upcoming7.windowEnd
        ).length,
        totalExpectedBase: upcoming7.totalExpectedBase,
        charges: upcoming7.charges,
      },
      incomeChanges: {
        dropsCount: patterns.incomeDrops.length,
        incomeDrops: patterns.incomeDrops.map((d) => ({
          source: d.source,
          baselineMonthlyBase: d.baselineMonthlyBase,
          latestMonthBase: d.latestMonthBase,
          vsBaselinePct: d.vsBaselinePct,
        })),
        sourcesCount: patterns.incomeSources.length,
      },
      wishlistUpdates: {
        freeMoneyNowBase: wishEval.summary.freeMoneyNowBase,
        planningIssues: wishEval.summary.issues,
        needsInfoCount: wishEval.items.filter(w=>w.decision==="needs_info").length,
        byEntity: wishEval.byEntity,
        normalizedMonthlySurplusBase: wishEval.summary.normalizedMonthlySurplusBase,
        newlyAffordableCount: wishEval.items.filter((i) => i.status === "affordable").length,
        affordableItems: wishEval.items
          .filter((i) => i.status === "affordable")
          .map((i) => ({
            id: i.id,
            name: i.name,
            price: i.price,
            currency: i.currency,
            priceBase: i.priceBase!,
          })),
        possibleBoughtSuggestions: wishEval.items
          .filter((i) => i.possibleBoughtMatch !== null)
          .map((i) => ({
            wishId: i.id,
            wishName: i.name,
            transactionId: i.possibleBoughtMatch!.transactionId,
            merchant: i.possibleBoughtMatch!.merchant,
            bookingDate: i.possibleBoughtMatch!.bookingDate,
            amount: i.possibleBoughtMatch!.amount,
            currency: i.possibleBoughtMatch!.currency,
          })),
      },
      actionItems: {
        openAlertsCount: openAlerts.total,
        unmarkedTransfersCount: unmarkedTransfers.totalUnmarked,
        pendingImportReviewsCount: pendingImports.total,
        pendingYearlyConfirmationsCount: pendingSubs.subscriptions.filter(s => s.cadence === "yearly").length,
        pendingSubscriptionConfirmationsCount: pendingSubs.count,
        uncategorizedTransactionsCount: uncategorizedCount,
        openAlerts: openAlerts.alerts.map((a) => ({
          id: a.id,
          kind: a.kind,
          severity: a.severity,
          title: a.title,
          message: a.message,
        })),
      },
    },
  };
}

function resolveBriefingScopeKey(db: BankDatabase, entity?: string): string {
  const scope = buildEntityScope(db, entity);
  return scope.entityId ?? scope.filter;
}

/**
 * Generates and persists the weekly briefing snapshot in `weekly_briefings`.
 * When `markDelivered = true`, stamps `delivered_at` so `weeklyBriefingDue` clears.
 */
export function generateWeeklyBriefing(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: {
    entity?: string;
    asOfDate?: string;
    persist?: boolean;
    markDelivered?: boolean;
  } = {}
): WeeklyBriefingPayload {
  const persist = options.persist !== false;
  const markDelivered = options.markDelivered === true;
  const payload = buildWeeklyBriefingPayload(db, fx, baseCurrency, options);

  if (!persist) {
    return payload;
  }

  const scopeKey = resolveBriefingScopeKey(db, options.entity);
  const now = db.nowIso();
  const existing = db.get<WeeklyBriefingRow>(
    `SELECT * FROM weekly_briefings WHERE entity_id = ? AND week_start = ?`,
    [scopeKey, payload.weekStart]
  );

  const id = existing?.id ?? `brf_${crypto.randomBytes(6).toString("hex")}`;
  const deliveredAt = markDelivered ? now : (existing?.delivered_at ?? null);
  payload.id = id;
  payload.deliveredAt = deliveredAt;

  db.run(
    `INSERT INTO weekly_briefings (id, entity_id, week_start, generated_at, delivered_at, payload_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(entity_id, week_start) DO UPDATE SET
       generated_at = excluded.generated_at,
       delivered_at = COALESCE(excluded.delivered_at, weekly_briefings.delivered_at),
       payload_json = excluded.payload_json`,
    [id, scopeKey, payload.weekStart, now, deliveredAt, JSON.stringify(payload)]
  );

  return payload;
}

/**
 * Called at the end of `bilan sync` / `syncAll` to persist this week's briefing snapshot
 * if none exists yet for the current ISO week (or `>= 7` days have elapsed since the last one).
 */
export function maybeGenerateWeeklyBriefing(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string } = {}
): WeeklyBriefingPayload | null {
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const scopeKey = resolveBriefingScopeKey(db, options.entity);
  const weekStart = getIsoWeekStart(asOfDate);

  const existing = db.get<WeeklyBriefingRow>(
    `SELECT * FROM weekly_briefings WHERE entity_id = ? AND week_start = ?`,
    [scopeKey, weekStart]
  );
  if (existing) {
    // Refresh payload in-place for the current week while preserving existing delivered_at!
    return generateWeeklyBriefing(db, fx, baseCurrency, {
      entity: options.entity,
      asOfDate,
      persist: true,
      markDelivered: false,
    });
  }

  return generateWeeklyBriefing(db, fx, baseCurrency, {
    entity: options.entity,
    asOfDate,
    persist: true,
    markDelivered: false,
  });
}

/**
 * Strictly read-only check whether an undelivered weekly briefing is waiting to be presented.
 */
export function isWeeklyBriefingDue(
  db: BankDatabase,
  options: { entity?: string; asOfDate?: string } = {}
): {
  due: boolean;
  weekStart: string;
  briefingId: string | null;
  generatedAt: string | null;
  briefingUri: string;
} {
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const weekStart = getIsoWeekStart(asOfDate);
  const scopeKey = resolveBriefingScopeKey(db, options.entity);

  const currentWeek = db.get<WeeklyBriefingRow>(
    `SELECT * FROM weekly_briefings WHERE entity_id = ? AND week_start = ?`,
    [scopeKey, weekStart]
  );
  if (currentWeek) {
    return {
      due: currentWeek.delivered_at === null,
      weekStart,
      briefingId: currentWeek.id,
      generatedAt: currentWeek.generated_at,
      briefingUri: "bilan://briefing/latest",
    };
  }

  // Fallback check on global 'all' briefing if scoped entity has no dedicated row yet
  if (scopeKey !== "all") {
    const allRow = db.get<WeeklyBriefingRow>(
      `SELECT * FROM weekly_briefings WHERE entity_id = 'all' AND week_start = ?`,
      [weekStart]
    );
    if (allRow) {
      return {
        due: allRow.delivered_at === null,
        weekStart,
        briefingId: allRow.id,
        generatedAt: allRow.generated_at,
        briefingUri: "bilan://briefing/latest",
      };
    }
  }

  // If no briefing has ever been delivered in the last 7 days AND ledger has transactions, mark due!
  const lastDelivered = db.get<{ delivered_at: string | null }>(
    `SELECT MAX(delivered_at) AS delivered_at FROM weekly_briefings WHERE entity_id IN (?, 'all')`,
    [scopeKey]
  );
  const hasAnyTx =
    (db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM transactions`)?.cnt ?? 0) > 0;
  const due =
    hasAnyTx &&
    (!lastDelivered?.delivered_at ||
      Date.now() - Date.parse(lastDelivered.delivered_at) >= 7 * 86400000);

  return {
    due,
    weekStart,
    briefingId: null,
    generatedAt: null,
    briefingUri: "bilan://briefing/latest",
  };
}

/**
 * Serves the latest weekly briefing (for MCP resource `bilan://briefing/latest`,
 * MCP tool `weekly_briefing`, CLI `bilan briefing`, and Web UI).
 * Strictly read-only when `persist = false`!
 */
export function getLatestWeeklyBriefing(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: {
    entity?: string;
    asOfDate?: string;
    persist?: boolean;
    markDelivered?: boolean;
  } = {}
): WeeklyBriefingPayload {
  const persist = options.persist === true;
  const markDelivered = options.markDelivered === true;
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  if (persist) {
    return generateWeeklyBriefing(db, fx, baseCurrency, {
      entity: options.entity,
      asOfDate,
      persist: true,
      markDelivered,
    });
  }

  // Actions and upcoming dates can change between syncs. Preserve delivery
  // metadata while computing the same live numbers as the writable path.
  const payload = buildWeeklyBriefingPayload(db, fx, baseCurrency, {
    entity: options.entity,
    asOfDate,
  });
  const stored = db.get<Pick<WeeklyBriefingRow, "id" | "delivered_at">>(
    `SELECT id, delivered_at FROM weekly_briefings WHERE entity_id = ? AND week_start = ?`,
    [resolveBriefingScopeKey(db, options.entity), payload.weekStart]
  );
  if (stored) {
    payload.id = stored.id;
    payload.deliveredAt = stored.delivered_at;
  }
  return payload;
}
