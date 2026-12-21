import { createHash } from "node:crypto";
import type { BankDatabase } from "../db/database.js";
import { addDaysIso } from "../utils/dates.js";

interface Snapshot {
  as_of_date: string;
  captured_at: string;
  account_set: string;
  observed_base: number;
  reserve_base: number;
  predicted_7: number;
  predicted_30: number;
  baseline_7: number;
  baseline_30: number;
  needs_info: number;
}

// Store one comparable point per day. There are no merchant, transaction,
// account names or event arrays in this history.
export function storeForecastSnapshot(
  db: BankDatabase,
  input: {
    entityId: string;
    currency: string;
    date: string;
    capturedAt: string;
    accounts: Array<{ accountId: string; currency: string; type: string; liquid: boolean }>;
    observed: number;
    reserve: number;
    predicted7: number;
    predicted30: number;
    baseline7: number;
    baseline30: number;
    needsInfo: boolean;
  }
) {
  const coverage = input.accounts.map((a) => [a.accountId, a.currency, a.type, a.liquid]);
  const accountSet = createHash("sha256").update(JSON.stringify(coverage)).digest("hex");
  db.run(
    `INSERT INTO forecast_snapshots
    (entity_id,base_currency,as_of_date,captured_at,account_set,observed_base,reserve_base,
     predicted_7,predicted_30,baseline_7,baseline_30,needs_info)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(entity_id,base_currency,as_of_date) DO UPDATE SET
      captured_at=excluded.captured_at,account_set=excluded.account_set,
      observed_base=excluded.observed_base,reserve_base=excluded.reserve_base,
      predicted_7=excluded.predicted_7,predicted_30=excluded.predicted_30,
      baseline_7=excluded.baseline_7,baseline_30=excluded.baseline_30,needs_info=excluded.needs_info
    WHERE excluded.captured_at > forecast_snapshots.captured_at`,
    [
      input.entityId,
      input.currency,
      input.date,
      input.capturedAt,
      accountSet,
      input.observed,
      input.reserve,
      input.predicted7,
      input.predicted30,
      input.baseline7,
      input.baseline30,
      Number(input.needsInfo),
    ]
  );
}

function median(values: number[]) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const i = Math.floor(values.length / 2);
  return Number(((values[i] + values[Math.floor((values.length - 1) / 2)]) / 2).toFixed(2));
}

// These are point-in-time comparisons. A transient dip during the day cannot
// be confirmed or ruled out by a single observed bank balance.
export function forecastAccuracy(db: BankDatabase, entityId: string, currency: string, asOfDate: string) {
  const rows = db.all<Snapshot>(
    `SELECT * FROM forecast_snapshots
    WHERE entity_id=? AND base_currency=? AND as_of_date BETWEEN ? AND ? ORDER BY as_of_date`,
    [entityId, currency, addDaysIso(asOfDate, -395), asOfDate]
  );
  const byDate = new Map(rows.map((r) => [r.as_of_date, r]));
  const compare = (horizon: 7 | 30) => {
    const errors: number[] = [],
      baselineErrors: number[] = [];
    let observedDeficits = 0,
      missed = 0,
      falseAlarms = 0,
      baselineMissed = 0,
      baselineFalse = 0,
      missing = 0,
      differentCoverage = 0;
    for (const r of rows) {
      const due = addDaysIso(r.as_of_date, horizon);
      if (due > asOfDate) continue;
      const actual = byDate.get(due);
      if (!actual) {
        missing++;
        continue;
      }
      if (actual.account_set !== r.account_set) {
        differentCoverage++;
        continue;
      }
      const estimated = r[`predicted_${horizon}`];
      const simple = r[`baseline_${horizon}`];
      errors.push(Math.abs(actual.observed_base - estimated));
      baselineErrors.push(Math.abs(actual.observed_base - simple));
      const deficit = actual.observed_base < r.reserve_base;
      if (deficit) observedDeficits++;
      if (deficit && estimated >= r.reserve_base) missed++;
      if (!deficit && estimated < r.reserve_base) falseAlarms++;
      if (deficit && simple >= r.reserve_base) baselineMissed++;
      if (!deficit && simple < r.reserve_base) baselineFalse++;
    }
    return {
      compared: errors.length,
      missingObservations: missing,
      changedAccountSets: differentCoverage,
      medianAbsoluteErrorBase: median(errors),
      baselineMedianAbsoluteErrorBase: median(baselineErrors),
      observedDeficits,
      missedDeficits: missed,
      falseAlarms,
      baselineMissedDeficits: baselineMissed,
      baselineFalseAlarms: baselineFalse,
    };
  };
  return {
    snapshots: rows.length,
    needsInfoCount: rows.filter((r) => r.needs_info === 1).length,
    lastCapturedAt: rows.at(-1)?.captured_at ?? null,
    at7Days: compare(7),
    at30Days: compare(30),
  };
}
