export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'business',
  color TEXT NOT NULL DEFAULT '#71717A',
  country TEXT,
  currency TEXT,
  tax_id TEXT,
  notes TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  country TEXT NOT NULL,
  session_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  consent_valid_until TEXT,
  last_synced_at TEXT,
  last_error TEXT,
  metadata_json TEXT,
  default_entity_id TEXT NOT NULL DEFAULT 'personal',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL DEFAULT 'personal' REFERENCES entities(id),
  external_id TEXT NOT NULL,
  identification_hash TEXT,
  bank_name TEXT NOT NULL,
  alias TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'checking',
  iban_last4 TEXT,
  currency TEXT NOT NULL,
  balance REAL NOT NULL DEFAULT 0,
  available_balance REAL,
  balance_updated_at TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  include_in_net_worth INTEGER NOT NULL DEFAULT 1,
  include_in_available_cash INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  external_id TEXT,
  booking_date TEXT NOT NULL,
  value_date TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  amount_base REAL,
  base_currency TEXT NOT NULL DEFAULT 'RON',
  fx_rate REAL,
  merchant_name TEXT,
  cleaned_merchant TEXT,
  merchant_key TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'booked',
  category TEXT,
  notes TEXT,
  is_internal_transfer INTEGER NOT NULL DEFAULT 0,
  transfer_pair_id TEXT,
  categorized_by TEXT,
  source TEXT NOT NULL DEFAULT 'open_banking',
  import_id TEXT,
  ob_deterministic_id TEXT,
  user_locked INTEGER NOT NULL DEFAULT 0,
  is_person_transfer INTEGER NOT NULL DEFAULT 0,
  is_one_off INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connected_iban (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS connected_iban_lookup ON connected_iban(fingerprint);
CREATE TABLE IF NOT EXISTS transfer_parties (
  tx TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  bank TEXT, last4 TEXT, fingerprint TEXT, conflict INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS transfer_party_lookup ON transfer_parties(fingerprint);
CREATE TABLE IF NOT EXISTS own_destinations (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  label TEXT NOT NULL,
  last4 TEXT NOT NULL,
  bank TEXT,
  UNIQUE(entity_id, fingerprint)
);
CREATE TABLE IF NOT EXISTS single_destinations (
  tx TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  label TEXT NOT NULL
);

-- A connected account in another entity overrules any older shortcut.
-- Never expose the other entity's name, key or account details.
CREATE VIEW IF NOT EXISTS transfer_identity AS
WITH identity_evidence AS (
  SELECT t.id AS tx, a.entity_id, a.id AS source_id, p.bank, p.last4, p.fingerprint, p.conflict,
         EXISTS (SELECT 1 FROM connected_iban k JOIN accounts b ON b.id=k.account_id
                 WHERE k.fingerprint=p.fingerprint AND b.entity_id<>a.entity_id) AS cross_entity
  FROM transactions t JOIN accounts a ON a.id=t.account_id
  LEFT JOIN transfer_parties p ON p.tx=t.id
  WHERE p.tx IS NOT NULL OR EXISTS (SELECT 1 FROM single_destinations s
    WHERE s.tx=t.id AND s.entity_id=a.entity_id)
)
SELECT p.tx, p.entity_id, o.id AS registration_id, p.bank, p.last4, p.fingerprint,
       p.conflict, p.cross_entity, COALESCE(s.label, o.label) AS label,
       CASE WHEN p.cross_entity THEN NULL
            WHEN s.tx IS NOT NULL THEN 'confirmed_once'
            WHEN o.id IS NOT NULL THEN 'confirmed_account'
            WHEN EXISTS (SELECT 1 FROM connected_iban k JOIN accounts b ON b.id=k.account_id
                WHERE k.fingerprint=p.fingerprint AND b.hidden=0 AND b.entity_id=p.entity_id AND b.id<>p.source_id)
              THEN 'connected'
            ELSE NULL END AS ownership
FROM identity_evidence p
LEFT JOIN single_destinations s ON s.tx=p.tx AND s.entity_id=p.entity_id AND NOT p.cross_entity
LEFT JOIN own_destinations o ON o.entity_id=p.entity_id AND o.fingerprint=p.fingerprint AND NOT p.cross_entity;

CREATE TABLE IF NOT EXISTS transaction_splits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (length(trim(category)) > 0),
  amount REAL NOT NULL CHECK (amount != 0),
  amount_base REAL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transaction_tags (
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (transaction_id, tag)
);

CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1,
  match_merchant TEXT,
  match_description TEXT,
  match_account_id TEXT,
  match_direction TEXT NOT NULL DEFAULT 'any',
  min_amount REAL,
  max_amount REAL,
  match_day_of_month INTEGER,
  day_tolerance INTEGER NOT NULL DEFAULT 2,
  allow_on_person_transfer INTEGER NOT NULL DEFAULT 0,
  set_category TEXT,
  add_tags_json TEXT NOT NULL DEFAULT '[]',
  set_internal_transfer INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budgets (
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_budgets_entity_name
  ON budgets(COALESCE(entity_id, ''), LOWER(name));

CREATE TABLE IF NOT EXISTS fx_rates (
  rate_date TEXT NOT NULL,
  from_currency TEXT NOT NULL,
  to_currency TEXT NOT NULL,
  rate REAL NOT NULL CHECK (rate > 0),
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (rate_date, from_currency, to_currency)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connection_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  accounts_synced INTEGER NOT NULL DEFAULT 0,
  transactions_added INTEGER NOT NULL DEFAULT 0,
  transactions_updated INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS sync_locks (
  connection_id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL DEFAULT 'read_only',
  entity_scope TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  request_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS agent_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_id TEXT,
  token_name TEXT NOT NULL,
  transport TEXT NOT NULL,
  method TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entity_settings (
  entity_id TEXT PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
  safety_buffer_amount REAL NOT NULL DEFAULT 0,
  safety_buffer_currency TEXT NOT NULL DEFAULT 'RON',
  expected_payday_day INTEGER,
  cash_wallet_enabled INTEGER NOT NULL DEFAULT 0,
  last_briefing_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS financial_alerts (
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

CREATE TABLE IF NOT EXISTS statement_imports (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_format TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  opening_balance REAL,
  closing_balance REAL,
  statement_sum REAL,
  stored_delta REAL,
  reconciliation_diff REAL,
  reconciliation_status TEXT NOT NULL DEFAULT 'not_checked',
  matched_tx_ids_json TEXT NOT NULL DEFAULT '[]',
  rows_total INTEGER NOT NULL DEFAULT 0,
  rows_new INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  rows_needs_review INTEGER NOT NULL DEFAULT 0,
  rows_other_currency_skipped INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS import_review_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id TEXT NOT NULL REFERENCES statement_imports(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  booking_date TEXT NOT NULL,
  value_date TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  merchant_name TEXT,
  description TEXT,
  external_id TEXT,
  candidate_tx_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
  match_reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  resolved_tx_id TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL DEFAULT 'personal' REFERENCES entities(id),
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  merchant_clean TEXT NOT NULL,
  merchant_key TEXT NOT NULL,
  amount_native REAL NOT NULL CHECK (amount_native > 0),
  currency TEXT NOT NULL,
  cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'monthly', 'quarterly', 'yearly')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_confirmation', 'possibly_cancelled', 'ignored', 'trial')),
  source TEXT NOT NULL DEFAULT 'detected' CHECK (source IN ('detected', 'manual', 'trial')),
  detection_reason TEXT,
  price_anchor_cents INTEGER,
  first_seen_date TEXT,
  last_charge_date TEXT,
  next_expected_date TEXT,
  trial_end_date TEXT,
  trial_price_after REAL,
  reminder_days_before INTEGER,
  category TEXT,
  priority TEXT,
  user_note TEXT,
  last_reminded_for_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_transactions (
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount_native REAL NOT NULL,
  charge_date TEXT NOT NULL,
  PRIMARY KEY (subscription_id, transaction_id)
);

CREATE TABLE IF NOT EXISTS debts (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL DEFAULT 'personal' REFERENCES entities(id),
  lender TEXT NOT NULL,
  lender_key TEXT NOT NULL,
  debt_type TEXT NOT NULL,
  original_amount REAL NOT NULL,
  balance_left REAL NOT NULL,
  currency TEXT NOT NULL,
  interest_rate_apr REAL NOT NULL DEFAULT 0,
  rate_type TEXT NOT NULL DEFAULT 'fixed',
  monthly_payment REAL,
  due_day INTEGER,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  linked_liability_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  start_date TEXT,
  end_date TEXT,
  balance_as_of_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  priority TEXT NOT NULL DEFAULT 'essential',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS debt_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  debt_id TEXT NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  payment_date TEXT NOT NULL,
  amount_tx_native REAL NOT NULL,
  tx_currency TEXT NOT NULL,
  amount_debt_currency REAL NOT NULL,
  fx_rate_used REAL NOT NULL DEFAULT 1,
  principal_portion REAL NOT NULL,
  interest_portion REAL NOT NULL,
  balance_after REAL NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wish_items (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL DEFAULT 'personal' REFERENCES entities(id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  name_key TEXT NOT NULL,
  price REAL NOT NULL CHECK (price > 0),
  currency TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  target_date TEXT,
  link TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'saving' CHECK (status IN ('saving', 'affordable', 'bought', 'cancelled')),
  bought_transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
  bought_at TEXT,
  notified_affordable_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS category_priorities (
  entity_id TEXT NOT NULL DEFAULT 'personal' REFERENCES entities(id) ON DELETE CASCADE,
  category_key TEXT NOT NULL,
  category_label TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('essential', 'important', 'nice_to_have')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, category_key)
);

CREATE TABLE IF NOT EXISTS weekly_briefings (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL DEFAULT 'all',
  week_start TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  delivered_at TEXT,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_accounts_connection ON accounts(connection_id);
CREATE INDEX IF NOT EXISTS idx_tx_booking_date ON transactions(booking_date DESC);
CREATE INDEX IF NOT EXISTS idx_tx_account_date ON transactions(account_id, booking_date DESC);
CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category);
CREATE INDEX IF NOT EXISTS idx_tx_internal ON transactions(is_internal_transfer);
CREATE INDEX IF NOT EXISTS idx_tx_internal_date ON transactions(is_internal_transfer, booking_date DESC);
CREATE INDEX IF NOT EXISTS idx_tx_tags_tag ON transaction_tags(tag);
CREATE INDEX IF NOT EXISTS idx_tx_splits_tx_cat ON transaction_splits(transaction_id, category);
CREATE INDEX IF NOT EXISTS idx_tx_splits_cat ON transaction_splits(category);
CREATE INDEX IF NOT EXISTS idx_fx_lookup ON fx_rates(from_currency, to_currency, rate_date DESC);
CREATE INDEX IF NOT EXISTS idx_agent_audit_created ON agent_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_entity_status ON financial_alerts(entity_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stmt_imports_acct_hash_done
  ON statement_imports(account_id, file_hash)
  WHERE status = 'completed';
CREATE INDEX IF NOT EXISTS idx_import_review_status ON import_review_queue(status, account_id);
CREATE INDEX IF NOT EXISTS idx_subs_entity_status ON subscriptions(entity_id, status);
CREATE INDEX IF NOT EXISTS idx_subs_merchant_key ON subscriptions(merchant_key, currency);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_tx_unique_tx ON subscription_transactions(transaction_id);
CREATE INDEX IF NOT EXISTS idx_debts_entity_status ON debts(entity_id, status);
CREATE INDEX IF NOT EXISTS idx_debt_payments_debt ON debt_payments(debt_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_wish_entity_status ON wish_items(entity_id, status, priority ASC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_weekly_briefing_scope_week
  ON weekly_briefings(entity_id, week_start);
`;
