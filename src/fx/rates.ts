import type { BankDatabase } from "../db/database.js";
import { formatLocalDate, isValidIsoDate } from "../utils/dates.js";

export interface FxRateResult {
  rate: number;
  rateDate: string;
  source: string;
}

export interface FxConversionResult {
  amount: number;
  rate: number;
  rateDate: string;
  source: string;
}

export interface FxTryConversionResult {
  amount: number | null;
  rate: number | null;
  rateDate: string | null;
  source: string;
  warning?: string;
}

/**
 * Offline fallback rates expressed as 1 CURRENCY = X RON.
 * Kept strictly IN-MEMORY as a last resort when network fetch fails and SQLite
 * has no cached live rate yet. Never persisted into `fx_rates`.
 */
const FALLBACK_TO_RON: Record<string, number> = {
  RON: 1,
  EUR: 4.98,
  GBP: 5.95,
  USD: 4.65,
  CHF: 5.3,
  PLN: 1.16,
  HUF: 0.0125,
  BGN: 2.55,
  SEK: 0.44,
  NOK: 0.42,
  DKK: 0.67,
  CAD: 3.3,
  AUD: 3.05,
  JPY: 0.03,
};

const BNR_LATEST_XML_URL = "https://curs.bnr.ro/nbrfxrates.xml";
const FRANKFURTER_LATEST_URL = "https://api.frankfurter.dev/v1/latest?base=EUR";

function olderDate(a: string, b: string): string {
  return a <= b ? a : b;
}

export class FxRateService {
  private lastRefreshAttemptMs = 0;
  private readonly fetchedHistoryYears = new Set<string>();

  constructor(
    private readonly db: BankDatabase,
    private readonly allowNetwork = true
  ) {}

  /**
   * Refreshes daily FX rates from BNR XML (primary for RON) and Frankfurter ECB (fallback).
   * Checks `fetched_at` against start of local day so weekends/holidays never trigger
   * redundant network calls when BNR's latest `rate_date` is Friday.
   */
  async refreshIfNeeded(force = false): Promise<{
    updated: number;
    source: string;
    rateDate: string;
  }> {
    const today = formatLocalDate();
    const now = new Date();
    const startOfLocalDayIso = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).toISOString();

    if (!force) {
      const fetchedToday = this.db.get<{ cnt: number; max_date: string | null }>(
        `SELECT COUNT(*) AS cnt, MAX(rate_date) AS max_date
         FROM fx_rates
         WHERE fetched_at >= ? AND source IN ('bnr', 'frankfurter')`,
        [startOfLocalDayIso]
      );
      if ((fetchedToday?.cnt ?? 0) >= 3) {
        return {
          updated: 0,
          source: "cache",
          rateDate: fetchedToday?.max_date ?? today,
        };
      }
      // Avoid retrying network within 10 minutes on transient failure
      if (Date.now() - this.lastRefreshAttemptMs < 10 * 60 * 1000) {
        return { updated: 0, source: "cooldown", rateDate: today };
      }
    }

    this.lastRefreshAttemptMs = Date.now();

    if (!this.allowNetwork) {
      return { updated: 0, source: "fallback", rateDate: today };
    }

    // 1. Try BNR official XML feed first (best accuracy for RON base currency)
    try {
      const bnr = await this.fetchBnrRates();
      if (bnr.rates.size > 0) {
        const count = this.storeRatesToRon(bnr.date, bnr.rates, "bnr");
        return { updated: count, source: "bnr", rateDate: bnr.date };
      }
    } catch {
      // Fall through to ECB Frankfurter
    }

    // 2. Fallback to ECB Frankfurter API
    try {
      const ecb = await this.fetchFrankfurterRates();
      if (ecb.ratesToRon.size > 0) {
        const count = this.storeRatesToRon(ecb.date, ecb.ratesToRon, "frankfurter");
        return { updated: count, source: "frankfurter", rateDate: ecb.date };
      }
    } catch {
      // Fall through to in-memory offline fallback rates (never persisted)
    }

    return { updated: 0, source: "fallback", rateDate: today };
  }

  /**
   * Backfills historical daily FX rates for `[minDate, maxDate]` when syncing
   * older transactions whose dates predate the earliest stored live FX rate.
   */
  async ensureHistoricalRates(minDate: string, maxDate?: string): Promise<number> {
    if (!this.allowNetwork || !isValidIsoDate(minDate)) return 0;
    const endDate = maxDate && isValidIsoDate(maxDate) ? maxDate : formatLocalDate();
    if (minDate > endDate) return 0;

    const earliestLive = this.db.get<{ min_date: string | null }>(
      `SELECT MIN(rate_date) AS min_date
       FROM fx_rates
       WHERE source IN ('bnr', 'frankfurter')`
    );
    // Allow a 4-day weekend/holiday cushion
    if (earliestLive?.min_date && earliestLive.min_date <= minDate) {
      return 0;
    }

    const rangeKey = `${minDate}..${endDate}`;
    if (this.fetchedHistoryYears.has(rangeKey)) return 0;
    this.fetchedHistoryYears.add(rangeKey);

    let totalStored = 0;

    // 1. Try Frankfurter range endpoint (fast JSON for arbitrary date window)
    try {
      const url = `https://api.frankfurter.dev/v1/${encodeURIComponent(minDate)}..${encodeURIComponent(endDate)}?base=EUR`;
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000),
        headers: { "User-Agent": "bilan/1.0" },
      });
      if (response.ok) {
        const data = (await response.json()) as {
          rates?: Record<string, Record<string, number>>;
        };
        const byDate = data.rates ?? {};
        const batches: Array<{ date: string; ratesToRon: Map<string, number> }> = [];
        for (const [dt, eurRates] of Object.entries(byDate)) {
          if (!isValidIsoDate(dt)) continue;
          const eurToRon = eurRates?.RON;
          if (!eurToRon || !Number.isFinite(eurToRon) || eurToRon <= 0) continue;
          const map = new Map<string, number>();
          map.set("EUR", eurToRon);
          for (const [ccy, perEur] of Object.entries(eurRates)) {
            if (ccy !== "RON" && Number.isFinite(perEur) && perEur > 0) {
              map.set(ccy.toUpperCase(), eurToRon / perEur);
            }
          }
          batches.push({ date: dt, ratesToRon: map });
        }
        if (batches.length > 0) {
          totalStored += this.storeBatchRatesToRon(batches, "frankfurter");
          return totalStored;
        }
      }
    } catch {
      // Fall through to BNR yearly XML archive
    }

    // 2. Fallback: BNR yearly XML archive
    const startYear = Number.parseInt(minDate.slice(0, 4), 10);
    const endYear = Number.parseInt(endDate.slice(0, 4), 10);
    for (let y = startYear; y <= endYear; y++) {
      try {
        const url = `https://curs.bnr.ro/files/xml/years/nbrfxrates${y}.xml`;
        const response = await fetch(url, {
          signal: AbortSignal.timeout(10000),
          headers: { "User-Agent": "bilan/1.0" },
        });
        if (!response.ok) continue;
        const xml = await response.text();
        const cubes = this.parseBnrArchiveXml(xml).filter(
          (c) => c.date >= minDate && c.date <= endDate
        );
        if (cubes.length > 0) {
          totalStored += this.storeBatchRatesToRon(
            cubes.map((c) => ({ date: c.date, ratesToRon: c.rates })),
            "bnr"
          );
        }
      } catch {
        // Non-fatal historical backfill failure
      }
    }

    return totalStored;
  }

  /**
   * Parses all `<Cube date="YYYY-MM-DD">...</Cube>` blocks from BNR XML (daily or yearly archive),
   * independent of attribute ordering on `<Rate ...>`.
   */
  parseBnrArchiveXml(xml: string): Array<{ date: string; rates: Map<string, number> }> {
    const cubes: Array<{ date: string; rates: Map<string, number> }> = [];
    const cubeRegex = /<Cube\b([^>]*)>([\s\S]*?)<\/Cube>/gi;
    let cubeMatch: RegExpExecArray | null;

    while ((cubeMatch = cubeRegex.exec(xml)) !== null) {
      const cubeAttrs = cubeMatch[1] ?? "";
      const cubeBody = cubeMatch[2] ?? "";
      const dateAttr = cubeAttrs.match(/\bdate="(\d{4}-\d{2}-\d{2})"/i);
      const date = dateAttr?.[1] ?? formatLocalDate();
      const rates = new Map<string, number>();

      const rateRegex = /<Rate\b([^>]*)>([^<]+)<\/Rate>/gi;
      let rateMatch: RegExpExecArray | null;
      while ((rateMatch = rateRegex.exec(cubeBody)) !== null) {
        const attrs = rateMatch[1] ?? "";
        const currencyMatch = attrs.match(/\bcurrency="([A-Za-z]{3})"/i);
        if (!currencyMatch) continue;
        const multiplierMatch = attrs.match(/\bmultiplier="(\d+(?:\.\d+)?)"/i);
        const currency = currencyMatch[1].toUpperCase();
        const multiplier = multiplierMatch ? Number.parseFloat(multiplierMatch[1]) : 1;
        const value = Number.parseFloat((rateMatch[2] ?? "").trim());
        if (Number.isFinite(value) && value > 0 && Number.isFinite(multiplier) && multiplier > 0) {
          rates.set(currency, value / multiplier);
        }
      }

      if (rates.size > 0) {
        cubes.push({ date, rates });
      }
    }

    return cubes;
  }

  /**
   * Parses BNR's official daily XML format (returns the latest Cube block):
   * <Cube date="2026-12-04"><Rate currency="EUR">4.9775</Rate><Rate currency="HUF" multiplier="100">1.2345</Rate></Cube>
   */
  parseBnrXml(xml: string): { date: string; rates: Map<string, number> } {
    const cubes = this.parseBnrArchiveXml(xml);
    if (cubes.length > 0) {
      cubes.sort((a, b) => a.date.localeCompare(b.date));
      return cubes[cubes.length - 1];
    }
    return { date: formatLocalDate(), rates: new Map() };
  }

  private async fetchBnrRates(): Promise<{ date: string; rates: Map<string, number> }> {
    const response = await fetch(BNR_LATEST_XML_URL, {
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "bilan/1.0" },
    });
    if (!response.ok) {
      throw new Error(`BNR HTTP ${response.status}`);
    }
    const xml = await response.text();
    return this.parseBnrXml(xml);
  }

  private async fetchFrankfurterRates(): Promise<{
    date: string;
    ratesToRon: Map<string, number>;
  }> {
    const response = await fetch(FRANKFURTER_LATEST_URL, {
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "bilan/1.0" },
    });
    if (!response.ok) {
      throw new Error(`Frankfurter HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      date?: string;
      rates?: Record<string, number>;
    };
    const date = data.date && isValidIsoDate(data.date) ? data.date : formatLocalDate();
    const eurRates = data.rates ?? {};
    const eurToRon = eurRates.RON;
    const ratesToRon = new Map<string, number>();
    if (eurToRon && Number.isFinite(eurToRon) && eurToRon > 0) {
      ratesToRon.set("EUR", eurToRon);
      for (const [ccy, perEur] of Object.entries(eurRates)) {
        if (ccy !== "RON" && Number.isFinite(perEur) && perEur > 0) {
          ratesToRon.set(ccy.toUpperCase(), eurToRon / perEur);
        }
      }
    }
    return { date, ratesToRon };
  }

  private storeRatesToRon(
    rateDate: string,
    ratesToRon: Map<string, number>,
    source: string
  ): number {
    return this.storeBatchRatesToRon([{ date: rateDate, ratesToRon }], source);
  }

  private storeBatchRatesToRon(
    batches: Array<{ date: string; ratesToRon: Map<string, number> }>,
    source: string
  ): number {
    const now = this.db.nowIso();
    let count = 0;
    this.db.transaction(() => {
      // Remove any legacy persisted fallback rows once real FX rates arrive
      this.db.run(`DELETE FROM fx_rates WHERE source = 'fallback'`);

      const stmt = this.db.db.prepare(
        `INSERT INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
         VALUES (?, ?, 'RON', ?, ?, ?)
         ON CONFLICT(rate_date, from_currency, to_currency)
         DO UPDATE SET
           rate = excluded.rate,
           source = excluded.source,
           fetched_at = excluded.fetched_at
         WHERE fx_rates.source != 'bnr' OR excluded.source = 'bnr'`
      );
      for (const batch of batches) {
        for (const [ccy, rate] of batch.ratesToRon.entries()) {
          if (!Number.isFinite(rate) || rate <= 0) continue;
          stmt.run(batch.date, ccy.toUpperCase(), rate, source, now);
          count++;
        }
      }
    });
    return count;
  }

  /**
   * Non-throwing rate lookup that returns `null` if no FX rate exists for the currency pair.
   */
  tryGetRate(fromCurrency: string, toCurrency: string, date?: string): FxRateResult | null {
    const from = (fromCurrency || "").trim().toUpperCase();
    const to = (toCurrency || "").trim().toUpperCase();
    const targetDate = date && isValidIsoDate(date) ? date : formatLocalDate();

    if (!from || !to) return null;
    if (from === to) {
      return { rate: 1, rateDate: targetDate, source: "identity" };
    }

    // Direct lookup
    const direct = this.lookupStoredRate(from, to, targetDate);
    if (direct && direct.rate > 0) return direct;

    // Inverse lookup
    const inverse = this.lookupStoredRate(to, from, targetDate);
    if (inverse && inverse.rate > 0) {
      return {
        rate: 1 / inverse.rate,
        rateDate: inverse.rateDate,
        source: inverse.source,
      };
    }

    // Triangulate via RON (using live DB rate first, in-memory fallback second)
    const fromToRon =
      from === "RON"
        ? { rate: 1, rateDate: targetDate, source: "identity" }
        : this.lookupStoredRate(from, "RON", targetDate) ?? this.fallbackToRon(from, targetDate);

    const toToRon =
      to === "RON"
        ? { rate: 1, rateDate: targetDate, source: "identity" }
        : this.lookupStoredRate(to, "RON", targetDate) ?? this.fallbackToRon(to, targetDate);

    if (fromToRon && toToRon && fromToRon.rate > 0 && toToRon.rate > 0) {
      const rateDate =
        from === "RON"
          ? toToRon.rateDate
          : to === "RON"
            ? fromToRon.rateDate
            : olderDate(fromToRon.rateDate, toToRon.rateDate);
      const source =
        fromToRon.source === "fallback" || toToRon.source === "fallback"
          ? "fallback"
          : fromToRon.source === "identity"
            ? toToRon.source
            : fromToRon.source;
      return {
        rate: fromToRon.rate / toToRon.rate,
        rateDate,
        source,
      };
    }

    return null;
  }

  /**
   * Looks up conversion rate `1 fromCurrency = X toCurrency` on or before `date`.
   * Triangulates automatically through RON if needed (e.g. GBP -> EUR).
   */
  getRate(fromCurrency: string, toCurrency: string, date?: string): FxRateResult {
    const res = this.tryGetRate(fromCurrency, toCurrency, date);
    if (!res) {
      throw new Error(
        `No FX rate available for ${fromCurrency.toUpperCase()} -> ${toCurrency.toUpperCase()}`
      );
    }
    return res;
  }

  /**
   * Non-throwing conversion for sync/analytics paths so an unsupported currency
   * (e.g. MDL, AED) degrades gracefully instead of crashing HTTP 500 or aborting a sync.
   */
  tryConvert(
    amount: number,
    fromCurrency: string,
    toCurrency: string,
    date?: string
  ): FxTryConversionResult {
    const fx = this.tryGetRate(fromCurrency, toCurrency, date);
    if (!fx) {
      return {
        amount: null,
        rate: null,
        rateDate: null,
        source: "missing",
        warning: `No FX rate available for ${fromCurrency.toUpperCase()} -> ${toCurrency.toUpperCase()}`,
      };
    }
    return {
      amount: Number((amount * fx.rate).toFixed(2)),
      rate: fx.rate,
      rateDate: fx.rateDate,
      source: fx.source,
    };
  }

  convert(
    amount: number,
    fromCurrency: string,
    toCurrency: string,
    date?: string
  ): FxConversionResult {
    const fx = this.getRate(fromCurrency, toCurrency, date);
    return {
      amount: Number((amount * fx.rate).toFixed(2)),
      rate: fx.rate,
      rateDate: fx.rateDate,
      source: fx.source,
    };
  }

  private lookupStoredRate(
    from: string,
    to: string,
    targetDate: string
  ): FxRateResult | null {
    return this.db.readOnce(["fx", from, to, targetDate], () => this.readStoredRate(from, to, targetDate));
  }

  private readStoredRate(from: string, to: string, targetDate: string): FxRateResult | null {
    // Prefer closest live (non-fallback) rate on or before targetDate
    const onOrBefore = this.db.get<{ rate: number; rate_date: string; source: string }>(
      `SELECT rate, rate_date, source FROM fx_rates
       WHERE from_currency = ? AND to_currency = ? AND rate_date <= ?
         AND rate > 0 AND source != 'fallback'
       ORDER BY rate_date DESC LIMIT 1`,
      [from, to, targetDate]
    );
    if (onOrBefore) {
      return {
        rate: onOrBefore.rate,
        rateDate: onOrBefore.rate_date,
        source: onOrBefore.source,
      };
    }
    // Otherwise nearest available live rate (useful when backfilling historical transactions)
    const earliest = this.db.get<{ rate: number; rate_date: string; source: string }>(
      `SELECT rate, rate_date, source FROM fx_rates
       WHERE from_currency = ? AND to_currency = ?
         AND rate > 0 AND source != 'fallback'
       ORDER BY rate_date ASC LIMIT 1`,
      [from, to]
    );
    if (earliest) {
      return {
        rate: earliest.rate,
        rateDate: earliest.rate_date,
        source: earliest.source,
      };
    }
    return null;
  }

  private fallbackToRon(currency: string, targetDate: string): FxRateResult | null {
    const rate = FALLBACK_TO_RON[currency];
    if (!rate || rate <= 0) return null;
    return { rate, rateDate: targetDate, source: "fallback" };
  }
}
