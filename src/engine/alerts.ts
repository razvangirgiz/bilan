import crypto from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import type { BankDatabase } from "../db/database.js";
import { redactSensitivePatterns, sanitizeBankText } from "../security/sanitize.js";
import { buildEntityScope, DEFAULT_ENTITY_ID } from "./entities.js";

export type AlertKind =
  | "new_subscription"
  | "price_increase"
  | "trial_converted"
  | "renewal_reminder"
  | "duplicate_service"
  | "debt_missed_payment"
  | "debt_amount_changed"
  | "category_drift"
  | "income_drop"
  | "wish_affordable"
  | "import_balance_mismatch"
  | "import_needs_review";

export type AlertSeverity = "info" | "warning" | "action_required";
export type AlertStatus = "open" | "acknowledged" | "dismissed" | "resolved";

export interface FinancialAlertRow {
  id: string;
  entity_id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  message: string;
  related_type: string | null;
  related_id: string | null;
  dedup_key: string;
  status: AlertStatus;
  metadata_json: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface FinancialAlertInput {
  entityId?: string;
  kind: AlertKind;
  severity?: AlertSeverity;
  title: string;
  message: string;
  relatedType?: string | null;
  relatedId?: string | null;
  dedupKey: string;
  metadata?: Record<string, unknown> | null;
}

function redactMetadata(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSensitivePatterns(sanitizeBankText(value, 300)) ?? "";
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactMetadata(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactMetadata(v);
    }
    return out;
  }
  return value;
}

function safeParseJson(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function upsertFinancialAlert(
  db: BankDatabase,
  input: FinancialAlertInput
): FinancialAlertRow {
  const entityId = input.entityId ?? DEFAULT_ENTITY_ID;
  const now = db.nowIso();
  const title = redactSensitivePatterns(sanitizeBankText(input.title, 180)) ?? input.kind;
  const message = redactSensitivePatterns(sanitizeBankText(input.message, 600)) ?? title;
  const metaJson = input.metadata ? JSON.stringify(redactMetadata(input.metadata)) : null;
  const id = `alert_${crypto.randomBytes(6).toString("hex")}`;

  // Atomic entity-scoped upsert: preserves user 'acknowledged'/'dismissed', reopens auto-'resolved' alerts
  db.run(
    `INSERT INTO financial_alerts (
      id, entity_id, kind, severity, title, message, related_type, related_id,
      dedup_key, status, metadata_json, created_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, NULL)
    ON CONFLICT(entity_id, dedup_key) DO UPDATE SET
      title = excluded.title,
      message = excluded.message,
      severity = excluded.severity,
      related_type = COALESCE(excluded.related_type, financial_alerts.related_type),
      related_id = COALESCE(excluded.related_id, financial_alerts.related_id),
      metadata_json = COALESCE(excluded.metadata_json, financial_alerts.metadata_json),
      status = CASE WHEN financial_alerts.status = 'resolved' THEN 'open' ELSE financial_alerts.status END,
      resolved_at = CASE WHEN financial_alerts.status = 'resolved' THEN NULL ELSE financial_alerts.resolved_at END`,
    [
      id,
      entityId,
      input.kind,
      input.severity ?? "info",
      title,
      message,
      input.relatedType ?? null,
      input.relatedId ?? null,
      input.dedupKey,
      metaJson,
      now,
    ]
  );

  return db.get<FinancialAlertRow>(
    `SELECT * FROM financial_alerts WHERE entity_id = ? AND dedup_key = ?`,
    [entityId, input.dedupKey]
  )!;
}

/**
 * Auto-resolves an open alert by `dedup_key` once its underlying condition clears
 * (e.g. missed debt paid, yearly subscription confirmed, import mismatch cleared, drift recovered).
 * Uses status = 'resolved' so if the condition genuinely recurs later it can reopen cleanly,
 * whereas user 'acknowledged' / 'dismissed' stays suppressed.
 */
export function resolveAlertByDedupKey(
  db: BankDatabase,
  dedupKey: string,
  entityId?: string
): boolean {
  const now = db.nowIso();
  if (entityId) {
    const res = db.run(
      `UPDATE financial_alerts
       SET status = 'resolved', resolved_at = ?
       WHERE entity_id = ? AND dedup_key = ? AND status = 'open'`,
      [now, entityId, dedupKey]
    );
    return res.changes > 0;
  }
  const res = db.run(
    `UPDATE financial_alerts
     SET status = 'resolved', resolved_at = ?
     WHERE dedup_key = ? AND status = 'open'`,
    [now, dedupKey]
  );
  return res.changes > 0;
}

export function resolveAlertsByRelated(
  db: BankDatabase,
  relatedType: string,
  relatedId: string,
  kind?: AlertKind,
  entityId?: string
): number {
  const now = db.nowIso();
  const conds = [`related_type = ?`, `related_id = ?`, `status = 'open'`];
  const params: SQLInputValue[] = [now, relatedType, relatedId];
  if (kind) {
    conds.push(`kind = ?`);
    params.push(kind);
  }
  if (entityId) {
    conds.push(`entity_id = ?`);
    params.push(entityId);
  }
  return db.run(
    `UPDATE financial_alerts
     SET status = 'resolved', resolved_at = ?
     WHERE ${conds.join(" AND ")}`,
    params
  ).changes;
}

export function acknowledgeAlert(
  db: BankDatabase,
  alertId: string,
  status: "acknowledged" | "dismissed" = "acknowledged"
): FinancialAlertRow | null {
  const existing = db.get<FinancialAlertRow>(
    `SELECT * FROM financial_alerts WHERE id = ?`,
    [alertId]
  );
  if (!existing) return null;
  const now = db.nowIso();
  db.run(
    `UPDATE financial_alerts SET status = ?, resolved_at = ? WHERE id = ?`,
    [status, now, alertId]
  );
  return db.get<FinancialAlertRow>(`SELECT * FROM financial_alerts WHERE id = ?`, [alertId])!;
}

type AlertFilter = {
  entity?: string;
  status?: AlertStatus | "all";
  kind?: AlertKind;
  limit?: number;
};

export function listFinancialAlerts(db: BankDatabase, options: AlertFilter = {}) {
  return financialAlertPage(db, options).alerts;
}

export function financialAlertPage(db: BankDatabase, options: AlertFilter = {}) {
  const scope = buildEntityScope(db, options.entity);
  const conds: string[] = [];
  const params: SQLInputValue[] = [];

  if (scope.sql) {
    conds.push(scope.sql);
    params.push(...scope.params);
  }
  if (options.status && options.status !== "all") {
    conds.push(`fa.status = ?`);
    params.push(options.status);
  } else if (!options.status) {
    conds.push(`fa.status = 'open'`);
  }
  if (options.kind) {
    conds.push(`fa.kind = ?`);
    params.push(options.kind);
  }

  // Exclude alerts referencing hidden accounts, transactions, subscriptions, or debts linked to hidden accounts
  conds.push(
    `NOT (fa.related_type = 'account' AND EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = fa.related_id AND ha.hidden = 1))`
  );
  conds.push(
    `NOT (fa.related_type = 'transaction' AND EXISTS (SELECT 1 FROM transactions ht JOIN accounts ha ON ha.id = ht.account_id WHERE ht.id = fa.related_id AND ha.hidden = 1))`
  );
  conds.push(
    `NOT (fa.related_type = 'subscription' AND EXISTS (SELECT 1 FROM subscriptions hs JOIN accounts ha ON ha.id = hs.account_id WHERE hs.id = fa.related_id AND ha.hidden = 1))`
  );
  conds.push(
    `NOT (fa.related_type = 'debt' AND EXISTS (
      SELECT 1 FROM debts hd
      LEFT JOIN accounts ha1 ON ha1.id = hd.account_id
      LEFT JOIN accounts ha2 ON ha2.id = hd.linked_liability_account_id
      WHERE hd.id = fa.related_id AND (ha1.hidden = 1 OR ha2.hidden = 1)
    ))`
  );

  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  const rows = db.all<FinancialAlertRow & { entity_name: string; total: number }>(
    `SELECT fa.*, e.name AS entity_name, COUNT(*) OVER () AS total
     FROM financial_alerts fa
     JOIN entities e ON e.id = fa.entity_id
     ${where}
     ORDER BY
       CASE fa.severity WHEN 'action_required' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END ASC,
       fa.created_at DESC
     LIMIT ?`,
    [...params, limit]
  );

  const alerts = rows.map((r) => ({
    id: r.id,
    entityId: r.entity_id,
    entityName: r.entity_name,
    kind: r.kind,
    severity: r.severity,
    title: r.title,
    message: r.message,
    relatedType: r.related_type,
    relatedId: r.related_id,
    status: r.status,
    metadata: safeParseJson(r.metadata_json),
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  }));
  return { total: rows[0]?.total ?? 0, alerts };
}
