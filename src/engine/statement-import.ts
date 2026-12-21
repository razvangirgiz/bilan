import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SQLInputValue } from "node:sqlite";
import type { AppConfig } from "../config.js";
import type { AccountRow, BankDatabase, TransactionRow } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import {
  parseStatementCsvText,
  type CsvColumnMapping,
  type ParsedStatement,
} from "../providers/csv-import.js";
import { parseStatementPdfBuffer } from "../providers/pdf-import.js";
import { buildDeterministicTxId, type NormalizedTransaction } from "../providers/types.js";
import {
  redactSensitivePatterns,
  sanitizeBankText,
  UNTRUSTED_BANK_DATA_WARNING,
} from "../security/sanitize.js";
import { assertValidCurrencyCode } from "../setup/env-writer.js";
import { addDaysIso, addDaysLocal, calendarDaysBetween } from "../utils/dates.js";
import { resolveAlertByDedupKey, upsertFinancialAlert } from "./alerts.js";
import { syncBankCashMovements } from "./cash.js";
import { matchDebtPayments } from "./debts.js";
import { buildEntityScope, DEFAULT_ENTITY_ID, resolveEntity } from "./entities.js";
import {
  isLikelyPersonTransfer,
  merchantsMatchForDedup,
  normalizeMerchant,
} from "./merchants.js";
import { applyRules, seedStarterRulesIfEmpty } from "./rules.js";
import { getSpendingPatterns } from "./patterns.js";
import { refreshSubscriptions } from "./subscriptions.js";
import { detectInternalTransfers } from "./transfers.js";
import { refreshWishStatuses } from "./wishlist.js";

export interface StatementImportRow {
  id: string;
  account_id: string;
  file_name: string;
  file_format: "csv" | "pdf";
  file_hash: string;
  period_start: string | null;
  period_end: string | null;
  opening_balance: number | null;
  closing_balance: number | null;
  statement_sum: number | null;
  stored_delta: number | null;
  reconciliation_diff: number | null;
  reconciliation_status:
    | "not_checked"
    | "ok"
    | "mismatch"
    | "pending_review"
    | "soft_intraday_diff";
  matched_tx_ids_json: string;
  rows_total: number;
  rows_new: number;
  rows_skipped: number;
  rows_needs_review: number;
  rows_other_currency_skipped: number;
  status: string;
  created_at: string;
}

export interface ImportReviewRow {
  id: number;
  import_id: string;
  account_id: string;
  booking_date: string;
  value_date: string | null;
  amount: number;
  currency: string;
  merchant_name: string | null;
  description: string | null;
  external_id: string | null;
  candidate_tx_id: string | null;
  match_reason: string;
  status: "pending" | "imported" | "skipped";
  resolved_tx_id: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface ImportStatementParams {
  filePath?: string;
  fileBuffer?: Buffer;
  csvContent?: string;
  fileName?: string;
  fileFormat?: "csv" | "pdf";
  /** Target existing account ID (recommended for backfilling Open Banking history!). */
  accountId?: string;
  /** Standalone account metadata (used only when accountId is omitted). */
  bankName?: string;
  accountAlias?: string;
  currency?: string;
  currentBalance?: number;
  entityId?: string;
  mapping?: CsvColumnMapping;
  password?: string;
  openingBalance?: number;
  closingBalance?: number;
  dryRun?: boolean;
  /** The wizard explicitly requested a new account. Do not reuse a matching bank and alias. */
  createOnly?: boolean;
}

export interface ImportStatementResult {
  importId: string | null;
  accountId: string;
  fileFormat: "csv" | "pdf";
  fileHash: string;
  duplicateFile: boolean;
  dryRun: boolean;
  newRows: number;
  alreadyStored: number;
  needsReview: number;
  otherCurrencySkipped: number;
  transfersDetected: number;
  rulesMatched: number;
  reconciliation: {
    status: StatementImportRow["reconciliation_status"];
    periodStart: string | null;
    periodEnd: string | null;
    openingBalance: number | null;
    closingBalance: number | null;
    expectedDelta: number | null;
    statementSum: number | null;
    storedDelta: number | null;
    difference: number | null;
    internalMismatch: boolean;
    flagged: boolean;
  };
  summary: string;
}

function minDateDiffDays(incoming: NormalizedTransaction, stored: TransactionRow): number {
  const inDates = [incoming.bookingDate];
  if (incoming.valueDate && incoming.valueDate !== incoming.bookingDate) {
    inDates.push(incoming.valueDate);
  }
  const stDates = [stored.booking_date];
  if (stored.value_date && stored.value_date !== stored.booking_date) {
    stDates.push(stored.value_date);
  }
  let best = Number.POSITIVE_INFINITY;
  for (const a of inDates) {
    for (const b of stDates) {
      const d = Math.abs(calendarDaysBetween(a, b));
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * Re-evaluates boundary-safe balance reconciliation for a committed statement import.
 * Called right after import and automatically again once the last `import_review_queue`
 * item for that import is resolved.
 */
export function reconcileStatementImport(
  db: BankDatabase,
  importId: string
): ImportStatementResult["reconciliation"] {
  const imp = db.get<StatementImportRow>(
    `SELECT * FROM statement_imports WHERE id = ?`,
    [importId]
  );
  if (!imp) {
    throw new Error(`Statement import not found: ${importId}`);
  }

  const acc = db.get<{ entity_id: string; alias: string; bank_name: string }>(
    `SELECT entity_id, alias, bank_name FROM accounts WHERE id = ?`,
    [imp.account_id]
  );

  const pendingReviews =
    db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM import_review_queue WHERE import_id = ? AND status = 'pending'`,
      [importId]
    )?.cnt ?? 0;

  if (imp.opening_balance === null || imp.closing_balance === null) {
    db.run(
      `UPDATE statement_imports SET reconciliation_status = 'not_checked' WHERE id = ?`,
      [importId]
    );
    return {
      status: "not_checked",
      periodStart: imp.period_start,
      periodEnd: imp.period_end,
      openingBalance: imp.opening_balance,
      closingBalance: imp.closing_balance,
      expectedDelta: null,
      statementSum: imp.statement_sum,
      storedDelta: null,
      difference: null,
      internalMismatch: false,
      flagged: false,
    };
  }

  const expectedDelta = Number((imp.closing_balance - imp.opening_balance).toFixed(2));
  const internalMismatch =
    imp.statement_sum !== null && Math.abs(imp.statement_sum - expectedDelta) > 0.02;

  if (pendingReviews > 0) {
    db.run(
      `UPDATE statement_imports SET reconciliation_status = 'pending_review' WHERE id = ?`,
      [importId]
    );
    return {
      status: "pending_review",
      periodStart: imp.period_start,
      periodEnd: imp.period_end,
      openingBalance: imp.opening_balance,
      closingBalance: imp.closing_balance,
      expectedDelta,
      statementSum: imp.statement_sum,
      storedDelta: null,
      difference: null,
      internalMismatch,
      flagged: false,
    };
  }

  // Union of:
  // (a) rows inserted by this import (including resolved review rows),
  // (b) stored rows matched by Pass 1 & Pass 2 (even if OB booking_date shifted ±1d across boundary),
  // (c) any extra booked rows strictly inside (periodStart, periodEnd) on this account.
  const matchedIds: string[] = JSON.parse(imp.matched_tx_ids_json || "[]");
  const resolvedImportIds = db
    .all<{ resolved_tx_id: string }>(
      `SELECT resolved_tx_id FROM import_review_queue
       WHERE import_id = ? AND status = 'imported' AND resolved_tx_id IS NOT NULL`,
      [importId]
    )
    .map((r) => r.resolved_tx_id);

  const unionMap = new Map<string, { booking_date: string; amount: number; inMatchedOrImported: boolean }>();

  const importedRows = db.all<{ id: string; booking_date: string; amount: number }>(
    `SELECT id, booking_date, amount FROM transactions
     WHERE account_id = ? AND import_id = ? AND status != 'pending'`,
    [imp.account_id, importId]
  );
  for (const r of importedRows) {
    unionMap.set(r.id, { booking_date: r.booking_date, amount: r.amount, inMatchedOrImported: true });
  }

  const explicitIds = Array.from(new Set([...matchedIds, ...resolvedImportIds]));
  if (explicitIds.length > 0) {
    const placeholders = explicitIds.map(() => "?").join(",");
    const matchedRows = db.all<{ id: string; booking_date: string; amount: number }>(
      `SELECT id, booking_date, amount FROM transactions
       WHERE id IN (${placeholders}) AND status != 'pending'`,
      explicitIds
    );
    for (const r of matchedRows) {
      unionMap.set(r.id, { booking_date: r.booking_date, amount: r.amount, inMatchedOrImported: true });
    }
  }

  // Extra stored rows inside [periodStart, periodEnd] that were NOT in the statement
  let extraOnEndDayOnly = true;
  let extraCount = 0;
  if (imp.period_start && imp.period_end) {
    const inPeriodRows = db.all<{ id: string; booking_date: string; amount: number }>(
      `SELECT id, booking_date, amount FROM transactions
       WHERE account_id = ? AND status != 'pending'
         AND booking_date >= ? AND booking_date <= ?`,
      [imp.account_id, imp.period_start, imp.period_end]
    );
    for (const r of inPeriodRows) {
      if (!unionMap.has(r.id)) {
        unionMap.set(r.id, { booking_date: r.booking_date, amount: r.amount, inMatchedOrImported: false });
        extraCount++;
        if (r.booking_date !== imp.period_end) {
          extraOnEndDayOnly = false;
        }
      }
    }
  }

  const storedDelta = Number(
    Array.from(unionMap.values())
      .reduce((s, r) => s + r.amount, 0)
      .toFixed(2)
  );
  const diff = Number((storedDelta - expectedDelta).toFixed(2));
  const recentCutoff = addDaysLocal(-1);

  let status: StatementImportRow["reconciliation_status"] = "ok";
  if (internalMismatch) {
    status = "mismatch";
  } else if (Math.abs(diff) > 0.02) {
    // Intraday cutoff heuristic: extra rows exist ONLY on periodEnd and periodEnd is recent (or statement internal sum was exact!)
    if (
      extraCount > 0 &&
      extraOnEndDayOnly &&
      imp.period_end &&
      imp.period_end >= recentCutoff &&
      !internalMismatch
    ) {
      status = "soft_intraday_diff";
    } else {
      status = "mismatch";
    }
  }

  db.run(
    `UPDATE statement_imports
     SET stored_delta = ?, reconciliation_diff = ?, reconciliation_status = ?
     WHERE id = ?`,
    [storedDelta, diff, status, importId]
  );

  const dedupKey = `import:mismatch:${importId}`;
  if (status === "mismatch" && acc) {
    upsertFinancialAlert(db, {
      entityId: acc.entity_id,
      kind: "import_balance_mismatch",
      severity: "warning",
      title: `Statement balance mismatch on ${acc.alias}`,
      message: `Statement (${imp.file_name}) expected net change ${expectedDelta.toFixed(2)} vs stored ${storedDelta.toFixed(2)} (diff ${diff.toFixed(2)}).${internalMismatch ? " Statement rows did not sum to opening->closing balance." : ""}`,
      relatedType: "import",
      relatedId: importId,
      dedupKey,
      metadata: {
        importId,
        accountId: imp.account_id,
        expectedDelta,
        statementSum: imp.statement_sum,
        storedDelta,
        difference: diff,
        internalMismatch,
      },
    });
  } else {
    resolveAlertByDedupKey(db, dedupKey);
  }

  return {
    status,
    periodStart: imp.period_start,
    periodEnd: imp.period_end,
    openingBalance: imp.opening_balance,
    closingBalance: imp.closing_balance,
    expectedDelta,
    statementSum: imp.statement_sum,
    storedDelta,
    difference: diff,
    internalMismatch,
    flagged: status === "mismatch",
  };
}

/**
 * Unified CSV/PDF statement ingestion with SHA-256 file fingerprinting, two-pass 1-to-1
 * deduplication (preserving Open Banking rows), near-match review queue, and balance reconciliation.
 */
export async function importStatement(
  db: BankDatabase,
  fx: FxRateService,
  config: AppConfig,
  params: ImportStatementParams
): Promise<ImportStatementResult> {
  // 1. Load raw bytes and determine format
  let rawBytes: Buffer;
  let fileName = params.fileName?.trim() || "statement";
  let fileFormat: "csv" | "pdf";

  if (params.fileBuffer) {
    rawBytes = params.fileBuffer;
    const isPdfMagic = rawBytes.subarray(0, 5).toString("ascii") === "%PDF-";
    fileFormat = params.fileFormat ?? (isPdfMagic || fileName.toLowerCase().endsWith(".pdf") ? "pdf" : "csv");
  } else if (params.csvContent !== undefined) {
    rawBytes = Buffer.from(params.csvContent, "utf8");
    fileFormat = "csv";
    if (!params.fileName) fileName = "upload.csv";
  } else if (params.filePath) {
    const st = fs.statSync(params.filePath);
    if (st.size > 15 * 1024 * 1024) {
      throw new Error("Statement file exceeds maximum allowed size (15 MB).");
    }
    rawBytes = fs.readFileSync(params.filePath);
    fileName = params.fileName?.trim() || path.basename(params.filePath);
    const ext = path.extname(params.filePath).toLowerCase();
    fileFormat = params.fileFormat ?? (ext === ".pdf" ? "pdf" : "csv");
  } else {
    throw new Error("importStatement requires filePath, fileBuffer, or csvContent.");
  }

  const maxBytes = fileFormat === "pdf" ? 15 * 1024 * 1024 : 5 * 1024 * 1024;
  if (rawBytes.byteLength > maxBytes) {
    throw new Error(
      `${fileFormat.toUpperCase()} statement exceeds maximum allowed size (${maxBytes / (1024 * 1024)} MB).`
    );
  }

  const fileHash = crypto.createHash("sha256").update(rawBytes).digest("hex");

  // 2. Resolve target account (existing account preferred; standalone created only if no accountId)
  if (params.createOnly && params.accountId?.trim()) {
    throw new Error("Choose an account or create a new one, not both.");
  }
  let existingAccount: AccountRow | undefined;
  if (params.accountId?.trim()) {
    existingAccount = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [
      params.accountId.trim(),
    ]);
    if (!existingAccount) {
      throw new Error(`Target account not found: ${params.accountId}`);
    }
    if (existingAccount.account_type === "cash" || existingAccount.connection_id === "cash:wallet") {
      throw new Error(
        "Bank statements cannot be imported into a Cash Wallet account. Use add_cash_payment, add_cash_received, or reconcile_cash_balance."
      );
    }
  }

  const targetCurrency = existingAccount
    ? existingAccount.currency.toUpperCase()
    : assertValidCurrencyCode(params.currency ?? config.baseCurrency);

  // 3. Check file fingerprint BEFORE parsing/writing when targeting an existing account
  const computeStandaloneIds = () => {
    const safeBankName = sanitizeBankText(params.bankName ?? "Imported Bank", 120) ?? "Imported Bank";
    const safeAlias = sanitizeBankText(params.accountAlias ?? "Imported Account", 120) ?? "Imported Account";
    let slug = `${safeBankName}-${safeAlias}`
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!slug) {
      slug = `acct-${crypto
        .createHash("sha256")
        .update(`${safeBankName}|${safeAlias}`)
        .digest("hex")
        .slice(0, 12)}`;
    }
    const providerTag = fileFormat === "pdf" ? "pdf" : "csv";
    // Reuse an existing standalone account with the same bankName+alias regardless of CSV vs PDF format
    const existingStandalone = db.get<{ id: string; connection_id: string }>(
      `SELECT id, connection_id FROM accounts WHERE id IN (?, ?) LIMIT 1`,
      [`csv:${slug}:main`, `pdf:${slug}:main`]
    );
    if (existingStandalone && params.createOnly) {
      throw new Error("Statement account already exists. Select it as the destination or choose a different account name.");
    }
    return {
      safeBankName,
      safeAlias,
      providerTag,
      connId: existingStandalone?.connection_id ?? `${providerTag}:${slug}`,
      accountId: existingStandalone?.id ?? `${providerTag}:${slug}:main`,
    };
  };

  const standalone = existingAccount ? null : computeStandaloneIds();
  const resolvedAccountId = existingAccount ? existingAccount.id : standalone!.accountId;

  // Duplicate file fingerprint check (only against completed imports!)
  const dupImport = db.get<StatementImportRow>(
    `SELECT * FROM statement_imports
     WHERE account_id = ? AND file_hash = ? AND status = 'completed'
     LIMIT 1`,
    [resolvedAccountId, fileHash]
  );
  if (dupImport) {
    return {
      importId: dupImport.id,
      accountId: resolvedAccountId,
      fileFormat,
      fileHash,
      duplicateFile: true,
      dryRun: Boolean(params.dryRun),
      newRows: 0,
      alreadyStored: dupImport.rows_total,
      needsReview: 0,
      otherCurrencySkipped: 0,
      transfersDetected: 0,
      rulesMatched: 0,
      reconciliation: {
        status: dupImport.reconciliation_status,
        periodStart: dupImport.period_start,
        periodEnd: dupImport.period_end,
        openingBalance: dupImport.opening_balance,
        closingBalance: dupImport.closing_balance,
        expectedDelta:
          dupImport.opening_balance !== null && dupImport.closing_balance !== null
            ? Number((dupImport.closing_balance - dupImport.opening_balance).toFixed(2))
            : null,
        statementSum: dupImport.statement_sum,
        storedDelta: dupImport.stored_delta,
        difference: dupImport.reconciliation_diff,
        internalMismatch: false,
        flagged: dupImport.reconciliation_status === "mismatch",
      },
      summary: `Duplicate file already imported on ${dupImport.created_at.slice(0, 10)}: 0 new rows added (${dupImport.rows_total} already stored).`,
    };
  }

  // 4. Parse statement BEFORE mutating SQLite
  let parsed: ParsedStatement;
  if (fileFormat === "pdf") {
    parsed = await parseStatementPdfBuffer(rawBytes, {
      defaultCurrency: targetCurrency,
      password: params.password,
    });
  } else {
    parsed = parseStatementCsvText(rawBytes.toString("utf8"), {
      ...params.mapping,
      defaultCurrency: targetCurrency,
    });
  }

  const openingBalance =
    params.openingBalance !== undefined ? params.openingBalance : parsed.openingBalance;
  const closingBalance =
    params.closingBalance !== undefined ? params.closingBalance : parsed.closingBalance;

  // Single-currency guard when targeting an existing account
  let otherCurrencySkipped = 0;
  const eligibleRows: NormalizedTransaction[] = [];
  for (const t of parsed.transactions) {
    const ccy = t.currency.toUpperCase();
    if (existingAccount && ccy !== targetCurrency) {
      otherCurrencySkipped++;
      continue;
    }
    eligibleRows.push({
      ...t,
      currency: ccy,
      merchantName: redactSensitivePatterns(t.merchantName),
      description: redactSensitivePatterns(t.description),
    });
  }

  if (!params.dryRun) {
    await fx.refreshIfNeeded();
    if (eligibleRows.length > 0) {
      const minDate = eligibleRows.reduce(
        (min, t) => (t.bookingDate < min ? t.bookingDate : min),
        eligibleRows[0].bookingDate
      );
      const maxDate = eligibleRows.reduce(
        (max, t) => (t.bookingDate > max ? t.bookingDate : max),
        eligibleRows[0].bookingDate
      );
      await fx.ensureHistoricalRates(minDate, maxDate);
    }
  }

  // 5. Load candidate stored transactions for 1-to-1 deduplication
  let storedPool: TransactionRow[] = [];
  if (eligibleRows.length > 0) {
    const minDate = eligibleRows.reduce(
      (min, t) => (t.bookingDate < min ? t.bookingDate : min),
      eligibleRows[0].bookingDate
    );
    const maxDate = eligibleRows.reduce(
      (max, t) => (t.bookingDate > max ? t.bookingDate : max),
      eligibleRows[0].bookingDate
    );
    storedPool = db.all<TransactionRow>(
      `SELECT * FROM transactions
       WHERE account_id = ?
         AND status != 'pending'
         AND booking_date >= ? AND booking_date <= ?
       ORDER BY booking_date ASC, id ASC`,
      [resolvedAccountId, addDaysIso(minDate, -4), addDaysIso(maxDate, 4)]
    );
  }

  const usedStoredIds = new Set<string>();
  const matchedStoredIds: string[] = [];
  const rowResolution: Array<
    | { kind: "skip"; storedId: string }
    | { kind: "review"; candidateId: string; reason: string }
    | { kind: "new" }
    | null
  > = new Array(eligibleRows.length).fill(null);

  // Pass 1: Exact bank external_id / reference match (1-to-1, verified by currency + amount + date so wire+fee sharing a reference never collide)
  for (let i = 0; i < eligibleRows.length; i++) {
    const inc = eligibleRows[i];
    const extId = inc.externalId?.trim();
    if (!extId) continue;
    const match = storedPool.find(
      (s) =>
        !usedStoredIds.has(s.id) &&
        s.external_id &&
        s.external_id.trim() === extId &&
        s.currency.toUpperCase() === inc.currency &&
        Math.abs(s.amount - inc.amount) <= 0.01 &&
        minDateDiffDays(inc, s) <= 4
    );
    if (match) {
      usedStoredIds.add(match.id);
      matchedStoredIds.push(match.id);
      rowResolution[i] = { kind: "skip", storedId: match.id };
    }
  }

  // Pass 2A: Exact calendar date (dayDiff === 0) + amount + currency + cleaned merchant/description
  for (let i = 0; i < eligibleRows.length; i++) {
    if (rowResolution[i]) continue;
    const inc = eligibleRows[i];
    const match = storedPool.find(
      (s) =>
        !usedStoredIds.has(s.id) &&
        s.currency.toUpperCase() === inc.currency &&
        Math.abs(s.amount - inc.amount) <= 0.01 &&
        minDateDiffDays(inc, s) === 0 &&
        merchantsMatchForDedup(inc.merchantName, inc.description, s.merchant_name, s.description)
    );
    if (match) {
      usedStoredIds.add(match.id);
      matchedStoredIds.push(match.id);
      rowResolution[i] = { kind: "skip", storedId: match.id };
    }
  }

  // Pass 2B: Adjacent calendar date (dayDiff === 1) + amount + currency + cleaned merchant/description
  for (let i = 0; i < eligibleRows.length; i++) {
    if (rowResolution[i]) continue;
    const inc = eligibleRows[i];
    const match = storedPool.find(
      (s) =>
        !usedStoredIds.has(s.id) &&
        s.currency.toUpperCase() === inc.currency &&
        Math.abs(s.amount - inc.amount) <= 0.01 &&
        minDateDiffDays(inc, s) === 1 &&
        merchantsMatchForDedup(inc.merchantName, inc.description, s.merchant_name, s.description)
    );
    if (match) {
      usedStoredIds.add(match.id);
      matchedStoredIds.push(match.id);
      rowResolution[i] = { kind: "skip", storedId: match.id };
    }
  }

  // Pass 3A: Near matches with date <= 1d (description_differs) BEFORE 2-3d matches so 2-3d never steals a 0-1d slot
  for (let i = 0; i < eligibleRows.length; i++) {
    if (rowResolution[i]) continue;
    const inc = eligibleRows[i];
    const match = storedPool.find(
      (s) =>
        !usedStoredIds.has(s.id) &&
        s.currency.toUpperCase() === inc.currency &&
        Math.abs(s.amount - inc.amount) <= 0.01 &&
        minDateDiffDays(inc, s) <= 1
    );
    if (match) {
      usedStoredIds.add(match.id);
      rowResolution[i] = {
        kind: "review",
        candidateId: match.id,
        reason: "description_differs",
      };
    }
  }

  // Pass 3B: Near matches with date 2-3d apart -> review queue; remaining rows are new
  for (let i = 0; i < eligibleRows.length; i++) {
    if (rowResolution[i]) continue;
    const inc = eligibleRows[i];
    let bestNear: { stored: TransactionRow; diff: number; reason: string } | null = null;
    for (const s of storedPool) {
      if (usedStoredIds.has(s.id)) continue;
      if (s.currency.toUpperCase() !== inc.currency) continue;
      if (Math.abs(s.amount - inc.amount) > 0.01) continue;
      const diff = minDateDiffDays(inc, s);
      if (diff >= 2 && diff <= 3) {
        if (!bestNear || diff < bestNear.diff) {
          bestNear = { stored: s, diff, reason: `date_${diff}d_apart` };
        }
      }
    }
    if (bestNear) {
      usedStoredIds.add(bestNear.stored.id);
      rowResolution[i] = {
        kind: "review",
        candidateId: bestNear.stored.id,
        reason: bestNear.reason,
      };
    } else {
      rowResolution[i] = { kind: "new" };
    }
  }

  const newRowsList = eligibleRows.filter((_, i) => rowResolution[i]?.kind === "new");
  const reviewRowsList = eligibleRows
    .map((tx, i) => ({ tx, res: rowResolution[i] }))
    .filter(
      (x): x is { tx: NormalizedTransaction; res: { kind: "review"; candidateId: string; reason: string } } =>
        x.res?.kind === "review"
    );
  const alreadyStoredCount = rowResolution.filter((r) => r?.kind === "skip").length;

  const bookedEligible = eligibleRows.filter((t) => t.status !== "pending");
  const periodSourceRows = bookedEligible.length > 0 ? bookedEligible : eligibleRows;
  const statementSum = Number(
    bookedEligible
      .reduce((s, t) => s + t.amount, 0)
      .toFixed(2)
  );
  const periodStart =
    periodSourceRows.length > 0
      ? periodSourceRows.reduce((m, t) => (t.bookingDate < m ? t.bookingDate : m), periodSourceRows[0].bookingDate)
      : parsed.periodStart;
  const periodEnd =
    periodSourceRows.length > 0
      ? periodSourceRows.reduce((m, t) => (t.bookingDate > m ? t.bookingDate : m), periodSourceRows[0].bookingDate)
      : parsed.periodEnd;

  if (params.dryRun) {
    const expectedDelta =
      openingBalance !== null && closingBalance !== null
        ? Number((closingBalance - openingBalance).toFixed(2))
        : null;
    const internalMismatch =
      expectedDelta !== null && Math.abs(statementSum - expectedDelta) > 0.02;
    return {
      importId: null,
      accountId: resolvedAccountId,
      fileFormat,
      fileHash,
      duplicateFile: false,
      dryRun: true,
      newRows: newRowsList.length,
      alreadyStored: alreadyStoredCount,
      needsReview: reviewRowsList.length,
      otherCurrencySkipped,
      transfersDetected: 0,
      rulesMatched: 0,
      reconciliation: {
        status: expectedDelta === null ? "not_checked" : internalMismatch ? "mismatch" : "ok",
        periodStart,
        periodEnd,
        openingBalance,
        closingBalance,
        expectedDelta,
        statementSum,
        storedDelta: null,
        difference: expectedDelta !== null ? Number((statementSum - expectedDelta).toFixed(2)) : null,
        internalMismatch,
        flagged: internalMismatch,
      },
      summary: `Dry run (${fileFormat.toUpperCase()}): ${newRowsList.length} new, ${alreadyStoredCount} already stored, ${reviewRowsList.length} waiting for review.`,
    };
  }

  // 6. Commit atomically inside a transaction
  const importId = `imp_${crypto.randomBytes(6).toString("hex")}`;
  const now = db.nowIso();
  let entityId = DEFAULT_ENTITY_ID;
  if (existingAccount) {
    entityId = existingAccount.entity_id;
  } else if (params.entityId?.trim()) {
    const resolvedEnt = resolveEntity(db, params.entityId);
    if (!resolvedEnt) {
      throw new Error(`Entity not found: ${params.entityId}`);
    }
    entityId = resolvedEnt.id;
  }

  let transfersDetected = 0;
  let rulesMatched = 0;
  let reconciliation!: ImportStatementResult["reconciliation"];

  db.transaction(() => {
    // Another import can complete while the PDF or exchange rates are loading.
    if (params.createOnly) computeStandaloneIds();
    seedStarterRulesIfEmpty(db);
    // Create standalone connection/account ONLY when accountId was not provided
    if (!existingAccount && standalone) {
      const computedBalance =
        params.currentBalance !== undefined
          ? params.currentBalance
          : closingBalance !== null
            ? closingBalance
            : Number(
                eligibleRows
                  .reduce((sum, t) => {
                    if (t.currency === targetCurrency) return sum + t.amount;
                    const conv = fx.tryConvert(t.amount, t.currency, targetCurrency, t.bookingDate);
                    return sum + (conv.amount ?? 0);
                  }, 0)
                  .toFixed(2)
              );

      db.run(
        `INSERT INTO connections (
          id, provider, bank_name, country, status, last_synced_at, default_entity_id, created_at, updated_at
        ) VALUES (?, ?, ?, 'LOCAL', 'active', ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          bank_name = excluded.bank_name,
          last_synced_at = excluded.last_synced_at,
          default_entity_id = COALESCE(?, connections.default_entity_id),
          updated_at = excluded.updated_at`,
        [
          standalone.connId,
          standalone.providerTag,
          standalone.safeBankName,
          now,
          entityId,
          now,
          now,
          params.entityId ? entityId : null,
        ]
      );

      const latestExistingDate =
        db.get<{ max_d: string | null }>(
          `SELECT MAX(booking_date) AS max_d FROM transactions WHERE account_id = ?`,
          [standalone.accountId]
        )?.max_d ?? null;
      const shouldUpdateBalance =
        params.currentBalance !== undefined ||
        (closingBalance !== null && (!latestExistingDate || !periodEnd || periodEnd >= latestExistingDate));
      const balanceOverride = shouldUpdateBalance
        ? (params.currentBalance ?? closingBalance ?? null)
        : null;

      db.run(
        `INSERT INTO accounts (
          id, connection_id, entity_id, external_id, bank_name, alias, account_type,
          currency, balance, available_balance, balance_updated_at, created_at, updated_at
        ) VALUES (?, ?, ?, 'main', ?, ?, 'checking', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          entity_id = COALESCE(?, accounts.entity_id),
          balance = CASE WHEN ? IS NOT NULL THEN ? ELSE accounts.balance END,
          available_balance = CASE WHEN ? IS NOT NULL THEN ? ELSE accounts.available_balance END,
          balance_updated_at = excluded.balance_updated_at,
          updated_at = excluded.updated_at`,
        [
          standalone.accountId,
          standalone.connId,
          entityId,
          standalone.safeBankName,
          standalone.safeAlias,
          targetCurrency,
          computedBalance,
          computedBalance,
          now,
          now,
          now,
          params.entityId ? entityId : null,
          balanceOverride,
          balanceOverride ?? computedBalance,
          balanceOverride,
          balanceOverride ?? computedBalance,
        ]
      );
    }

    // Record statement_imports audit row
    db.run(
      `INSERT INTO statement_imports (
        id, account_id, file_name, file_format, file_hash,
        period_start, period_end, opening_balance, closing_balance, statement_sum,
        reconciliation_status, matched_tx_ids_json,
        rows_total, rows_new, rows_skipped, rows_needs_review, rows_other_currency_skipped,
        status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_checked', ?, ?, ?, ?, ?, ?, 'completed', ?)`,
      [
        importId,
        resolvedAccountId,
        sanitizeBankText(fileName, 160) ?? "statement",
        fileFormat,
        fileHash,
        periodStart,
        periodEnd,
        openingBalance,
        closingBalance,
        statementSum,
        JSON.stringify(matchedStoredIds),
        eligibleRows.length,
        newRowsList.length,
        alreadyStoredCount,
        reviewRowsList.length,
        otherCurrencySkipped,
        now,
      ]
    );

    // Insert genuinely new rows with unique occurrence indexing avoiding existing IDs
    const occurrenceCounts = new Map<string, number>();
    for (const tx of newRowsList) {
      const baseKey = [
        tx.bookingDate,
        tx.amount.toFixed(2),
        tx.currency,
        (tx.merchantName ?? "").trim().toLowerCase(),
        (tx.description ?? "").trim().toLowerCase(),
      ].join("|");
      let occ = occurrenceCounts.get(baseKey) ?? 0;
      let txId = buildDeterministicTxId(resolvedAccountId, tx, occ);
      while (db.get<{ id: string }>(`SELECT id FROM transactions WHERE id = ?`, [txId])) {
        occ++;
        txId = `${buildDeterministicTxId(resolvedAccountId, tx, occ)}_${fileFormat}_${occ}`;
      }
      occurrenceCounts.set(baseKey, occ + 1);

      const fxConv = fx.tryConvert(tx.amount, tx.currency, config.baseCurrency, tx.bookingDate);
      const norm = normalizeMerchant(tx.merchantName, tx.description);
      const isPerson = isLikelyPersonTransfer({
        merchantName: tx.merchantName,
        description: tx.description,
        isInternalTransfer: 0,
        amount: tx.amount,
      })
        ? 1
        : 0;

      db.run(
        `INSERT INTO transactions (
          id, account_id, external_id, booking_date, value_date,
          amount, currency, amount_base, base_currency, fx_rate,
          merchant_name, cleaned_merchant, merchant_key, description, status,
          source, import_id, is_person_transfer, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          txId,
          resolvedAccountId,
          tx.externalId,
          tx.bookingDate,
          tx.valueDate,
          tx.amount,
          tx.currency,
          fxConv.amount,
          config.baseCurrency,
          fxConv.rate,
          tx.merchantName,
          norm.cleanedMerchant,
          norm.merchantKey,
          tx.description,
          tx.status,
          fileFormat,
          importId,
          isPerson,
          now,
          now,
        ]
      );
    }

    // Queue near matches into import_review_queue
    for (const { tx, res } of reviewRowsList) {
      db.run(
        `INSERT INTO import_review_queue (
          import_id, account_id, booking_date, value_date, amount, currency,
          merchant_name, description, external_id, candidate_tx_id, match_reason,
          status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        [
          importId,
          resolvedAccountId,
          tx.bookingDate,
          tx.valueDate,
          tx.amount,
          tx.currency,
          tx.merchantName,
          tx.description,
          tx.externalId,
          res.candidateId,
          res.reason,
          now,
        ]
      );
    }

    if (reviewRowsList.length > 0) {
      upsertFinancialAlert(db, {
        entityId,
        kind: "import_needs_review",
        severity: "action_required",
        title: `${reviewRowsList.length} statement row(s) waiting for review`,
        message: `Import ${fileName} found ${reviewRowsList.length} near-match transaction(s). Call list_import_reviews and resolve_import_review to import or skip them.`,
        relatedType: "import",
        relatedId: importId,
        dedupKey: `import:review:${importId}`,
        metadata: { importId, accountId: resolvedAccountId, count: reviewRowsList.length },
      });
    }

    transfersDetected = detectInternalTransfers(db).pairsMatched;
    syncBankCashMovements(db, fx, config.baseCurrency);
    rulesMatched = applyRules(db).matched;
    matchDebtPayments(db, fx);
    refreshSubscriptions(db, fx, config.baseCurrency);
    refreshWishStatuses(db, fx, config.baseCurrency);
    getSpendingPatterns(db, fx, config.baseCurrency, { persistAlerts: true });
    reconciliation = reconcileStatementImport(db, importId);
  });

  const extraCcyNote =
    otherCurrencySkipped > 0
      ? ` (${otherCurrencySkipped} row(s) in other currencies skipped for ${targetCurrency} account)`
      : "";

  return {
    importId,
    accountId: resolvedAccountId,
    fileFormat,
    fileHash,
    duplicateFile: false,
    dryRun: false,
    newRows: newRowsList.length,
    alreadyStored: alreadyStoredCount,
    needsReview: reviewRowsList.length,
    otherCurrencySkipped,
    transfersDetected,
    rulesMatched,
    reconciliation,
    summary: `Imported ${fileName} (${fileFormat.toUpperCase()}): ${newRowsList.length} new, ${alreadyStoredCount} already stored, ${reviewRowsList.length} waiting for review.${extraCcyNote}`,
  };
}

export function listImportReviews(
  db: BankDatabase,
  options: { entity?: string; accountId?: string; status?: "pending" | "all"; limit?: number } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const conds: string[] = [];
  const params: SQLInputValue[] = [];

  if (scope.sql) {
    conds.push(scope.sql);
    params.push(...scope.params);
  }
  if (options.accountId) {
    conds.push(`q.account_id = ?`);
    params.push(options.accountId);
  }
  if (!options.status || options.status === "pending") {
    conds.push(`q.status = 'pending'`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  const rows = db.all<
    ImportReviewRow & {
      total: number;
      account_alias: string;
      entity_id: string;
      entity_name: string;
      cand_date: string | null;
      cand_amount: number | null;
      cand_merchant: string | null;
      cand_desc: string | null;
      cand_source: string | null;
    }
  >(
    `SELECT q.*, COUNT(*) OVER () AS total, a.alias AS account_alias, a.entity_id, e.name AS entity_name,
            t.booking_date AS cand_date, t.amount AS cand_amount,
            t.merchant_name AS cand_merchant, t.description AS cand_desc, t.source AS cand_source
     FROM import_review_queue q
     JOIN accounts a ON a.id = q.account_id
     JOIN entities e ON e.id = a.entity_id
     LEFT JOIN transactions t ON t.id = q.candidate_tx_id
     ${where}
     ORDER BY q.booking_date DESC, q.id ASC
     LIMIT ?`,
    [...params, limit]
  );

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    count: rows.length,
    total: rows[0]?.total ?? 0,
    items: rows.map((r) => ({
      id: r.id,
      importId: r.import_id,
      accountId: r.account_id,
      accountAlias: r.account_alias,
      entityId: r.entity_id,
      entityName: r.entity_name,
      status: r.status,
      matchReason: r.match_reason,
      incoming: {
        date: r.booking_date,
        valueDate: r.value_date,
        amount: r.amount,
        currency: r.currency,
        merchant: redactSensitivePatterns(r.merchant_name),
        description: redactSensitivePatterns(r.description),
        externalId: r.external_id,
      },
      candidateStored: r.candidate_tx_id
        ? {
            id: r.candidate_tx_id,
            date: r.cand_date,
            amount: r.cand_amount,
            merchant: redactSensitivePatterns(r.cand_merchant),
            description: redactSensitivePatterns(r.cand_desc),
            source: r.cand_source,
          }
        : null,
    })),
  };
}

export function resolveImportReview(
  db: BankDatabase,
  fx: FxRateService,
  config: AppConfig,
  reviewId: number,
  action: "import" | "skip"
): {
  reviewId: number;
  action: "import" | "skip";
  importedTransactionId: string | null;
  remainingInImport: number;
  reconciliation: ImportStatementResult["reconciliation"];
} {
  const row = db.get<ImportReviewRow>(
    `SELECT * FROM import_review_queue WHERE id = ?`,
    [reviewId]
  );
  if (!row) {
    throw new Error(`Import review item not found: ${reviewId}`);
  }
  if (row.status !== "pending") {
    throw new Error(`Import review item ${reviewId} is already resolved (${row.status}).`);
  }

  const imp = db.get<StatementImportRow>(
    `SELECT * FROM statement_imports WHERE id = ?`,
    [row.import_id]
  );
  const fileFormat = imp?.file_format ?? "csv";
  const now = db.nowIso();
  let importedTxId: string | null = null;

  db.transaction(() => {
    if (action === "import") {
      importedTxId = `${row.account_id}::rev_${row.id}_${crypto.randomBytes(4).toString("hex")}`;
      const fxConv = fx.tryConvert(row.amount, row.currency, config.baseCurrency, row.booking_date);
      const norm = normalizeMerchant(row.merchant_name, row.description);
      const isPerson = isLikelyPersonTransfer({
        merchantName: row.merchant_name,
        description: row.description,
        isInternalTransfer: 0,
        amount: row.amount,
      })
        ? 1
        : 0;

      db.run(
        `INSERT INTO transactions (
          id, account_id, external_id, booking_date, value_date,
          amount, currency, amount_base, base_currency, fx_rate,
          merchant_name, cleaned_merchant, merchant_key, description, status,
          source, import_id, is_person_transfer, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'booked', ?, ?, ?, ?, ?)`,
        [
          importedTxId,
          row.account_id,
          row.external_id,
          row.booking_date,
          row.value_date,
          row.amount,
          row.currency,
          fxConv.amount,
          config.baseCurrency,
          fxConv.rate,
          row.merchant_name,
          norm.cleanedMerchant,
          norm.merchantKey,
          row.description,
          fileFormat,
          row.import_id,
          isPerson,
          now,
          now,
        ]
      );
      db.run(
        `UPDATE import_review_queue
         SET status = 'imported', resolved_tx_id = ?, resolved_at = ?
         WHERE id = ?`,
        [importedTxId, now, reviewId]
      );
      detectInternalTransfers(db);
      syncBankCashMovements(db, fx, config.baseCurrency);
      applyRules(db);
      matchDebtPayments(db, fx);
      refreshSubscriptions(db, fx, config.baseCurrency);
      refreshWishStatuses(db, fx, config.baseCurrency);
    } else {
      // Skipped as confirmed duplicate: add candidate_tx_id to matched_tx_ids_json for accurate reconciliation
      if (imp && row.candidate_tx_id) {
        const matched: string[] = JSON.parse(imp.matched_tx_ids_json || "[]");
        if (!matched.includes(row.candidate_tx_id)) {
          matched.push(row.candidate_tx_id);
          db.run(
            `UPDATE statement_imports SET matched_tx_ids_json = ? WHERE id = ?`,
            [JSON.stringify(matched), row.import_id]
          );
        }
      }
      db.run(
        `UPDATE import_review_queue SET status = 'skipped', resolved_at = ? WHERE id = ?`,
        [now, reviewId]
      );
    }
  });

  const remainingInImport =
    db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM import_review_queue WHERE import_id = ? AND status = 'pending'`,
      [row.import_id]
    )?.cnt ?? 0;

  if (remainingInImport === 0) {
    resolveAlertByDedupKey(db, `import:review:${row.import_id}`);
  }

  const reconciliation = reconcileStatementImport(db, row.import_id);

  return {
    reviewId,
    action,
    importedTransactionId: importedTxId,
    remainingInImport,
    reconciliation,
  };
}
