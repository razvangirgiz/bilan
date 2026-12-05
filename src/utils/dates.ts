/**
 * Local-calendar & UTC-safe calendar date helpers so financial queries, budgets,
 * recurrence stepping, and UI presets never drift across timezones or DST transitions.
 */

export function formatLocalDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatLocalMonth(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/**
 * Returns `YYYY-MM-DD` for `days` offset from `base` in local time.
 */
export function addDaysLocal(days: number, base: Date = new Date()): string {
  const copy = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return formatLocalDate(copy);
}

/**
 * Subtracts `months` from a local Date without day-31 rollover (e.g., Mar 31 - 1 month -> Feb 28/29).
 */
export function subtractMonthsClamped(months: number, base: Date = new Date()): Date {
  const totalMonths = base.getFullYear() * 12 + base.getMonth() - months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(base.getDate(), maxDay);
  return new Date(targetYear, targetMonth, clampedDay);
}

export function isValidIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidYearMonth(value: string | null | undefined): value is string {
  return Boolean(value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value));
}

export function lastDayOfMonth(yearMonth: string): string {
  if (!isValidYearMonth(yearMonth)) {
    throw new Error(`Invalid year-month: ${yearMonth}`);
  }
  const [y, m] = yearMonth.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${yearMonth}-${String(lastDay).padStart(2, "0")}`;
}

export function daysInYearMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

/**
 * DST-safe exact integer calendar day difference: `isoB - isoA`.
 * Positive when `isoB` is later than `isoA`.
 */
export function calendarDaysBetween(isoA: string, isoB: string): number {
  const cleanA = isoA.slice(0, 10);
  const cleanB = isoB.slice(0, 10);
  if (!isValidIsoDate(cleanA) || !isValidIsoDate(cleanB)) {
    throw new Error(`Invalid ISO date(s): ${isoA}, ${isoB}`);
  }
  const [ay, am, ad] = cleanA.split("-").map(Number);
  const [by, bm, bd] = cleanB.split("-").map(Number);
  const aUtc = Date.UTC(ay, am - 1, ad);
  const bUtc = Date.UTC(by, bm - 1, bd);
  return Math.round((bUtc - aUtc) / 86400000);
}

/**
 * Adds `days` to an ISO `YYYY-MM-DD` date in pure UTC calendar arithmetic (DST-immune).
 */
export function addDaysIso(isoDate: string, days: number): string {
  const clean = isoDate.slice(0, 10);
  if (!isValidIsoDate(clean)) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const [y, m, d] = clean.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Adds `months` to an ISO `YYYY-MM-DD` date clamping to month-end (e.g., Jan 31 + 1m -> Feb 28/29).
 * Optional `anchorDay` preserves original billing day across Feb clamping (e.g. Feb 28 -> Mar 31).
 */
export function addMonthsIso(isoDate: string, months: number, anchorDay?: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const maxDay = daysInYearMonth(targetYear, targetMonth);
  const desiredDay = anchorDay ?? d;
  const clampedDay = Math.min(Math.max(1, desiredDay), maxDay);
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

export function addYearsIso(isoDate: string, years: number, anchorDay?: number): string {
  return addMonthsIso(isoDate, years * 12, anchorDay);
}

/**
 * Returns the ISO Monday (`YYYY-MM-DD`) of the week containing `isoDate`.
 */
export function getIsoWeekStart(isoDate: string = formatLocalDate()): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon..6=Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  return addDaysIso(isoDate, offsetToMonday);
}

/**
 * Returns the trailing `count` COMPLETE calendar months (`YYYY-MM`) strictly before
 * the month containing `asOfIsoDate`, sorted ascending.
 */
export function listCompleteCalendarMonths(
  count: number,
  asOfIsoDate: string = formatLocalDate()
): string[] {
  const [y, m] = asOfIsoDate.split("-").map(Number);
  const months: string[] = [];
  for (let i = count; i >= 1; i--) {
    const total = y * 12 + (m - 1) - i;
    const ty = Math.floor(total / 12);
    const tm = ((total % 12) + 12) % 12 + 1;
    months.push(`${String(ty).padStart(4, "0")}-${String(tm).padStart(2, "0")}`);
  }
  return months;
}

export type RecurrenceCadence = "weekly" | "monthly" | "quarterly" | "yearly";

/**
 * Steps an ISO date forward by one cadence period using calendar clamping.
 */
export function stepRecurrenceDate(
  isoDate: string,
  cadence: RecurrenceCadence,
  anchorDay?: number
): string {
  switch (cadence) {
    case "weekly":
      return addDaysIso(isoDate, 7);
    case "monthly":
      return addMonthsIso(isoDate, 1, anchorDay);
    case "quarterly":
      return addMonthsIso(isoDate, 3, anchorDay);
    case "yearly":
      return addYearsIso(isoDate, 1, anchorDay);
  }
}

/**
 * Expands EVERY scheduled occurrence of a recurring obligation within `[windowStart, windowEnd]`.
 * Supports both cadence-anchored schedules (`startDate` + `cadence`) and fixed monthly `dueDay`.
 * Used identically by `upcoming_charges(days)` and `upcomingObligationsBeforeIncomeBase`.
 */
export function expandOccurrencesInWindow(params: {
  windowStart: string;
  windowEnd: string;
  cadence?: RecurrenceCadence;
  startDate?: string;
  dueDay?: number;
  maxOccurrences?: number;
}): string[] {
  const { windowStart, windowEnd, maxOccurrences = 100 } = params;
  if (!isValidIsoDate(windowStart) || !isValidIsoDate(windowEnd) || windowEnd < windowStart) {
    return [];
  }

  const results: string[] = [];

  if (params.dueDay !== undefined && !params.cadence) {
    const day = Math.min(Math.max(1, Math.round(params.dueDay)), 31);
    const [sy, sm] = windowStart.split("-").map(Number);
    const [ey, em] = windowEnd.split("-").map(Number);
    const startYm = sy * 12 + (sm - 1);
    const endYm = ey * 12 + (em - 1);
    for (let ym = startYm; ym <= endYm && results.length < maxOccurrences; ym++) {
      const y = Math.floor(ym / 12);
      const m = ((ym % 12) + 12) % 12 + 1;
      const clamped = Math.min(day, daysInYearMonth(y, m));
      const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
      if (iso >= windowStart && iso <= windowEnd) {
        results.push(iso);
      }
    }
    return results;
  }

  if (!params.startDate || !isValidIsoDate(params.startDate) || !params.cadence) return [];

  const cadence = params.cadence;
  const anchorDay =
    params.dueDay !== undefined
      ? Math.min(Math.max(1, Math.round(params.dueDay)), 31)
      : Number(params.startDate.split("-")[2]);
  let cursor = params.startDate;

  // Snap initial occurrence to explicit dueDay for month/quarter/year schedules
  if (params.dueDay !== undefined && cadence !== "weekly") {
    const [cy, cm] = cursor.split("-").map(Number);
    const snapped = `${String(cy).padStart(4, "0")}-${String(cm).padStart(2, "0")}-${String(Math.min(anchorDay, daysInYearMonth(cy, cm))).padStart(2, "0")}`;
    cursor = snapped < params.startDate ? stepRecurrenceDate(snapped, cadence, anchorDay) : snapped;
  }

  // Step forward if cursor starts before windowStart (fast-jump distant starts to prevent unbounded loops)
  if (cursor < windowStart) {
    const diffDays = calendarDaysBetween(cursor, windowStart);
    if (cadence === "weekly" && diffDays > 14) {
      cursor = addDaysIso(cursor, Math.floor((diffDays - 7) / 7) * 7);
    } else if (cadence === "monthly" && diffDays > 60) {
      const [cy, cm] = cursor.split("-").map(Number);
      const [wy, wm] = windowStart.split("-").map(Number);
      const deltaM = Math.max(0, (wy - cy) * 12 + (wm - cm) - 1);
      if (deltaM > 0) cursor = addMonthsIso(cursor, deltaM, anchorDay);
    } else if (cadence === "quarterly" && diffDays > 180) {
      const [cy, cm] = cursor.split("-").map(Number);
      const [wy, wm] = windowStart.split("-").map(Number);
      const deltaQ = Math.max(0, Math.floor(((wy - cy) * 12 + (wm - cm)) / 3) - 1);
      if (deltaQ > 0) cursor = addMonthsIso(cursor, deltaQ * 3, anchorDay);
    } else if (cadence === "yearly" && diffDays > 730) {
      const cy = Number(cursor.slice(0, 4));
      const wy = Number(windowStart.slice(0, 4));
      const deltaY = Math.max(0, wy - cy - 1);
      if (deltaY > 0) cursor = addYearsIso(cursor, deltaY, anchorDay);
    }
  }

  let guard = 0;
  while (cursor < windowStart && guard < 1000) {
    const next = stepRecurrenceDate(cursor, cadence, anchorDay);
    if (next <= cursor) break;
    cursor = next;
    guard++;
  }

  // Collect every occurrence inside [windowStart, windowEnd] with hard safety guard
  let collectGuard = 0;
  const maxSteps = Math.max(maxOccurrences * 2, 1000);
  while (cursor <= windowEnd && results.length < maxOccurrences && collectGuard < maxSteps) {
    if (cursor >= windowStart) {
      results.push(cursor);
    }
    const next = stepRecurrenceDate(cursor, cadence, anchorDay);
    if (next <= cursor) break;
    cursor = next;
    collectGuard++;
  }

  return results;
}

/**
 * Checks whether `isoDate`'s day-of-month matches `targetDay` within `±toleranceDays`
 * (correctly wrapping across month boundaries, e.g. day 31 matching day 1).
 */
export function matchesDayOfMonthWithTolerance(
  isoDate: string,
  targetDay: number,
  toleranceDays = 2
): boolean {
  if (!isValidIsoDate(isoDate)) return false;
  const clampedTarget = Math.min(Math.max(1, Math.round(targetDay)), 31);
  const [y, m] = isoDate.split("-").map(Number);
  const candidates = [
    // Previous month target
    (() => {
      const pm = m === 1 ? 12 : m - 1;
      const py = m === 1 ? y - 1 : y;
      const d = Math.min(clampedTarget, daysInYearMonth(py, pm));
      return `${String(py).padStart(4, "0")}-${String(pm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    })(),
    // Current month target
    (() => {
      const d = Math.min(clampedTarget, daysInYearMonth(y, m));
      return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    })(),
    // Next month target
    (() => {
      const nm = m === 12 ? 1 : m + 1;
      const ny = m === 12 ? y + 1 : y;
      const d = Math.min(clampedTarget, daysInYearMonth(ny, nm));
      return `${String(ny).padStart(4, "0")}-${String(nm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    })(),
  ];
  return candidates.some((c) => Math.abs(calendarDaysBetween(c, isoDate)) <= toleranceDays);
}
