import crypto from "node:crypto";
import type { AppConfig } from "../config.js";
import type { AccountRow, BankDatabase, ConnectionRow, TransactionRow } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import {
  parseTransactionsCsv,
  parseTransactionsCsvText,
  type CsvColumnMapping,
} from "../providers/csv-import.js";
import {
  IncompleteBalances,
  IncompleteTransactions,
  stripSensitiveAccountMeta,
  type EbAccountObj,
} from "../providers/enable-banking.js";
import { MockBankProvider } from "../providers/mock.js";
import {
  buildDeterministicTxId,
  type BankProvider,
  type NormalizedAccount,
  type NormalizedTransaction,
} from "../providers/types.js";
import { redactSensitivePatterns, sanitizeBankText } from "../security/sanitize.js";
import { assertValidCurrencyCode } from "../setup/env-writer.js";
import { addDaysIso, addDaysLocal, calendarDaysBetween, formatLocalDate } from "../utils/dates.js";
import { resolveAlertsByRelated } from "./alerts.js";
import { maybeGenerateWeeklyBriefing } from "./briefing.js";
import { seedDemoBudgetsIfEmpty } from "./budgets.js";
import { syncBankCashMovements } from "./cash.js";
import { matchDebtPayments } from "./debts.js";
import { DEFAULT_ENTITY_ID, resolveEntity } from "./entities.js";
import { recomputeSplitBaseAmounts } from "./marking.js";
import {
  isLikelyPersonTransfer,
  merchantsMatchForDedup,
  normalizeMerchant,
} from "./merchants.js";
import { getSpendingPatterns } from "./patterns.js";
import { applyRules, seedStarterRulesIfEmpty } from "./rules.js";
import {
  importStatement as runImportStatement,
  type ImportStatementParams,
  type ImportStatementResult,
} from "./statement-import.js";
import {
  purgeOrphanDetectedSubscriptions,
  reconcileSubscriptionsAfterDelete,
  refreshSubscriptions,
} from "./subscriptions.js";
import { reconcileDestinations, saveParty } from "./destinations.js";
import { detectInternalTransfers } from "./transfers.js";
import { recordForecastSnapshots } from "./forecast.js";
import { refreshWishStatuses } from "./wishlist.js";

export interface SyncConnectionResult {
  connectionId: string;
  bankName: string;
  status: "success" | "skipped_rate_limit" | "already_running" | "expired" | "error";
  accountsSynced: number;
  transactionsAdded: number;
  transactionsUpdated: number;
  transfersDetected: number;
  rulesMatched: number;
  partial?: boolean;
  message?: string;
}

const SYNC_LOCK_TTL_MS = 10 * 60 * 1000;

export class SyncService {
  private readonly providers = new Map<string, BankProvider>();
  private readonly inFlightConnections = new Set<string>();
  private readonly lockOwner = `pid:${process.pid}:${crypto.randomBytes(4).toString("hex")}`;

  constructor(
    private readonly db: BankDatabase,
    private readonly fx: FxRateService,
    private readonly config: AppConfig,
    providers: BankProvider[]
  ) {
    for (const p of providers) {
      this.providers.set(p.name, p);
    }
  }

  getProvider<T extends BankProvider>(name: string): T | undefined {
    return this.providers.get(name) as T | undefined;
  }

  /**
   * Acquires an atomic per-connection lock both in-process and in SQLite (`sync_locks`)
   * so overlapping MCP, Web UI, and `launchd` autosync invocations never hit the bank concurrently.
   */
  private startSyncRun(connectionId: string): { lastInsertRowid: number } | null {
    if (this.inFlightConnections.has(connectionId)) return null;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + SYNC_LOCK_TTL_MS).toISOString();

    const acquired = this.db.transaction(() => {
      // Clear expired lease if a previous process crashed
      this.db.run(
        `DELETE FROM sync_locks WHERE connection_id = ? AND expires_at <= ?`,
        [connectionId, nowIso]
      );
      const existing = this.db.get<{ owner: string }>(
        `SELECT owner FROM sync_locks WHERE connection_id = ?`,
        [connectionId]
      );
      if (existing) return null;
      this.db.run(
        `INSERT INTO sync_locks (connection_id, owner, acquired_at, expires_at)
         VALUES (?, ?, ?, ?)`,
        [connectionId, this.lockOwner, nowIso, expiresIso]
      );
      return this.db.run(
        `INSERT INTO sync_runs (connection_id, started_at, status) VALUES (?, ?, 'running')`,
        [connectionId, nowIso]
      );
    });

    if (acquired) {
      this.inFlightConnections.add(connectionId);
    }
    return acquired;
  }

  private releaseSyncLock(connectionId: string): void {
    this.inFlightConnections.delete(connectionId);
    try {
      this.db.run(
        `DELETE FROM sync_locks WHERE connection_id = ? AND owner = ?`,
        [connectionId, this.lockOwner]
      );
    } catch {
      // Best-effort cleanup
    }
  }

  /**
   * Registers or updates a live Enable Banking connection after OAuth callback.
   * Uses an opaque local UUID for new connection IDs (never exposes live `session_id`
   * in public APIs/logs) and strips full IBANs before saving `metadata_json`.
   */
  saveEnableBankingConnection(params: {
    sessionId: string;
    bankName: string;
    country: string;
    validUntil: string | null;
    rawAccounts: unknown[];
    defaultEntityId?: string;
  }): ConnectionRow {
    const now = this.db.nowIso();
    const safeBankName = sanitizeBankText(params.bankName, 120) ?? "Unknown Bank";
    const country = params.country.trim().toUpperCase();
    const entityId = params.defaultEntityId
      ? (resolveEntity(this.db, params.defaultEntityId)?.id ?? DEFAULT_ENTITY_ID)
      : DEFAULT_ENTITY_ID;

    // Strip any full IBANs from incoming raw account payloads
    const sanitizedAccounts = stripSensitiveAccountMeta(
      (params.rawAccounts ?? []) as Array<EbAccountObj | string>, undefined, true
    );

    // Preserve existing connection row if same session_id is re-saved
    const existingBySession = this.db.get<ConnectionRow>(
      `SELECT * FROM connections WHERE session_id = ? AND provider = 'enable_banking' LIMIT 1`,
      [params.sessionId]
    );
    const id = existingBySession?.id ?? `eb:${crypto.randomUUID()}`;

    this.db.run(
      `INSERT INTO connections (
        id, provider, bank_name, country, session_id, status,
        consent_valid_until, metadata_json, default_entity_id, created_at, updated_at
      ) VALUES (?, 'enable_banking', ?, ?, ?, 'active', ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        bank_name = excluded.bank_name,
        country = excluded.country,
        session_id = excluded.session_id,
        status = 'active',
        consent_valid_until = excluded.consent_valid_until,
        metadata_json = excluded.metadata_json,
        default_entity_id = excluded.default_entity_id,
        last_error = NULL,
        updated_at = excluded.updated_at`,
      [
        id,
        safeBankName,
        country,
        params.sessionId,
        params.validUntil,
        JSON.stringify({ accounts: sanitizedAccounts }),
        entityId,
        now,
        now,
      ]
    );
    seedStarterRulesIfEmpty(this.db);
    return this.db.get<ConnectionRow>(`SELECT * FROM connections WHERE id = ?`, [id])!;
  }

  /**
   * Recomputes `amount_base`, `base_currency`, and `fx_rate` for all transactions
   * whose `base_currency` differs from `targetBaseCurrency` (or where `amount_base` is NULL).
   */
  async recalculateBaseAmounts(
    targetBaseCurrency = this.config.baseCurrency
  ): Promise<{ updated: number; missingFx: number }> {
    const base = assertValidCurrencyCode(targetBaseCurrency);
    const mismatched = this.db.all<{
      id: string;
      amount: number;
      currency: string;
      booking_date: string;
      amount_base: number | null;
      base_currency: string | null;
      fx_rate: number | null;
    }>(
      `SELECT id, amount, currency, booking_date, amount_base, base_currency, fx_rate
       FROM transactions
       WHERE UPPER(COALESCE(base_currency, '')) != ? OR amount_base IS NULL`,
      [base]
    );
    if (mismatched.length === 0) {
      // Overview shares this path with sync. Avoid taking SQLite's writer
      // lock for a ledger with no splits and no amounts to recalculate.
      if (this.db.get("SELECT 1 FROM transaction_splits LIMIT 1")) {
        recomputeSplitBaseAmounts(this.db);
      }
      return { updated: 0, missingFx: 0 };
    }

    await this.fx.refreshIfNeeded();
    const minDate = mismatched.reduce(
      (min, r) => (r.booking_date < min ? r.booking_date : min),
      mismatched[0].booking_date
    );
    const maxDate = mismatched.reduce(
      (max, r) => (r.booking_date > max ? r.booking_date : max),
      mismatched[0].booking_date
    );
    await this.fx.ensureHistoricalRates(minDate, maxDate);

    const now = this.db.nowIso();
    let updated = 0;
    let missingFx = 0;

    this.db.transaction(() => {
      const stmt = this.db.db.prepare(
        `UPDATE transactions
         SET amount_base = ?, base_currency = ?, fx_rate = ?, updated_at = ?
         WHERE id = ?`
      );
      for (const tx of mismatched) {
        const conv = this.fx.tryConvert(tx.amount, tx.currency, base, tx.booking_date);
        if (conv.amount === null) missingFx++;
        // Avoid pointless write churn when an unsupported currency still has null amount_base under the same base currency
        if (
          tx.amount_base === conv.amount &&
          (tx.base_currency ?? "").toUpperCase() === base &&
          tx.fx_rate === conv.rate
        ) {
          continue;
        }
        stmt.run(conv.amount, base, conv.rate, now, tx.id);
        updated++;
      }
      // Self-heal ALL split rows safely (JOINs transaction_splits directly without huge IN (...) variable lists)
      recomputeSplitBaseAmounts(this.db);
    });

    return { updated, missingFx };
  }

  /**
   * Seeds realistic demo connections (BT, ING, Revolut, Wise, Monzo), starter rules,
   * and starter budgets, then syncs STRICTLY mock connections (never real banks!).
   */
  async seedDemoData(): Promise<{
    connectionsSeeded: number;
    rulesSeeded: number;
    budgetsSeeded: number;
    syncResults: SyncConnectionResult[];
  }> {
    const mock = this.getProvider<MockBankProvider>("mock");
    if (!mock) {
      throw new Error("MockBankProvider is not registered.");
    }

    const now = this.db.nowIso();
    let connectionsSeeded = 0;
    const demoIds: string[] = [];

    this.db.transaction(() => {
      for (const demo of mock.getDemoConnections()) {
        const validUntil = new Date(
          Date.now() + demo.consentDaysRemaining * 86400 * 1000
        ).toISOString();
        const status = demo.consentDaysRemaining <= 14 ? "expiring_soon" : "active";
        this.db.run(
          `INSERT INTO connections (
            id, provider, bank_name, country, session_id, status,
            consent_valid_until, created_at, updated_at
          ) VALUES (?, 'mock', ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            consent_valid_until = excluded.consent_valid_until,
            updated_at = excluded.updated_at`,
          [
            demo.id,
            demo.bankName,
            demo.country,
            demo.id,
            status,
            validUntil,
            now,
            now,
          ]
        );
        demoIds.push(demo.id);
        connectionsSeeded++;
      }
    });

    await this.fx.refreshIfNeeded();
    const rulesSeeded = seedStarterRulesIfEmpty(this.db);
    const budgetsSeeded = seedDemoBudgetsIfEmpty(this.db, this.config.baseCurrency, this.fx);

    const syncResults: SyncConnectionResult[] = [];
    for (const id of demoIds) {
      syncResults.push(
        await this.syncConnection(id, { force: true, daysBack: 95, skipPostProcess: true })
      );
    }
    const transfers = detectInternalTransfers(this.db).pairsMatched;
    syncBankCashMovements(this.db, this.fx, this.config.baseCurrency);
    const rules = applyRules(this.db).matched;
    matchDebtPayments(this.db, this.fx);
    refreshSubscriptions(this.db, this.fx, this.config.baseCurrency);
    refreshWishStatuses(this.db, this.fx, this.config.baseCurrency);
    getSpendingPatterns(this.db, this.fx, this.config.baseCurrency, { persistAlerts: true });
    maybeGenerateWeeklyBriefing(this.db, this.fx, this.config.baseCurrency);
    if (syncResults.length > 0) {
      syncResults[syncResults.length - 1].transfersDetected += transfers;
      syncResults[syncResults.length - 1].rulesMatched += rules;
    }

    return { connectionsSeeded, rulesSeeded, budgetsSeeded, syncResults };
  }

  /**
   * Removes all mock demo connections (cascading to mock accounts & transactions),
   * demo `sync_runs`, demo starter budgets (`is_demo = 1`), and symmetrically clears
   * any transfer pairings on surviving real transactions.
   */
  clearDemoData(): { connectionsRemoved: number; budgetsRemoved: number } {
    const now = this.db.nowIso();
    return this.db.transaction(() => {
      // Unmark any surviving real transactions that were paired with a mock transaction
      // Preserve is_internal_transfer = 1 on surviving Cash Wallet ATM/deposit legs (never fabricate phantom cash income!)
      this.db.run(
        `UPDATE transactions
         SET is_internal_transfer = CASE WHEN source = 'cash' THEN 1 ELSE 0 END,
             transfer_pair_id = NULL,
             category = CASE WHEN source = 'cash' THEN category WHEN category = 'Internal Transfer' THEN NULL ELSE category END,
             categorized_by = CASE WHEN source = 'cash' THEN categorized_by WHEN categorized_by = 'auto_transfer' THEN NULL ELSE categorized_by END,
             updated_at = ?
         WHERE transfer_pair_id IN (
           SELECT t2.id
           FROM transactions t2
           JOIN accounts a2 ON a2.id = t2.account_id
           JOIN connections c2 ON c2.id = a2.connection_id
           WHERE c2.provider = 'mock'
         )
         AND account_id NOT IN (
           SELECT a3.id
           FROM accounts a3
           JOIN connections c3 ON c3.id = a3.connection_id
           WHERE c3.provider = 'mock'
         )`,
        [now]
      );

      this.db.run(
        `DELETE FROM sync_runs
         WHERE connection_id IN (SELECT id FROM connections WHERE provider = 'mock')`
      );
      this.db.run(
        `DELETE FROM sync_locks
         WHERE connection_id IN (SELECT id FROM connections WHERE provider = 'mock')`
      );
      const budgetsRemoved = this.db.run(`DELETE FROM budgets WHERE is_demo = 1`).changes;
      const connectionsRemoved = this.db.run(`DELETE FROM connections WHERE provider = 'mock'`).changes;
      purgeOrphanDetectedSubscriptions(this.db);

      return { connectionsRemoved, budgetsRemoved };
    });
  }

  /**
   * Permanently removes a bank/CSV connection (cascading its accounts & transactions),
   * deletes its `sync_runs` & `sync_locks`, and symmetrically unmarks transfer partners
   * on surviving accounts.
   */
  deleteConnection(connectionId: string): {
    deleted: boolean;
    bankName?: string;
    accountsRemoved: number;
  } {
    const conn = this.db.get<ConnectionRow>(
      `SELECT * FROM connections WHERE id = ?`,
      [connectionId]
    );
    if (!conn) {
      return { deleted: false, accountsRemoved: 0 };
    }

    const now = this.db.nowIso();
    const accountsRemoved = this.db.transaction(() => {
      const accCount =
        this.db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM accounts WHERE connection_id = ?`,
          [connectionId]
        )?.cnt ?? 0;

      // Symmetrically clear any surviving transfer partner pointing to this connection's transactions.
      // Wallet entries and independently marked internal transfers remain
      // internal even when their other account is disconnected.
      this.db.run(
        `UPDATE transactions
         SET is_internal_transfer = CASE WHEN source = 'cash' THEN 1
               WHEN categorized_by = 'ai' THEN is_internal_transfer ELSE 0 END,
             transfer_pair_id = NULL,
             category = CASE WHEN source = 'cash' OR categorized_by = 'ai' THEN category
               WHEN category = 'Internal Transfer' THEN NULL ELSE category END,
             categorized_by = CASE WHEN source = 'cash' THEN categorized_by WHEN categorized_by = 'auto_transfer' THEN NULL ELSE categorized_by END,
             updated_at = ?
         WHERE transfer_pair_id IN (
           SELECT t2.id
           FROM transactions t2
           JOIN accounts a2 ON a2.id = t2.account_id
           WHERE a2.connection_id = ?
         )
         AND account_id NOT IN (
           SELECT id FROM accounts WHERE connection_id = ?
         )`,
        [now, connectionId, connectionId]
      );

      // Dismiss stale import alerts belonging to this connection's accounts
      const importIds = this.db.all<{ id: string }>(
        `SELECT si.id FROM statement_imports si
         JOIN accounts a ON a.id = si.account_id
         WHERE a.connection_id = ?`,
        [connectionId]
      );
      for (const imp of importIds) {
        resolveAlertsByRelated(this.db, "import", imp.id);
      }

      // Advance balance_as_of_date on any debt whose debt_payments will cascade-delete with this connection
      // so reconnecting the bank later cannot double-deduct already-applied repayments
      const affectedDebts = this.db.all<{ debt_id: string; latest_pay: string }>(
        `SELECT dp.debt_id, MAX(dp.payment_date) AS latest_pay
         FROM debt_payments dp
         JOIN transactions t ON t.id = dp.transaction_id
         JOIN accounts a ON a.id = t.account_id
         WHERE a.connection_id = ?
         GROUP BY dp.debt_id`,
        [connectionId]
      );
      for (const d of affectedDebts) {
        this.db.run(
          `UPDATE debts
           SET balance_as_of_date = CASE WHEN ? > balance_as_of_date THEN ? ELSE balance_as_of_date END,
               updated_at = ?
           WHERE id = ?`,
          [d.latest_pay, d.latest_pay, now, d.debt_id]
        );
      }

      this.db.run(`DELETE FROM sync_runs WHERE connection_id = ?`, [connectionId]);
      this.db.run(`DELETE FROM sync_locks WHERE connection_id = ?`, [connectionId]);
      this.db.run(`DELETE FROM connections WHERE id = ?`, [connectionId]);
      reconcileDestinations(this.db);
      reconcileSubscriptionsAfterDelete(this.db);
      return accCount;
    });

    return {
      deleted: true,
      bankName: conn.bank_name,
      accountsRemoved,
    };
  }

  private captureForecasts(connectionIds:string[]) {
    try {
      recordForecastSnapshots(this.db,this.fx,this.config.baseCurrency,connectionIds);
    } catch {
      // The bank data and successful run have already committed. A failed
      // optional measurement must never trigger another bank request.
      console.warn("Bilan could not save the forecast comparison for this sync.");
    }
  }

  private processSync(complete: boolean) {
    const transfersDetected = detectInternalTransfers(this.db).pairsMatched;
    syncBankCashMovements(this.db, this.fx, this.config.baseCurrency);
    const rulesMatched = applyRules(this.db).matched;
    // Missing pages are not evidence of cancellations or disappearing income.
    if (complete) {
      matchDebtPayments(this.db, this.fx);
      refreshSubscriptions(this.db, this.fx, this.config.baseCurrency);
      refreshWishStatuses(this.db, this.fx, this.config.baseCurrency);
      getSpendingPatterns(this.db, this.fx, this.config.baseCurrency, { persistAlerts: true });
      maybeGenerateWeeklyBriefing(this.db, this.fx, this.config.baseCurrency);
    }
    return { transfersDetected, rulesMatched };
  }

  async syncAll(
    options: {
      force?: boolean;
      daysBack?: number;
      connectionIds?: string[];
      /** Progress hooks for interactive callers (the CLI draws one line per bank). */
      onConnectionStart?: (bankName: string) => void;
      onConnectionDone?: (result: SyncConnectionResult) => void;
    } = {}
  ): Promise<SyncConnectionResult[]> {
    await this.fx.refreshIfNeeded();
    seedStarterRulesIfEmpty(this.db);
    // Self-heal any transactions left in an older BASE_CURRENCY
    await this.recalculateBaseAmounts(this.config.baseCurrency);

    const allConnections = this.db.all<ConnectionRow>(
      `SELECT * FROM connections WHERE provider IN ('enable_banking', 'mock') ORDER BY bank_name ASC`
    );
    const allowedConnSet = options.connectionIds ? new Set(options.connectionIds) : null;
    const connections = allowedConnSet
      ? allConnections.filter((c) => allowedConnSet.has(c.id))
      : allConnections;

    const results: SyncConnectionResult[] = [];
    const { onConnectionStart, onConnectionDone, connectionIds: _ignored, ...syncOptions } = options;
    for (const conn of connections) {
      onConnectionStart?.(conn.bank_name);
      // Defer cross-bank transfer detection & rules until ALL connections finish syncing
      // so a rule on bank A never locks out cross-bank transfer pairing with bank B!
      const result = await this.syncConnection(conn.id, {
        ...syncOptions,
        skipPostProcess: true,
      });
      onConnectionDone?.(result);
      results.push(result);
    }

    const success = results.findLast(r => r.status === "success");
    const partial = results.findLast(r => r.partial);
    const processed = success ?? partial;
    if (processed) Object.assign(processed, this.processSync(!partial));
    if (success && results.every(r=>r.status==="success" && !r.partial)) {
      this.captureForecasts(results.map(r=>r.connectionId));
    }

    return results;
  }

  async syncConnection(
    connectionId: string,
    options: { force?: boolean; daysBack?: number; skipPostProcess?: boolean } = {}
  ): Promise<SyncConnectionResult> {
    const conn = this.db.get<ConnectionRow>(
      `SELECT * FROM connections WHERE id = ?`,
      [connectionId]
    );
    if (!conn) {
      throw new Error(`Connection not found: ${connectionId}`);
    }

    const provider = this.providers.get(conn.provider);
    if (!provider) {
      throw new Error(`Provider '${conn.provider}' is not registered.`);
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Check consent validity before calling bank
    let nextHealthyStatus: "active" | "expiring_soon" = "active";
    if (conn.consent_valid_until) {
      const expiresMs = Date.parse(conn.consent_valid_until);
      if (Number.isFinite(expiresMs)) {
        const daysLeft = (expiresMs - nowMs) / 86400000;
        if (daysLeft <= 0) {
          this.db.run(
            `UPDATE connections SET status = 'expired', updated_at = ? WHERE id = ?`,
            [nowIso, conn.id]
          );
          return {
            connectionId: conn.id,
            bankName: conn.bank_name,
            status: "expired",
            accountsSynced: 0,
            transactionsAdded: 0,
            transactionsUpdated: 0,
            transfersDetected: 0,
            rulesMatched: 0,
            message: `PSD2 consent expired on ${conn.consent_valid_until.slice(0, 10)}. Reconnect this bank to resume syncing.`,
          };
        }
        nextHealthyStatus = daysLeft <= 14 ? "expiring_soon" : "active";
        if (conn.status !== nextHealthyStatus && conn.status !== "error") {
          this.db.run(
            `UPDATE connections SET status = ?, updated_at = ? WHERE id = ?`,
            [nextHealthyStatus, nowIso, conn.id]
          );
        }
      }
    }

    // PSD2 rate limit protection (banks limit unattended access to ~4x/day)
    if (
      !options.force &&
      conn.provider !== "mock" &&
      conn.last_synced_at &&
      this.config.minSyncIntervalMinutes > 0
    ) {
      const elapsedMin = (nowMs - Date.parse(conn.last_synced_at)) / 60000;
      if (elapsedMin < this.config.minSyncIntervalMinutes) {
        const waitMin = Math.ceil(this.config.minSyncIntervalMinutes - elapsedMin);
        this.db.run(
          `INSERT INTO sync_runs (connection_id, started_at, finished_at, status, error_message)
           VALUES (?, ?, ?, 'skipped_rate_limit', ?)`,
          [conn.id, nowIso, nowIso, `Wait ${waitMin}m (PSD2 rate-limit guard)`]
        );
        return {
          connectionId: conn.id,
          bankName: conn.bank_name,
          status: "skipped_rate_limit",
          accountsSynced: 0,
          transactionsAdded: 0,
          transactionsUpdated: 0,
          transfersDetected: 0,
          rulesMatched: 0,
          message: `Synced ${Math.floor(elapsedMin)}m ago; pass force=true to bypass the ${this.config.minSyncIntervalMinutes}m PSD2 guard.`,
        };
      }
    }

    // Acquire atomic cross-process sync lock so concurrent MCP/Web/launchd calls don't double-burn PSD2 quota
    const runInsert = this.startSyncRun(conn.id);
    if (!runInsert) {
      return {
        connectionId: conn.id,
        bankName: conn.bank_name,
        status: "already_running",
        accountsSynced: 0,
        transactionsAdded: 0,
        transactionsUpdated: 0,
        transfersDetected: 0,
        rulesMatched: 0,
        message: `A sync for ${conn.bank_name} is already running in another request or background job.`,
      };
    }

    // A paginated GET with retries can outlive the original ten-minute lease.
    const renewLease = () => {
      const expires = new Date(Date.now() + SYNC_LOCK_TTL_MS).toISOString();
      const changed = this.db.run(
        `UPDATE sync_locks SET expires_at=? WHERE connection_id=? AND owner=?`,
        [expires, conn.id, this.lockOwner]
      ).changes;
      if (!changed) throw new Error("Sync lock lost. Retry the sync.");
    };
    const heartbeat = setInterval(() => {
      try { renewLease(); } catch { /* Rechecked before committing the next response. */ }
    }, SYNC_LOCK_TTL_MS / 3).unref();

    let accountsSynced = 0;
    let savedBalance = false;
    const incomplete: string[] = [];
    let added = 0;
    let updated = 0;
    let transfersDetected = 0;
    let rulesMatched = 0;
    let postProcessed = false;

    try {
      await this.fx.refreshIfNeeded();
      let fetchedAccounts: NormalizedAccount[];
      try {
        fetchedAccounts = await provider.fetchAccounts(conn);
      } catch (error) {
        if (!(error instanceof IncompleteBalances) || !error.accounts.length) throw error;
        incomplete.push(error.message);
        fetchedAccounts = error.accounts;
      }
      renewLease();
      const upsertedAccounts = this.upsertAccounts(conn, fetchedAccounts);
      savedBalance = fetchedAccounts.some(acc => acc.balance !== null);

      // Compute lookback window without silently missing gaps after >14 days offline
      let dateFrom: string;
      if (options.daysBack !== undefined) {
        const clampedDays = Math.min(Math.max(1, Math.round(options.daysBack)), 365);
        dateFrom = addDaysLocal(-clampedDays);
      } else if (conn.last_synced_at) {
        const fourteenDaysAgo = addDaysLocal(-14);
        const lastSyncMs = Date.parse(conn.last_synced_at);
        const maxLookback = addDaysLocal(-365);
        if (Number.isFinite(lastSyncMs)) {
          const sevenDaysBeforeLast = formatLocalDate(
            new Date(lastSyncMs - 7 * 86400 * 1000)
          );
          const candidate =
            sevenDaysBeforeLast < fourteenDaysAgo ? sevenDaysBeforeLast : fourteenDaysAgo;
          dateFrom = candidate < maxLookback ? maxLookback : candidate;
        } else {
          dateFrom = fourteenDaysAgo;
        }
      } else {
        dateFrom = addDaysLocal(-90);
      }

      // Backfill historical FX rates if syncing dates older than stored live FX cache
      await this.fx.ensureHistoricalRates(dateFrom);

      for (const acc of upsertedAccounts) {
        let actualFrom = dateFrom;
        let rawTxs: NormalizedTransaction[];
        let partial: IncompleteTransactions | undefined;
        try {
          rawTxs = await provider.fetchTransactions(conn, acc, dateFrom, undefined, from => {
            if (from > actualFrom) actualFrom = from;
          });
        } catch (error) {
          if (!(error instanceof IncompleteTransactions)) throw error;
          partial = error;
          rawTxs = error.transactions;
          incomplete.push(error.message);
        }
        renewLease();
        // Reconcile missing pending rows only with a complete account history.
        // Upsert all received pages together to retain no-ID occurrence indexes.
        const res = this.upsertTransactions(acc, rawTxs, {
          reconcilePendingFrom: partial ? undefined : actualFrom,
        });
        added += res.added;
        updated += res.updated;
        if (!partial) accountsSynced++;
        else if (!partial.canContinue) break;
      }
      if (incomplete.length) throw new Error(incomplete.join(", "));

      const finishedIso = this.db.nowIso();
      this.db.transaction(() => {
        renewLease();
        this.db.run(
          `UPDATE connections
           SET status = ?, last_synced_at = ?, last_error = NULL, updated_at = ?
           WHERE id = ?`,
          [nextHealthyStatus, finishedIso, finishedIso, conn.id]
        );
        this.db.run(
          `UPDATE sync_runs
           SET finished_at = ?, status = 'success', accounts_synced = ?,
               transactions_added = ?, transactions_updated = ?
           WHERE id = ?`,
          [finishedIso, upsertedAccounts.length, added, updated, runInsert.lastInsertRowid]
        );
        // A recovered connection and its derived decisions must commit together.
        // Otherwise planning sees yesterday's error on the first successful retry.
        if (!options.skipPostProcess) {
          postProcessed = true;
          ({ transfersDetected, rulesMatched } = this.processSync(true));
        }
      });

      if (!options.skipPostProcess) this.captureForecasts([conn.id]);
      return {
        connectionId: conn.id,
        bankName: conn.bank_name,
        status: "success",
        accountsSynced: upsertedAccounts.length,
        transactionsAdded: added,
        transactionsUpdated: updated,
        transfersDetected,
        rulesMatched,
      };
    } catch (error) {
      const partial = savedBalance || accountsSynced > 0 || added > 0 || updated > 0;
      const reason = error instanceof Error ? error.message : String(error);
      const msg = partial
        ? `Partial sync: ${accountsSynced} complete account histories, ${added} new, ${updated} updated. ${reason}`
        : reason;
      if (partial && !options.skipPostProcess && !postProcessed) {
        try {
          ({ transfersDetected, rulesMatched } = this.processSync(false));
        } catch {
          // Keep the original error and the actual number of committed rows.
        }
      }
      const finishedIso = this.db.nowIso();
      try {
        this.db.run(
          `UPDATE connections SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?
             AND EXISTS (SELECT 1 FROM sync_locks WHERE connection_id = connections.id AND owner = ?)`,
          [msg.slice(0, 500), finishedIso, conn.id, this.lockOwner]
        );
        this.db.run(
          `UPDATE sync_runs SET finished_at = ?, status = 'error', accounts_synced = ?,
              transactions_added = ?, transactions_updated = ?, error_message = ? WHERE id = ?`,
          [finishedIso, accountsSynced, added, updated, msg.slice(0, 500), runInsert.lastInsertRowid]
        );
      } catch {
        // Preserve original sync error even if SQLite write failed
      }

      return {
        connectionId: conn.id,
        bankName: conn.bank_name,
        status: "error",
        accountsSynced,
        ...(partial ? { partial: true } : {}),
        transactionsAdded: added,
        transactionsUpdated: updated,
        transfersDetected,
        rulesMatched,
        message: msg,
      };
    } finally {
      clearInterval(heartbeat);
      this.releaseSyncLock(conn.id);
    }
  }

  async importStatement(params: ImportStatementParams): Promise<ImportStatementResult> {
    return runImportStatement(this.db, this.fx, this.config, params);
  }

  /**
   * Imports transactions from a local CSV statement (either in-memory `csvContent`
   * or a validated `filePath`) into a dedicated local account or existing `accountId`.
   * Parses and validates CSV BEFORE creating any DB rows and commits atomically.
   */
  async importCsv(params: {
    filePath?: string;
    csvContent?: string;
    accountId?: string;
    bankName: string;
    accountAlias: string;
    currency: string;
    currentBalance?: number;
    entityId?: string;
    mapping?: CsvColumnMapping;
  }): Promise<{
    accountId: string;
    added: number;
    updated: number;
    alreadyStored?: number;
    needsReview?: number;
    transfersDetected: number;
    rulesMatched: number;
  }> {
    if (params.accountId) {
      const res = await this.importStatement({
        filePath: params.filePath,
        csvContent: params.csvContent,
        accountId: params.accountId,
        bankName: params.bankName,
        accountAlias: params.accountAlias,
        currency: params.currency,
        currentBalance: params.currentBalance,
        entityId: params.entityId,
        mapping: params.mapping,
        fileFormat: "csv",
      });
      return {
        accountId: res.accountId,
        added: res.newRows,
        updated: 0,
        alreadyStored: res.alreadyStored,
        needsReview: res.needsReview,
        transfersDetected: res.transfersDetected,
        rulesMatched: res.rulesMatched,
      };
    }
    const targetCurrency = assertValidCurrencyCode(params.currency);
    const safeBankName = sanitizeBankText(params.bankName, 120) ?? "CSV Bank";
    const safeAlias = sanitizeBankText(params.accountAlias, 120) ?? "Imported Account";

    // Parse CSV BEFORE mutating SQLite so malformed files never leave orphan connections/accounts
    const txs =
      params.csvContent !== undefined
        ? parseTransactionsCsvText(params.csvContent, {
            ...params.mapping,
            defaultCurrency: targetCurrency,
          })
        : params.filePath
          ? parseTransactionsCsv(params.filePath, {
              ...params.mapping,
              defaultCurrency: targetCurrency,
            })
          : (() => {
              throw new Error("importCsv requires either csvContent or filePath.");
            })();

    await this.fx.refreshIfNeeded();
    if (txs.length > 0) {
      const minDate = txs.reduce(
        (min, t) => (t.bookingDate < min ? t.bookingDate : min),
        txs[0].bookingDate
      );
      await this.fx.ensureHistoricalRates(minDate);
    }
    seedStarterRulesIfEmpty(this.db);

    let entityId = DEFAULT_ENTITY_ID;
    if (params.entityId?.trim()) {
      const resolvedEnt = resolveEntity(this.db, params.entityId);
      if (!resolvedEnt) {
        throw new Error(`Entity not found: ${params.entityId}`);
      }
      entityId = resolvedEnt.id;
    }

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
    const connId = `csv:${slug}`;
    const accountId = `csv:${slug}:main`;
    const now = this.db.nowIso();

    // Compute fallback balance safely across potentially multi-currency CSV rows
    const computedBalance =
      params.currentBalance !== undefined
        ? params.currentBalance
        : Number(
            txs
              .reduce((sum, t) => {
                if (t.currency.toUpperCase() === targetCurrency) return sum + t.amount;
                const conv = this.fx.tryConvert(
                  t.amount,
                  t.currency,
                  targetCurrency,
                  t.bookingDate
                );
                return sum + (conv.amount ?? 0);
              }, 0)
              .toFixed(2)
          );

    const { res, transfers, rules } = this.db.transaction(() => {
      this.db.run(
        `INSERT INTO connections (
          id, provider, bank_name, country, status, last_synced_at, default_entity_id, created_at, updated_at
        ) VALUES (?, 'csv', ?, 'LOCAL', 'active', ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          bank_name = excluded.bank_name,
          last_synced_at = excluded.last_synced_at,
          default_entity_id = COALESCE(?, connections.default_entity_id),
          updated_at = excluded.updated_at`,
        [connId, safeBankName, now, entityId, now, now, params.entityId ? entityId : null]
      );

      this.db.run(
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
          accountId,
          connId,
          entityId,
          safeBankName,
          safeAlias,
          targetCurrency,
          computedBalance,
          computedBalance,
          now,
          now,
          now,
          params.entityId ? entityId : null,
          params.currentBalance ?? null,
          params.currentBalance ?? computedBalance,
          params.currentBalance ?? null,
          params.currentBalance ?? computedBalance,
        ]
      );

      const account = this.db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [
        accountId,
      ])!;
      const upsertRes = this.upsertTransactions(account, txs);
      const txTransfers = detectInternalTransfers(this.db);
      syncBankCashMovements(this.db, this.fx, this.config.baseCurrency);
      const txRules = applyRules(this.db);
      matchDebtPayments(this.db, this.fx);
      refreshSubscriptions(this.db, this.fx, this.config.baseCurrency);
      return { res: upsertRes, transfers: txTransfers, rules: txRules };
    });

    return {
      accountId,
      added: res.added,
      updated: res.updated,
      transfersDetected: transfers.pairsMatched,
      rulesMatched: rules.matched,
    };
  }

  /**
   * Upserts accounts while preserving account identity across PSD2 reconnections:
   * matches existing `enable_banking` accounts by `id` -> `identification_hash`
   * -> `(bank_name, currency, iban_last4)`, updates `connection_id` & `external_id`
   * in-place so alias/entity/hidden/transactions are never duplicated, and retires
   * superseded empty connections of the same bank/country.
   */
  private upsertAccounts(
    conn: ConnectionRow,
    accounts: NormalizedAccount[]
  ): AccountRow[] {
    const now = this.db.nowIso();
    const ids: string[] = [];
    const supersededConnIds = new Set<string>();
    const defaultEntityId = conn.default_entity_id || DEFAULT_ENTITY_ID;

    this.db.transaction(() => {
      for (const acc of accounts) {
        const currency = acc.currency.toUpperCase();
        const candidateId = `${conn.provider}:${acc.externalId}`;
        const identHash = acc.identificationHash?.trim() || null;

        let matched: AccountRow | undefined = this.db.get<AccountRow>(
          `SELECT * FROM accounts WHERE id = ?`,
          [candidateId]
        );

        if (conn.provider === "enable_banking") {
          // A suffix is display metadata, never an identifier. A strong match
          // retains the existing account's entity even when the new connection
          // defaults to Personal. Never merge distinct UIDs in a live response.
          if (!matched) {
            const candidates = this.db.all<AccountRow>(
              `SELECT a.* FROM accounts a
               JOIN connections c ON c.id=a.connection_id
               LEFT JOIN connected_iban k ON k.account_id=a.id
               WHERE c.provider='enable_banking' AND UPPER(c.country)=UPPER(?)
                 AND LOWER(a.bank_name)=LOWER(?) AND UPPER(a.currency)=?
                 AND (a.external_id=? OR a.identification_hash=? OR k.fingerprint=?)`,
              [conn.country, acc.bankName, currency, acc.externalId, identHash, acc.ibanFingerprint ?? null]
            ).filter(row => !ids.includes(row.id) &&
              (row.external_id === acc.externalId ||
                (row.connection_id !== conn.id && !accounts.some(other => other.externalId === row.external_id))));
            if (candidates.length > 1) {
              throw new Error("Ambiguous bank account identity. Review the connection before syncing.");
            }
            matched = candidates[0];
          }
          if (matched) {
            const key = this.db.get<{fingerprint:string}>(
              "SELECT fingerprint FROM connected_iban WHERE account_id=?", [matched.id]
            )?.fingerprint;
            const stable = (identHash && identHash === matched.identification_hash) ||
              (key && key === acc.ibanFingerprint);
            if ((matched.connection_id !== conn.id && matched.entity_id !== defaultEntityId && !stable) ||
                matched.bank_name.toLowerCase() !== acc.bankName.toLowerCase() ||
                matched.currency.toUpperCase() !== currency ||
                (acc.ibanFingerprint && key && key !== acc.ibanFingerprint) ||
                (matched.iban_last4 && acc.ibanLast4 && matched.iban_last4 !== acc.ibanLast4) ||
                (matched.identification_hash && identHash && matched.identification_hash !== identHash) ||
                ids.includes(matched.id)) {
              throw new Error("Conflicting bank account identity. Review the connection before syncing.");
            }
          }
        }

        if (matched) {
          if (matched.connection_id !== conn.id) {
            supersededConnIds.add(matched.connection_id);
          }
          ids.push(matched.id);
          this.db.run(
            `UPDATE accounts
             SET connection_id = ?,
                 external_id = ?,
                 identification_hash = COALESCE(?, identification_hash),
                 bank_name = ?,
                 iban_last4 = COALESCE(?, iban_last4),
                 currency = ?,
                 balance = COALESCE(?, balance),
                 available_balance = CASE WHEN ? IS NOT NULL THEN ? ELSE available_balance END,
                 balance_updated_at = CASE WHEN ? IS NOT NULL THEN ? ELSE balance_updated_at END,
                 updated_at = ?
             WHERE id = ?`,
            [
              conn.id,
              acc.externalId,
              identHash,
              acc.bankName,
              acc.ibanLast4,
              currency,
              acc.balance,
              acc.balance,
              acc.availableBalance,
              acc.balance,
              now,
              now,
              matched.id,
            ]
          );
        } else {
          ids.push(candidateId);
          this.db.run(
            `INSERT INTO accounts (
              id, connection_id, entity_id, external_id, identification_hash,
              bank_name, alias, account_type, iban_last4, currency,
              balance, available_balance, balance_updated_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              candidateId,
              conn.id,
              defaultEntityId,
              acc.externalId,
              identHash,
              acc.bankName,
              acc.defaultAlias,
              acc.accountType,
              acc.ibanLast4,
              currency,
              acc.balance ?? 0,
              acc.availableBalance,
              acc.balance !== null ? now : null,
              now,
              now,
            ]
          );
        }
        if (acc.ibanFingerprint) {
          this.db.run("INSERT OR REPLACE INTO connected_iban(account_id,fingerprint) VALUES(?,?)",
            [matched?.id ?? candidateId, acc.ibanFingerprint]);
        }
      }

      // Retire older superseded connections of the same bank/country that now have 0 accounts left
      for (const oldConnId of supersededConnIds) {
        const remaining =
          this.db.get<{ cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM accounts WHERE connection_id = ?`,
            [oldConnId]
          )?.cnt ?? 0;
        if (remaining === 0) {
          this.db.run(`DELETE FROM sync_runs WHERE connection_id = ?`, [oldConnId]);
          this.db.run(`DELETE FROM sync_locks WHERE connection_id = ?`, [oldConnId]);
          this.db.run(
            `DELETE FROM connections
             WHERE id = ? AND provider = 'enable_banking' AND LOWER(bank_name) = LOWER(?) AND UPPER(country) = UPPER(?)`,
            [oldConnId, conn.bank_name, conn.country]
          );
        }
      }
    });

    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(",");
    return this.db.all<AccountRow>(
      `SELECT * FROM accounts WHERE id IN (${placeholders})`,
      ids
    );
  }

  private upsertTransactions(
    account: AccountRow,
    txs: NormalizedTransaction[],
    options: { reconcilePendingFrom?: string } = {}
  ): { added: number; updated: number } {
    const now = this.db.nowIso();
    let added = 0;
    let updated = 0;

    // Sort deterministically so identical same-day dateless/un-ID'd transactions get stable occurrence indices
    const sorted = [...txs].sort((a, b) => {
      if (a.bookingDate !== b.bookingDate) return a.bookingDate.localeCompare(b.bookingDate);
      if (a.amount !== b.amount) return a.amount - b.amount;
      if (a.currency !== b.currency) return a.currency.localeCompare(b.currency);
      const am = (a.merchantName ?? "").localeCompare(b.merchantName ?? "");
      if (am !== 0) return am;
      return (a.description ?? "").localeCompare(b.description ?? "");
    });

    const occurrenceCounts = new Map<string, number>();
    const seenIdsInBatch = new Set<string>();
    const upgradedStatementIds = new Set<string>();
    const newlyAddedBookedRows: Array<{
      id: string;
      bookingDate: string;
      amount: number;
      currency: string;
      merchantKey: string;
    }> = [];

    // Preload existing CSV/PDF rows on this account (±4 days, deterministic order) for 2-pass bidirectional reverse dedup
    const statementCandidates =
      sorted.length > 0
        ? this.db.all<{
            id: string;
            external_id: string | null;
            booking_date: string;
            value_date: string | null;
            amount: number;
            currency: string;
            merchant_name: string | null;
            description: string | null;
            status: string;
            is_internal_transfer: number;
            user_locked: number;
            source: string;
          }>(
            `SELECT id, external_id, booking_date, value_date, amount, currency,
                    merchant_name, description, status, is_internal_transfer, user_locked, source
             FROM transactions
             WHERE account_id = ?
               AND source IN ('csv', 'pdf')
               AND booking_date >= ? AND booking_date <= ?
             ORDER BY booking_date ASC, id ASC`,
            [
              account.id,
              addDaysIso(sorted[0].bookingDate, -4),
              addDaysIso(sorted[sorted.length - 1].bookingDate, 4),
            ]
          )
        : [];

    const minRevDateDiff = (
      tx: NormalizedTransaction,
      s: { booking_date: string; value_date: string | null }
    ): number => {
      const diffs = [Math.abs(calendarDaysBetween(tx.bookingDate, s.booking_date))];
      if (s.value_date) diffs.push(Math.abs(calendarDaysBetween(tx.bookingDate, s.value_date)));
      if (tx.valueDate) diffs.push(Math.abs(calendarDaysBetween(tx.valueDate, s.booking_date)));
      if (tx.valueDate && s.value_date) {
        diffs.push(Math.abs(calendarDaysBetween(tx.valueDate, s.value_date)));
      }
      return Math.min(...diffs);
    };

    const upgradeStatementRowToOpenBanking = (
      existingRow: {
        id: string;
        amount: number;
        status: string;
        merchant_name: string | null;
        description: string | null;
        is_internal_transfer: number;
        user_locked: number;
      },
      computedId: string,
      normalizedTx: NormalizedTransaction,
      fxConv: { amount: number | null; rate: number | null }
    ): void => {
      const effectiveMerchant = normalizedTx.merchantName ?? existingRow.merchant_name;
      const effectiveDesc = normalizedTx.description ?? existingRow.description;
      const effNorm = normalizeMerchant(effectiveMerchant, effectiveDesc);
      const isPerson = isLikelyPersonTransfer({
        merchantName: effectiveMerchant,
        description: effectiveDesc,
        isInternalTransfer: existingRow.is_internal_transfer,
        amount: normalizedTx.amount,
      })
        ? 1
        : 0;
      // Never allow an incoming 'pending' OB row to downgrade an already 'booked' statement row
      const nextStatus =
        existingRow.status === "booked" && normalizedTx.status === "pending"
          ? "booked"
          : normalizedTx.status;
      this.db.run(
        `UPDATE transactions
         SET external_id = COALESCE(?, external_id),
             ob_deterministic_id = ?,
             source = 'open_banking',
             booking_date = ?,
             value_date = ?,
             amount = ?,
             currency = ?,
             amount_base = ?,
             base_currency = ?,
             fx_rate = ?,
             merchant_name = COALESCE(?, merchant_name),
             cleaned_merchant = ?,
             merchant_key = ?,
             description = COALESCE(?, description),
             is_person_transfer = CASE WHEN user_locked = 1 THEN is_person_transfer ELSE ? END,
             status = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          normalizedTx.externalId,
          computedId,
          normalizedTx.bookingDate,
          normalizedTx.valueDate,
          normalizedTx.amount,
          normalizedTx.currency.toUpperCase(),
          fxConv.amount,
          this.config.baseCurrency,
          fxConv.rate,
          normalizedTx.merchantName,
          effNorm.cleanedMerchant,
          effNorm.merchantKey,
          normalizedTx.description,
          isPerson,
          nextStatus,
          now,
          existingRow.id,
        ]
      );
      recomputeSplitBaseAmounts(this.db, {
        transactionIds: [existingRow.id],
        reconcileNativeAmount: Math.abs(existingRow.amount - normalizedTx.amount) > 0.005,
      });
      if (normalizedTx.status === "booked") saveParty(this.db, existingRow.id, normalizedTx.party);
      upgradedStatementIds.add(existingRow.id);
      seenIdsInBatch.add(existingRow.id);
      updated++;
    };

    this.db.transaction(() => {
      // Pre-compute normalized inputs and resolve direct matches (Lookups 1-3) + 2-pass fuzzy reverse dedup
      const prepared = sorted.map((tx) => {
        const cleanMerchant = redactSensitivePatterns(tx.merchantName);
        const cleanDesc = redactSensitivePatterns(tx.description);
        const normalizedTx: NormalizedTransaction = {
          ...tx,
          merchantName: cleanMerchant,
          description: cleanDesc,
        };

        let occurrenceIndex = 0;
        if (!normalizedTx.externalId?.trim()) {
          const baseKey = [
            normalizedTx.bookingDate,
            normalizedTx.amount.toFixed(2),
            normalizedTx.currency.toUpperCase(),
            (normalizedTx.merchantName ?? "").trim().toLowerCase(),
            (normalizedTx.description ?? "").trim().toLowerCase(),
          ].join("|");
          occurrenceIndex = occurrenceCounts.get(baseKey) ?? 0;
          occurrenceCounts.set(baseKey, occurrenceIndex + 1);
        }

        const computedId = buildDeterministicTxId(account.id, normalizedTx, occurrenceIndex);
        const fxConv = this.fx.tryConvert(
          normalizedTx.amount,
          normalizedTx.currency,
          this.config.baseCurrency,
          normalizedTx.bookingDate
        );
        return { normalizedTx, computedId, fxConv };
      });

      const isCsvAccount = account.id.startsWith("csv:") || account.id.startsWith("pdf:");
      const fuzzyMatchedIndex = new Map<number, (typeof statementCandidates)[number]>();

      // Two-pass reverse dedup for statement candidates: Pass A (dayDiff === 0) before Pass B (dayDiff === 1)
      if (!isCsvAccount && statementCandidates.length > 0) {
        const directMatchedIndices = new Set<number>();
        for (let i = 0; i < prepared.length; i++) {
          const { normalizedTx, computedId } = prepared[i];
          const hit =
            this.db.get<{ id: string }>(`SELECT id FROM transactions WHERE id = ?`, [computedId]) ??
            this.db.get<{ id: string }>(
              `SELECT id FROM transactions WHERE account_id = ? AND ob_deterministic_id = ?`,
              [account.id, computedId]
            );
          if (hit) directMatchedIndices.add(i);
        }

        for (const maxDiff of [0, 1]) {
          for (let i = 0; i < prepared.length; i++) {
            if (directMatchedIndices.has(i) || fuzzyMatchedIndex.has(i)) continue;
            const { normalizedTx } = prepared[i];
            const cand = statementCandidates.find((s) => {
              if (upgradedStatementIds.has(s.id)) return false;
              // Never allow pending OB to claim/downgrade a booked statement row
              if (normalizedTx.status === "pending" && s.status === "booked") return false;
              if (s.currency.toUpperCase() !== normalizedTx.currency.toUpperCase()) return false;
              if (Math.abs(s.amount - normalizedTx.amount) > 0.01) return false;
              if (minRevDateDiff(normalizedTx, s) > maxDiff) return false;
              return merchantsMatchForDedup(
                normalizedTx.merchantName,
                normalizedTx.description,
                s.merchant_name,
                s.description
              );
            });
            if (cand) {
              upgradedStatementIds.add(cand.id);
              fuzzyMatchedIndex.set(i, cand);
            }
          }
        }
      }

      for (let i = 0; i < prepared.length; i++) {
        const { normalizedTx, computedId, fxConv } = prepared[i];

        // 4-stage bidirectional lookup:
        // (1) primary id = computedId
        // (2) ob_deterministic_id = computedId (for previously upgraded CSV/PDF rows!)
        // (3) account_id + external_id + amount check (prevents wire+fee reference collisions)
        // (4) pre-resolved 2-pass fuzzy 1-to-1 reverse-dedup against source IN ('csv', 'pdf')
        let existing = this.db.get<TransactionRow>(
          `SELECT * FROM transactions WHERE id = ?`,
          [computedId]
        );

        if (!existing && !isCsvAccount) {
          existing = this.db.get<TransactionRow>(
            `SELECT * FROM transactions WHERE account_id = ? AND ob_deterministic_id = ?`,
            [account.id, computedId]
          );
        }

        if (!existing && !isCsvAccount && normalizedTx.externalId?.trim()) {
          const extCand = this.db.get<TransactionRow>(
            `SELECT * FROM transactions
             WHERE account_id = ? AND external_id = ? AND ABS(amount - ?) <= 0.01
             LIMIT 1`,
            [account.id, normalizedTx.externalId.trim(), normalizedTx.amount]
          );
          if (extCand) {
            existing = extCand;
            if (existing.source === "csv" || existing.source === "pdf") {
              upgradeStatementRowToOpenBanking(existing, computedId, normalizedTx, fxConv);
              continue;
            }
          }
        }

        if (
          !isCsvAccount &&
          existing &&
          (existing.source === "csv" || existing.source === "pdf")
        ) {
          upgradeStatementRowToOpenBanking(existing, computedId, normalizedTx, fxConv);
          continue;
        }

        if (!existing && fuzzyMatchedIndex.has(i)) {
          const fuzzyCand = fuzzyMatchedIndex.get(i)!;
          upgradeStatementRowToOpenBanking(fuzzyCand, computedId, normalizedTx, fxConv);
          continue;
        }

        const effectiveMerchant = normalizedTx.merchantName ?? existing?.merchant_name ?? null;
        const effectiveDesc = normalizedTx.description ?? existing?.description ?? null;
        const normMerch = normalizeMerchant(effectiveMerchant, effectiveDesc);

        const isPerson = isLikelyPersonTransfer({
          merchantName: effectiveMerchant,
          description: effectiveDesc,
          isInternalTransfer: existing?.is_internal_transfer ?? 0,
          amount: normalizedTx.amount,
        })
          ? 1
          : 0;

        if (!existing) {
          const sourceKind = account.id.startsWith("csv:")
            ? "csv"
            : account.id.startsWith("pdf:")
              ? "pdf"
              : "open_banking";
          this.db.run(
            `INSERT INTO transactions (
              id, account_id, external_id, ob_deterministic_id, booking_date, value_date,
              amount, currency, amount_base, base_currency, fx_rate,
              merchant_name, cleaned_merchant, merchant_key, description, status,
              source, is_person_transfer, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              computedId,
              account.id,
              normalizedTx.externalId,
              sourceKind === "open_banking" ? computedId : null,
              normalizedTx.bookingDate,
              normalizedTx.valueDate,
              normalizedTx.amount,
              normalizedTx.currency.toUpperCase(),
              fxConv.amount,
              this.config.baseCurrency,
              fxConv.rate,
              normalizedTx.merchantName,
              normMerch.cleanedMerchant,
              normMerch.merchantKey,
              normalizedTx.description,
              normalizedTx.status,
              sourceKind,
              isPerson,
              now,
              now,
            ]
          );
          seenIdsInBatch.add(computedId);
          if (normalizedTx.status === "booked") {
            newlyAddedBookedRows.push({
              id: computedId,
              bookingDate: normalizedTx.bookingDate,
              amount: normalizedTx.amount,
              currency: normalizedTx.currency.toUpperCase(),
              merchantKey: normMerch.merchantKey,
            });
          }
          added++;
        } else {
          const nextStatus =
            existing.status === "booked" && normalizedTx.status === "pending"
              ? "booked"
              : normalizedTx.status;
          // A pending row is still present even when it needs no UPDATE.
          seenIdsInBatch.add(existing.id);
          const nextPerson = existing.user_locked || existing.is_internal_transfer
            ? existing.is_person_transfer : isPerson;
          const currency = normalizedTx.currency.toUpperCase();
          const amountsChanged = existing.amount !== normalizedTx.amount || existing.currency !== currency ||
            existing.amount_base !== fxConv.amount || existing.base_currency !== this.config.baseCurrency ||
            existing.fx_rate !== fxConv.rate;
          if (!amountsChanged && existing.booking_date === normalizedTx.bookingDate &&
              existing.value_date === normalizedTx.valueDate && existing.status === nextStatus &&
              existing.merchant_name === effectiveMerchant && existing.description === effectiveDesc &&
              existing.cleaned_merchant === normMerch.cleanedMerchant && existing.merchant_key === normMerch.merchantKey &&
              existing.is_person_transfer === nextPerson) {
            if (normalizedTx.status === "booked") saveParty(this.db, existing.id, normalizedTx.party);
            continue;
          }
          this.db.run(
            `UPDATE transactions
             SET booking_date = ?, value_date = ?, amount = ?, currency = ?,
                 amount_base = ?, base_currency = ?, fx_rate = ?,
                 merchant_name = ?,
                 cleaned_merchant = ?,
                 merchant_key = ?,
                 description = ?,
                 is_person_transfer = ?,
                 status = ?, updated_at = ?
             WHERE id = ?`,
            [
              normalizedTx.bookingDate,
              normalizedTx.valueDate,
              normalizedTx.amount,
              currency,
              fxConv.amount,
              this.config.baseCurrency,
              fxConv.rate,
              effectiveMerchant,
              normMerch.cleanedMerchant,
              normMerch.merchantKey,
              effectiveDesc,
              nextPerson,
              nextStatus,
              now,
              existing.id,
            ]
          );
          if (amountsChanged) recomputeSplitBaseAmounts(this.db, {
            transactionIds: [existing.id],
            reconcileNativeAmount: Math.abs(existing.amount - normalizedTx.amount) > 0.005,
          });
          updated++;
        }
        if (normalizedTx.status === "booked") saveParty(this.db, existing?.id ?? computedId, normalizedTx.party);
      }

      // Reconcile vanished `pending` authorizations within the synced window.
      // Search ALL booked rows on the account (±4 days, fuzzy merchant match) so metadata survives
      // even when the settled booked row arrived in a prior sync or upgraded a statement row!
      if (options.reconcilePendingFrom) {
        const stalePending = this.db.all<{
          id: string;
          booking_date: string;
          amount: number;
          currency: string;
          merchant_name: string | null;
          description: string | null;
          merchant_key: string | null;
          category: string | null;
          notes: string | null;
          categorized_by: string | null;
          user_locked: number;
          is_internal_transfer: number;
          is_person_transfer: number;
          is_one_off: number;
          transfer_pair_id: string | null;
        }>(
          `SELECT id, booking_date, amount, currency, merchant_name, description, merchant_key,
                  category, notes, categorized_by, user_locked, is_internal_transfer,
                  is_person_transfer, is_one_off, transfer_pair_id
           FROM transactions
           WHERE account_id = ?
             AND status = 'pending'
             AND booking_date >= ?`,
          [account.id, options.reconcilePendingFrom]
        );
        const migratedTargets = new Set<string>();
        for (const row of stalePending) {
          if (seenIdsInBatch.has(row.id)) continue;

          const hasSplits =
            (this.db.get<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM transaction_splits WHERE transaction_id = ?`,
              [row.id]
            )?.cnt ?? 0) > 0;
          const hasTags =
            (this.db.get<{ cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM transaction_tags WHERE transaction_id = ?`,
              [row.id]
            )?.cnt ?? 0) > 0;

          let migratedToId: string | null = null;
          if (row.user_locked === 1 || hasSplits || hasTags || row.category !== null || row.notes !== null) {
            const bookedCandidates = this.db.all<{
              id: string;
              booking_date: string;
              amount: number;
              currency: string;
              merchant_name: string | null;
              description: string | null;
              merchant_key: string | null;
              user_locked: number;
            }>(
              `SELECT id, booking_date, amount, currency, merchant_name, description, merchant_key, user_locked
               FROM transactions
               WHERE account_id = ?
                 AND status = 'booked'
                 AND booking_date >= ? AND booking_date <= ?
               ORDER BY ABS(julianday(booking_date) - julianday(?)) ASC, id ASC`,
              [
                account.id,
                addDaysIso(row.booking_date, -4),
                addDaysIso(row.booking_date, 4),
                row.booking_date,
              ]
            );

            const settled = bookedCandidates.find((b) => {
              if (migratedTargets.has(b.id) || b.user_locked === 1) return false;
              if (b.currency.toUpperCase() !== row.currency.toUpperCase()) return false;
              if (Math.sign(b.amount) !== Math.sign(row.amount)) return false;
              const relDiff =
                Math.abs(Math.abs(b.amount) - Math.abs(row.amount)) /
                Math.max(1, Math.abs(row.amount));
              if (relDiff > 0.15) return false;
              if (
                row.merchant_key &&
                b.merchant_key &&
                row.merchant_key !== b.merchant_key &&
                !merchantsMatchForDedup(row.merchant_name, row.description, b.merchant_name, b.description)
              ) {
                return false;
              }
              return true;
            });

            if (settled) {
              migratedTargets.add(settled.id);
              migratedToId = settled.id;
              this.db.run(
                `UPDATE transactions
                 SET category = ?,
                     notes = ?,
                     user_locked = ?,
                     categorized_by = ?,
                     is_internal_transfer = ?,
                     transfer_pair_id = ?,
                     is_person_transfer = ?,
                     is_one_off = ?,
                     updated_at = ?
                 WHERE id = ?`,
                [
                  row.category,
                  row.notes,
                  row.user_locked,
                  row.categorized_by,
                  row.is_internal_transfer,
                  row.transfer_pair_id,
                  row.is_person_transfer,
                  row.is_one_off,
                  now,
                  settled.id,
                ]
              );
              // Relink partner leg symmetrically to the settled tx ID!
              if (row.transfer_pair_id) {
                this.db.run(
                  `UPDATE transactions SET transfer_pair_id = ?, updated_at = ? WHERE id = ?`,
                  [settled.id, now, row.transfer_pair_id]
                );
              }
              if (hasTags) {
                this.db.run(
                  `INSERT OR IGNORE INTO transaction_tags (transaction_id, tag)
                   SELECT ?, tag FROM transaction_tags WHERE transaction_id = ?`,
                  [settled.id, row.id]
                );
              }
              if (hasSplits) {
                this.db.run(
                  `UPDATE transaction_splits SET transaction_id = ?, updated_at = ? WHERE transaction_id = ?`,
                  [settled.id, now, row.id]
                );
                recomputeSplitBaseAmounts(this.db, {
                  transactionIds: [settled.id],
                  reconcileNativeAmount: true,
                });
              }
            }
          }

          if (row.transfer_pair_id && !migratedToId) {
            this.db.run(
              `UPDATE transactions
               SET is_internal_transfer = CASE WHEN source = 'cash' THEN 1 ELSE 0 END,
                   transfer_pair_id = NULL,
                   category = CASE WHEN source = 'cash' THEN category WHEN category = 'Internal Transfer' THEN NULL ELSE category END,
                   categorized_by = CASE WHEN source = 'cash' THEN categorized_by WHEN categorized_by = 'auto_transfer' THEN NULL ELSE categorized_by END,
                   updated_at = ?
               WHERE id = ?`,
              [now, row.transfer_pair_id]
            );
          }
          this.db.run(`DELETE FROM transactions WHERE id = ?`, [row.id]);
        }
      }
    });

    return { added, updated };
  }
}
