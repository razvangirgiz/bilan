import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { isLikelyPersonTransfer, normalizeMerchant } from "../engine/merchants.js";
import { extractLast4, sanitizeBankText } from "../security/sanitize.js";
import { SCHEMA_SQL } from "./schema.js";

// Always classify funding by the parent payment, including split lines.
const cardFunding = ["description", "merchant_name"].map(field =>
  ["apple pay top up", "google pay top up", "card top up"].map(prefix =>
    `LOWER(REPLACE(TRIM(t.${field}), '-', ' ')) || ' ' LIKE '${prefix} %'`
  ).join(" OR ")
).join(" OR ");

export interface EntityRow {
  id: string;
  name: string;
  kind: "personal" | "business";
  color: string;
  country: string | null;
  currency: string | null;
  tax_id: string | null;
  notes: string | null;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface ConnectionRow {
  id: string;
  provider: string;
  bank_name: string;
  country: string;
  session_id: string | null;
  status: string;
  consent_valid_until: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  metadata_json: string | null;
  default_entity_id: string;
  created_at: string;
  updated_at: string;
}

export interface AccountRow {
  id: string;
  connection_id: string;
  entity_id: string;
  external_id: string;
  identification_hash: string | null;
  bank_name: string;
  alias: string;
  account_type: string;
  iban_last4: string | null;
  currency: string;
  balance: number;
  available_balance: number | null;
  balance_updated_at: string | null;
  is_primary: number;
  notes: string | null;
  include_in_net_worth: number;
  include_in_available_cash: number | null;
  hidden: number;
  created_at: string;
  updated_at: string;
}

export interface TransactionRow {
  id: string;
  account_id: string;
  external_id: string | null;
  booking_date: string;
  value_date: string | null;
  amount: number;
  currency: string;
  amount_base: number | null;
  base_currency: string;
  fx_rate: number | null;
  merchant_name: string | null;
  cleaned_merchant: string | null;
  merchant_key: string | null;
  description: string | null;
  status: string;
  category: string | null;
  notes: string | null;
  is_internal_transfer: number;
  transfer_pair_id: string | null;
  categorized_by: string | null;
  source: string;
  import_id: string | null;
  ob_deterministic_id: string | null;
  user_locked: number;
  is_person_transfer: number;
  is_one_off: number;
  created_at: string;
  updated_at: string;
}

export interface RuleRow {
  id: number;
  name: string;
  priority: number;
  enabled: number;
  match_merchant: string | null;
  match_description: string | null;
  match_account_id: string | null;
  match_direction: string;
  min_amount: number | null;
  max_amount: number | null;
  match_day_of_month: number | null;
  day_tolerance: number;
  allow_on_person_transfer: number;
  set_category: string | null;
  add_tags_json: string;
  set_internal_transfer: number | null;
  created_at: string;
  updated_at: string;
}

export interface EntitySettingsRow {
  entity_id: string;
  safety_buffer_amount: number;
  safety_buffer_currency: string;
  expected_payday_day: number | null;
  cash_wallet_enabled: number;
  last_briefing_at: string | null;
  updated_at: string;
}

export interface BudgetRow {
  id: number;
  name: string;
  target_type: string;
  target_value: string | null;
  monthly_limit: number;
  currency: string;
  alert_threshold_pct: number;
  entity_id: string | null;
  is_demo: number;
  enabled: number;
  created_at: string;
  updated_at: string;
}

export interface AgentTokenRow {
  id: string;
  name: string;
  token_prefix: string;
  token_hash: string;
  scope: "read_only" | "read_write";
  entity_scope: string | null;
  created_at: string;
  last_used_at: string | null;
  request_count: number;
  revoked_at: string | null;
}

export interface AgentAuditRow {
  id: number;
  token_id: string | null;
  token_name: string;
  transport: string;
  method: string;
  status: string;
  created_at: string;
}

export interface SubscriptionRow {
  id: string;
  entity_id: string;
  account_id: string | null;
  merchant_clean: string;
  merchant_key: string;
  amount_native: number;
  currency: string;
  cadence: "weekly" | "monthly" | "quarterly" | "yearly";
  status: "active" | "pending_confirmation" | "possibly_cancelled" | "ignored" | "trial";
  source: "detected" | "manual" | "trial";
  detection_reason: string | null;
  price_anchor_cents: number | null;
  first_seen_date: string | null;
  last_charge_date: string | null;
  next_expected_date: string | null;
  trial_end_date: string | null;
  trial_price_after: number | null;
  reminder_days_before: number | null;
  category: string | null;
  priority: "essential" | "important" | "nice_to_have" | null;
  user_note: string | null;
  last_reminded_for_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubscriptionTransactionRow {
  subscription_id: string;
  transaction_id: string;
  amount_native: number;
  charge_date: string;
}

export interface DebtRow {
  id: string;
  entity_id: string;
  lender: string;
  lender_key: string;
  debt_type: "loan" | "leasing" | "credit_card" | "bnpl" | "person";
  original_amount: number;
  balance_left: number;
  currency: string;
  interest_rate_apr: number;
  rate_type: "fixed" | "variable";
  monthly_payment: number | null;
  due_day: number | null;
  account_id: string | null;
  linked_liability_account_id: string | null;
  start_date: string | null;
  end_date: string | null;
  balance_as_of_date: string;
  status: "active" | "paid_off";
  priority: "essential" | "important" | "nice_to_have";
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface DebtPaymentRow {
  id: number;
  debt_id: string;
  transaction_id: string;
  payment_date: string;
  amount_tx_native: number;
  tx_currency: string;
  amount_debt_currency: number;
  fx_rate_used: number;
  principal_portion: number;
  interest_portion: number;
  balance_after: number;
  created_at: string;
}

export interface WishItemRow {
  id: string;
  entity_id: string;
  name: string;
  name_key: string;
  price: number;
  currency: string;
  priority: number;
  target_date: string | null;
  link: string | null;
  note: string | null;
  status: "saving" | "affordable" | "bought" | "cancelled";
  bought_transaction_id: string | null;
  bought_at: string | null;
  notified_affordable_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CategoryPriorityRow {
  entity_id: string;
  category_key: string;
  category_label: string;
  priority: "essential" | "important" | "nice_to_have";
  updated_at: string;
}

export interface WeeklyBriefingRow {
  id: string;
  entity_id: string;
  week_start: string;
  generated_at: string;
  delivered_at: string | null;
  payload_json: string;
}

export class BankDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private txDepth = 0;
  // Cache compiled SELECTs per connection only. Rows are read again on every call.
  private readonly reads = new Map<string, StatementSync>();
  private snapshot?: Map<string, unknown>;

  private static readonly SCHEMA_VERSION = 10;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      const dir = path.dirname(dbPath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      try {
        fs.chmodSync(dir, 0o700);
      } catch {
        // Ignore on filesystems without POSIX chmod (e.g. Windows)
      }
    }
    this.db = new DatabaseSync(dbPath);
    // Set busy_timeout BEFORE any DDL/WAL/migration so concurrent MCP/UI/launchd never fail immediately
    this.db.exec(`PRAGMA busy_timeout = 10000;`);
    this.db.exec(`PRAGMA foreign_keys = ON;`);
    this.db.exec(`PRAGMA journal_mode = WAL;`);
    this.db.exec(`PRAGMA synchronous = NORMAL;`);
    this.runMigrations();
    this.tightenFilePermissions();
  }

  private tightenFilePermissions(): void {
    if (this.dbPath === ":memory:") return;
    for (const file of [this.dbPath, `${this.dbPath}-wal`, `${this.dbPath}-shm`]) {
      try {
        if (fs.existsSync(file)) {
          fs.chmodSync(file, 0o600);
        }
      } catch {
        // Ignore on Windows
      }
    }
  }

  private hasColumn(table: string, column: string): boolean {
    const cols = this.all<{ name: string }>(`PRAGMA table_info(${table})`);
    return cols.some((c) => c.name === column);
  }

  private getUserVersion(): number {
    const row = this.get<{ user_version: number }>(`PRAGMA user_version`);
    return Number(row?.user_version ?? 0);
  }

  // v7 changes the derived merchant fields. A normal sync only revisits
  // recent dates, so refresh older imports here under the migration lock.
  private refreshImportedMerchants(): void {
    const rows = this.all<Pick<TransactionRow, "id" | "merchant_name" | "description" | "amount" |
      "cleaned_merchant" | "merchant_key" | "is_internal_transfer" | "is_person_transfer" | "user_locked"> &
      { subscription_id: string | null }>(
      `SELECT t.id, t.merchant_name, t.description, t.amount, t.cleaned_merchant, t.merchant_key,
              t.is_internal_transfer, t.is_person_transfer, t.user_locked, st.subscription_id
       FROM transactions t LEFT JOIN subscription_transactions st ON st.transaction_id=t.id
       WHERE t.merchant_key IS NULL OR (t.source IN ('open_banking','csv','pdf')
         AND (NULLIF(TRIM(t.merchant_name),'') IS NOT NULL OR NULLIF(TRIM(t.description),'') IS NOT NULL))`
    );
    const update = this.db.prepare(
      "UPDATE transactions SET cleaned_merchant=?, merchant_key=?, is_person_transfer=? WHERE id=?"
    );
    const plans = new Map<string, { previous: string; key: string; name: string }>();
    for (const r of rows) {
      const { cleanedMerchant, merchantKey } = normalizeMerchant(r.merchant_name, r.description);
      const person = r.user_locked || r.is_internal_transfer ? r.is_person_transfer :
        Number(isLikelyPersonTransfer({ merchantName: r.merchant_name, description: r.description, amount: r.amount }));
      if (r.cleaned_merchant === cleanedMerchant && r.merchant_key === merchantKey && r.is_person_transfer === person) continue;
      update.run(cleanedMerchant, merchantKey, person, r.id);
      if (r.subscription_id && r.merchant_key && merchantKey && !r.is_internal_transfer && !person) {
        plans.set(r.subscription_id, { previous: r.merchant_key, key: merchantKey, name: cleanedMerchant });
      }
    }

    // Keep renewals and ignores attached to the same detected plan. Don't
    // rename a plan when linked payments disagree or span different owners.
    for (const [id, plan] of plans) {
      this.run(
        `UPDATE subscriptions SET merchant_clean=?, merchant_key=?
         WHERE id=? AND source='detected' AND merchant_key=? AND NOT EXISTS (
           SELECT 1 FROM subscription_transactions st JOIN transactions t ON t.id=st.transaction_id
           JOIN accounts a ON a.id=t.account_id
           WHERE st.subscription_id=subscriptions.id AND (t.merchant_key IS NOT ? OR a.entity_id<>subscriptions.entity_id)
         )`,
        [sanitizeBankText(plan.name, 120) ?? plan.name.slice(0, 120), plan.key, id, plan.previous, plan.key]
      );
    }
  }

  private finishPlanningMigration(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS card_statements (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
        currency TEXT NOT NULL,
        amount_due REAL NOT NULL CHECK(amount_due >= 0),
        due_date TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS forecast_snapshots (
        entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
        base_currency TEXT NOT NULL,
        as_of_date TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        account_set TEXT NOT NULL,
        observed_base REAL NOT NULL,
        reserve_base REAL NOT NULL,
        predicted_7 REAL NOT NULL,
        predicted_30 REAL NOT NULL,
        baseline_7 REAL NOT NULL,
        baseline_30 REAL NOT NULL,
        needs_info INTEGER NOT NULL CHECK(needs_info IN (0,1)),
        PRIMARY KEY (entity_id, base_currency, as_of_date)
      );
    `);
    if (!this.hasColumn("card_statements", "payment_account_id")) {
      this.db.exec("ALTER TABLE card_statements ADD COLUMN payment_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL");
    }
    this.upgradeReadModel();
  }

  private upgradeReadModel(): void {
    // One row per split or a single unsplit row. This lets SQLite push filters
    // and page limits down to the transaction indexes without a UNION scan.
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_fx_freshness ON fx_rates(fetched_at, rate_date)
        WHERE source IN ('bnr', 'frankfurter');
      DROP VIEW IF EXISTS v_transaction_lines;
      CREATE VIEW v_transaction_lines AS
      SELECT t.id AS transaction_id, s.id AS split_id, t.account_id, t.booking_date, t.value_date,
             CASE WHEN s.id IS NULL THEN t.amount ELSE s.amount END AS amount, t.currency,
             CASE WHEN s.id IS NULL THEN t.amount_base ELSE s.amount_base END AS amount_base,
             t.base_currency, t.merchant_name, t.cleaned_merchant, t.merchant_key, t.description, t.status,
             CASE WHEN s.id IS NOT NULL THEN TRIM(s.category)
                  WHEN NULLIF(TRIM(t.category), '') IS NOT NULL THEN TRIM(t.category)
                  WHEN t.is_person_transfer = 1 AND t.is_internal_transfer = 0 THEN 'Transfers to people'
             END AS category,
             COALESCE(s.note, t.notes) AS notes, t.is_internal_transfer, t.is_person_transfer,
             t.user_locked, t.source, t.is_one_off,
             CASE WHEN t.source = 'cash_opening'
                    OR (t.amount > 0 AND (${cardFunding}))
                    OR LOWER(TRIM(COALESCE(s.category, t.category, ''))) IN ('cash received (non-income)', 'cash balance adjustment')
                  THEN 1 ELSE 0 END AS is_non_cashflow_inflow,
             s.id IS NOT NULL AS is_split
      FROM transactions t LEFT JOIN transaction_splits s ON s.transaction_id = t.id;
    `);
    this.db.exec(`PRAGMA user_version = ${BankDatabase.SCHEMA_VERSION}`);
  }

  private runMigrations(): void {
    const now = this.nowIso();

    // Fast path: skip all DDL/write locks once schema is already at SCHEMA_VERSION
    if (this.getUserVersion() < BankDatabase.SCHEMA_VERSION) {
      this.transaction(() => {
        // Re-check inside BEGIN IMMEDIATE write lock to prevent TOCTOU races across concurrent processes
        const current = this.getUserVersion();
        if (current >= BankDatabase.SCHEMA_VERSION) return;
        if (current >= 9) return this.upgradeReadModel();
        // Never replay the merchant backfill when only adding planning tables.
        if (current >= 7) return this.finishPlanningMigration();

        // Replace the v5 view inside the same migration transaction.
        this.db.exec("DROP VIEW IF EXISTS transfer_identity");
        this.db.exec(SCHEMA_SQL);

        // Ensure entity metadata columns exist on DBs created before country/currency/notes
        if (!this.hasColumn("entities", "country")) {
          this.db.exec(`ALTER TABLE entities ADD COLUMN country TEXT`);
        }
        if (!this.hasColumn("entities", "currency")) {
          this.db.exec(`ALTER TABLE entities ADD COLUMN currency TEXT`);
        }
        if (!this.hasColumn("entities", "notes")) {
          this.db.exec(`ALTER TABLE entities ADD COLUMN notes TEXT`);
        }

        // Ensure the default 'personal' entity always exists before backfilling FKs
        this.run(
          `INSERT OR IGNORE INTO entities (id, name, kind, color, country, currency, tax_id, notes, is_default, created_at, updated_at)
           VALUES ('personal', 'Personal', 'personal', '#71717A', NULL, NULL, NULL, NULL, 1, ?, ?)`,
          [now, now]
        );
        this.run(
          `UPDATE entities SET color = '#71717A' WHERE id = 'personal' AND color = '#1D4ED8'`
        );

        if (!this.hasColumn("connections", "default_entity_id")) {
          this.db.exec(
            `ALTER TABLE connections ADD COLUMN default_entity_id TEXT NOT NULL DEFAULT 'personal'`
          );
        }

        if (!this.hasColumn("accounts", "entity_id")) {
          this.db.exec(
            `ALTER TABLE accounts ADD COLUMN entity_id TEXT NOT NULL DEFAULT 'personal'`
          );
        }

        if (!this.hasColumn("accounts", "identification_hash")) {
          this.db.exec(
            `ALTER TABLE accounts ADD COLUMN identification_hash TEXT`
          );
        }

        if (!this.hasColumn("accounts", "is_primary")) {
          this.db.exec(
            `ALTER TABLE accounts ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0`
          );
        }

        if (!this.hasColumn("accounts", "notes")) {
          this.db.exec(`ALTER TABLE accounts ADD COLUMN notes TEXT`);
        }
        if (!this.hasColumn("accounts", "include_in_available_cash")) {
          this.db.exec(`ALTER TABLE accounts ADD COLUMN include_in_available_cash INTEGER`);
        }

        // Phase 1 truth-layer columns on transactions
        if (!this.hasColumn("transactions", "cleaned_merchant")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN cleaned_merchant TEXT`);
        }
        if (!this.hasColumn("transactions", "merchant_key")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN merchant_key TEXT`);
        }
        if (!this.hasColumn("transactions", "source")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN source TEXT NOT NULL DEFAULT 'open_banking'`);
        }
        if (!this.hasColumn("transactions", "import_id")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN import_id TEXT`);
        }
        if (!this.hasColumn("transactions", "ob_deterministic_id")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN ob_deterministic_id TEXT`);
        }
        if (!this.hasColumn("transactions", "user_locked")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN user_locked INTEGER NOT NULL DEFAULT 0`);
        }
        if (!this.hasColumn("transactions", "is_person_transfer")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN is_person_transfer INTEGER NOT NULL DEFAULT 0`);
        }
        if (!this.hasColumn("transactions", "is_one_off")) {
          this.db.exec(`ALTER TABLE transactions ADD COLUMN is_one_off INTEGER NOT NULL DEFAULT 0`);
        }

        // Phase 1 P2P rule guard columns on rules
        if (!this.hasColumn("rules", "match_day_of_month")) {
          this.db.exec(`ALTER TABLE rules ADD COLUMN match_day_of_month INTEGER`);
        }
        if (!this.hasColumn("rules", "day_tolerance")) {
          this.db.exec(`ALTER TABLE rules ADD COLUMN day_tolerance INTEGER NOT NULL DEFAULT 2`);
        }
        const hadAllowP2p = this.hasColumn("rules", "allow_on_person_transfer");
        if (!hadAllowP2p) {
          this.db.exec(`ALTER TABLE rules ADD COLUMN allow_on_person_transfer INTEGER NOT NULL DEFAULT 0`);
        }

        // Backfill allow_on_person_transfer for legacy starter P2P reference rules (Housing & Rent, Salary)
        this.run(
          `UPDATE rules
           SET allow_on_person_transfer = 1
           WHERE allow_on_person_transfer = 0
             AND name IN ('Housing & Rent', 'Salary & Consulting Income')
             AND match_merchant IS NULL
             AND match_description IS NOT NULL`
        );

        // Migrate legacy financial_alerts table if dedup_key had a global UNIQUE instead of UNIQUE(entity_id, dedup_key)
        const alertTblSql = this.get<{ sql: string }>(
          `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'financial_alerts'`
        )?.sql ?? "";
        if (alertTblSql && /dedup_key\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(alertTblSql)) {
          this.db.exec(`
            CREATE TABLE financial_alerts_v3 (
              id TEXT PRIMARY KEY,
              entity_id TEXT NOT NULL DEFAULT 'personal' REFERENCES entities(id) ON DELETE CASCADE,
              kind TEXT NOT NULL,
              severity TEXT NOT NULL DEFAULT 'info',
              title TEXT NOT NULL,
              message TEXT NOT NULL,
              related_type TEXT,
              related_id TEXT,
              dedup_key TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'open',
              metadata_json TEXT,
              created_at TEXT NOT NULL,
              resolved_at TEXT,
              UNIQUE (entity_id, dedup_key)
            );
            INSERT INTO financial_alerts_v3 (
              id, entity_id, kind, severity, title, message, related_type, related_id,
              dedup_key, status, metadata_json, created_at, resolved_at
            )
            SELECT id, entity_id, kind, severity, title, message, related_type, related_id,
                   dedup_key, status, metadata_json, created_at, resolved_at
            FROM financial_alerts;
            DROP TABLE financial_alerts;
            ALTER TABLE financial_alerts_v3 RENAME TO financial_alerts;
            CREATE INDEX IF NOT EXISTS idx_alerts_entity_status ON financial_alerts(entity_id, status, created_at DESC);
          `);
        }

        if (!this.hasColumn("budgets", "entity_id")) {
          this.db.exec(
            `ALTER TABLE budgets ADD COLUMN entity_id TEXT`
          );
        }

        if (!this.hasColumn("budgets", "is_demo")) {
          this.db.exec(
            `ALTER TABLE budgets ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0`
          );
        }

        // Migrate legacy budgets table with global UNIQUE(name) to per-entity uniqueness
        const budgetsMeta = this.get<{ sql: string }>(
          `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'budgets'`
        );
        if (budgetsMeta?.sql && /name\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(budgetsMeta.sql)) {
          this.db.exec(`
            CREATE TABLE budgets_v4 (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL,
              target_type TEXT NOT NULL,
              target_value TEXT,
              monthly_limit REAL NOT NULL,
              currency TEXT NOT NULL DEFAULT 'RON',
              alert_threshold_pct INTEGER NOT NULL DEFAULT 80,
              entity_id TEXT REFERENCES entities(id) ON DELETE SET NULL,
              is_demo INTEGER NOT NULL DEFAULT 0,
              enabled INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            INSERT INTO budgets_v4 (
              id, name, target_type, target_value, monthly_limit, currency,
              alert_threshold_pct, entity_id, is_demo, enabled, created_at, updated_at
            )
            SELECT
              id, name, target_type, target_value, monthly_limit, currency,
              alert_threshold_pct, entity_id, is_demo, enabled, created_at, updated_at
            FROM budgets;
            DROP TABLE budgets;
            ALTER TABLE budgets_v4 RENAME TO budgets;
          `);
        }

        this.db.exec(`
          UPDATE connections SET default_entity_id = 'personal' WHERE default_entity_id IS NULL OR default_entity_id = '';
          UPDATE accounts SET entity_id = 'personal' WHERE entity_id IS NULL OR entity_id = '';
          CREATE INDEX IF NOT EXISTS idx_accounts_entity ON accounts(entity_id);
          CREATE INDEX IF NOT EXISTS idx_accounts_ident_hash ON accounts(identification_hash);
          CREATE INDEX IF NOT EXISTS idx_budgets_entity ON budgets(entity_id);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_budgets_entity_name ON budgets(COALESCE(entity_id, ''), LOWER(name));
          CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_acct_ob_id
            ON transactions(account_id, ob_deterministic_id)
            WHERE ob_deterministic_id IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_tx_acct_ext_id
            ON transactions(account_id, external_id)
            WHERE external_id IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_tx_merchant_key ON transactions(merchant_key);
          CREATE INDEX IF NOT EXISTS idx_tx_person_transfer ON transactions(is_person_transfer);
          CREATE INDEX IF NOT EXISTS idx_tx_internal_date ON transactions(is_internal_transfer, booking_date DESC);
          UPDATE transactions SET source = 'csv' WHERE account_id LIKE 'csv:%' AND source = 'open_banking';
          UPDATE transactions SET user_locked = 1 WHERE categorized_by = 'manual' AND user_locked = 0;
        `);

        this.refreshImportedMerchants();

        // Before user_confirmed existed, only reactivation advanced a monthly
        // plan's reminder by multiple cycles without a new charge. Preserve
        // that choice when the original charge still backs the plan.
        this.db.exec(`
          UPDATE subscriptions SET detection_reason='user_confirmed'
          WHERE source='detected' AND status='active' AND cadence='monthly'
            AND detection_reason='monthly_recurring'
            AND julianday(next_expected_date) - julianday(last_charge_date) >= 56
            AND EXISTS (
              SELECT 1 FROM subscription_transactions st JOIN transactions t ON t.id=st.transaction_id
              JOIN accounts a ON a.id=t.account_id
              WHERE st.subscription_id=subscriptions.id AND st.charge_date=subscriptions.last_charge_date
                AND t.account_id=subscriptions.account_id AND a.entity_id=subscriptions.entity_id
                AND t.is_internal_transfer=0 AND t.status='booked'
            );
        `);

        // A legacy review client could confirm a scored plan without setting
        // the marker. With just two payments the score is at most 65 (below
        // auto-activation). A resolved alert alone is ambiguous for longer runs.
        this.db.exec(`
          UPDATE subscriptions SET detection_reason='user_confirmed'
          WHERE source='detected' AND status='active' AND cadence='monthly'
            AND detection_reason='scored_recurring'
            AND EXISTS (
              SELECT 1 FROM financial_alerts f
              WHERE f.entity_id=subscriptions.entity_id AND f.related_type='subscription'
                AND f.related_id=subscriptions.id AND f.dedup_key='sub:new:'||subscriptions.id
                AND f.kind='new_subscription' AND f.severity='action_required'
                AND f.status='resolved' AND julianday(f.resolved_at)>julianday(f.created_at)
            )
            AND EXISTS (
              SELECT 1 FROM subscription_transactions st JOIN transactions t ON t.id=st.transaction_id
              JOIN accounts a ON a.id=t.account_id
              WHERE st.subscription_id=subscriptions.id
              GROUP BY st.subscription_id
              HAVING COUNT(*)=2 AND MIN(st.charge_date)=subscriptions.first_seen_date
                AND MAX(st.charge_date)=subscriptions.last_charge_date
                AND SUM(t.account_id=subscriptions.account_id AND a.entity_id=subscriptions.entity_id
                  AND t.status='booked' AND t.amount<0 AND t.is_internal_transfer=0
                  AND t.merchant_key=subscriptions.merchant_key)=2
            );
        `);

        // Scrub legacy full IBANs from connections.metadata_json and backfill identification_hash
        const ebConns = this.all<{ id: string; metadata_json: string | null }>(
          `SELECT id, metadata_json FROM connections WHERE provider = 'enable_banking' AND metadata_json IS NOT NULL`
        );
        for (const conn of ebConns) {
          if (!conn.metadata_json) continue;
          try {
            const meta = JSON.parse(conn.metadata_json) as { accounts?: unknown[] };
            if (!Array.isArray(meta.accounts)) continue;
            let dirty = false;
            const scrubbed = meta.accounts.map((item) => {
              if (typeof item !== "object" || item === null) return item;
              const acc = item as Record<string, unknown>;
              const hasSensitive = "account_id" in acc || "all_account_ids" in acc || "name" in acc;
              if (!hasSensitive) return acc;
              dirty = true;
              const accountIdObj = (acc.account_id ?? {}) as {
                iban?: string;
                other?: { identification?: string };
              };
              const allIds = Array.isArray(acc.all_account_ids)
                ? (acc.all_account_ids as Array<{ identification?: string }>)
                : [];
              const rawIban =
                accountIdObj.iban ??
                accountIdObj.other?.identification ??
                allIds[0]?.identification ??
                null;
              const ibanLast4 =
                typeof acc.iban_last4 === "string"
                  ? acc.iban_last4
                  : extractLast4(rawIban);
              const identHash =
                typeof acc.identification_hash === "string" && acc.identification_hash.trim()
                  ? acc.identification_hash.trim()
                  : null;
              if (identHash && typeof acc.uid === "string") {
                this.run(
                  `UPDATE accounts SET identification_hash = COALESCE(identification_hash, ?) WHERE external_id = ?`,
                  [identHash, acc.uid]
                );
              }
              return {
                uid: typeof acc.uid === "string" ? acc.uid : undefined,
                identification_hash: identHash,
                iban_last4: ibanLast4,
                currency: typeof acc.currency === "string" ? acc.currency.toUpperCase() : undefined,
                cash_account_type: typeof acc.cash_account_type === "string" ? acc.cash_account_type : undefined,
                details: typeof acc.details === "string" ? sanitizeBankText(acc.details, 120) : undefined,
                product: typeof acc.product === "string" ? sanitizeBankText(acc.product, 120) : undefined,
              };
            });
            if (dirty) {
              this.run(
                `UPDATE connections SET metadata_json = ?, updated_at = ? WHERE id = ?`,
                [JSON.stringify({ accounts: scrubbed }), now, conn.id]
              );
            }
          } catch {
            // Ignore malformed legacy metadata
          }
        }

        this.finishPlanningMigration();
      });
    }

    // Recover any stale sync_runs stuck in 'running' for > 30 minutes (only acquire write lock if needed)
    const staleCutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const stale = `status = 'running' AND started_at < ? AND NOT EXISTS (
      SELECT 1 FROM sync_locks l WHERE l.connection_id = sync_runs.connection_id
        AND l.acquired_at <= sync_runs.started_at AND l.expires_at > ?
    )`;
    const hasStale = this.get<{ one: number }>(
      `SELECT 1 AS one FROM sync_runs WHERE ${stale} LIMIT 1`,
      [staleCutoff, now]
    );
    if (hasStale) {
      this.run(
        `UPDATE sync_runs
         SET status = 'error', finished_at = ?, error_message = COALESCE(error_message, 'Interrupted (stale running state recovered)')
         WHERE ${stale}`,
        [now, staleCutoff, now]
      );
    }
  }

  close(): void {
    this.reads.clear();
    this.db.close();
  }

  nowIso(): string {
    return new Date().toISOString();
  }

  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      const sp = `sp_${this.txDepth}`;
      this.db.exec(`SAVEPOINT ${sp}`);
      this.txDepth++;
      try {
        const result = fn();
        this.txDepth--;
        this.db.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (error) {
        this.txDepth--;
        try {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          this.db.exec(`RELEASE SAVEPOINT ${sp}`);
        } catch {
          // Preserve root error if SQLite already rolled back
        }
        throw error;
      }
    }

    this.db.exec("BEGIN IMMEDIATE");
    this.txDepth = 1;
    try {
      const result = fn();
      this.txDepth = 0;
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.txDepth = 0;
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Preserve root error if SQLite auto-rolled back
      }
      throw error;
    }
  }

  /** A synchronous multi-query read sees one WAL snapshot, even during a sync. */
  readSnapshot<T>(read: () => T): T {
    if (this.snapshot) return read();
    this.db.exec("SAVEPOINT bilan_read");
    this.snapshot = new Map();
    try {
      const result = read();
      this.db.exec("RELEASE bilan_read");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK TO bilan_read; RELEASE bilan_read");
      throw error;
    } finally {
      this.snapshot = undefined;
    }
  }

  /** Reuse pure subreports only inside the current synchronous read. */
  readOnce<T>(key: readonly (string | number | boolean | undefined)[], compute: () => T): T {
    if (!this.snapshot) return compute();
    const id = JSON.stringify(key);
    if (this.snapshot.has(id)) return this.snapshot.get(id) as T;
    const value = compute();
    this.snapshot.set(id, value);
    return value;
  }

  private prepareRead(sql: string): StatementSync {
    const cached = this.reads.get(sql);
    if (cached) return cached;
    const statement = this.db.prepare(sql);
    if (/^\s*(SELECT|WITH)\b/i.test(sql)) {
      // Filters and IN lists produce variable SQL. Bound memory in long-running gateways.
      if (this.reads.size >= 128) this.reads.delete(this.reads.keys().next().value!);
      this.reads.set(sql, statement);
    }
    return statement;
  }

  all<T>(sql: string, params: SQLInputValue[] = []): T[] {
    return this.prepareRead(sql).all(...params) as unknown as T[];
  }

  get<T>(sql: string, params: SQLInputValue[] = []): T | undefined {
    return this.prepareRead(sql).get(...params) as unknown as T | undefined;
  }

  run(sql: string, params: SQLInputValue[] = []): { changes: number; lastInsertRowid: number } {
    this.snapshot?.clear();
    const res = this.db.prepare(sql).run(...params);
    return {
      changes: Number(res.changes),
      lastInsertRowid: Number(res.lastInsertRowid),
    };
  }

  getTagsForTransactions(txIds: string[]): Map<string, string[]> {
    const map = new Map<string, string[]>();
    if (txIds.length === 0) return map;
    const BATCH = 500;
    for (let i = 0; i < txIds.length; i += BATCH) {
      const slice = txIds.slice(i, i + BATCH);
      const placeholders = slice.map(() => "?").join(",");
      const rows = this.all<{ transaction_id: string; tag: string }>(
        `SELECT transaction_id, tag FROM transaction_tags WHERE transaction_id IN (${placeholders}) ORDER BY tag`,
        slice
      );
      for (const row of rows) {
        const list = map.get(row.transaction_id) ?? [];
        list.push(row.tag);
        map.set(row.transaction_id, list);
      }
    }
    return map;
  }

  addTags(txId: string, tags: string[]): void {
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO transaction_tags (transaction_id, tag) VALUES (?, ?)`
    );
    for (const raw of tags) {
      const tag = raw.trim().toLowerCase();
      if (tag) stmt.run(txId, tag);
    }
  }

  replaceTags(txId: string, tags: string[]): void {
    this.run(`DELETE FROM transaction_tags WHERE transaction_id = ?`, [txId]);
    this.addTags(txId, tags);
  }
}
