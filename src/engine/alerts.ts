import crypto from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import type { BankDatabase } from "../db/database.js";
import { sanitizeBankText } from "../security/sanitize.js";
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
export type AlertStatus = "open" | "acknowledged" | "dismissed";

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

export function upsertFinancialAlert(
  db: BankDatabase,
  input: FinancialAlertInput
): FinancialAlertRow {
  const existing = db.get<FinancialAlertRow>(
    `SELECT * FROM financial_alerts WHERE dedup_key = ?`,
    [input.dedupKey]
  );

  const now = db.nowIso();
  const title = sanitizeBankText(input.title, 180) ?? input.kind;
  const message = sanitizeBankText(input.message, 600) ?? title;
  const metaJson = input.metadata ? JSON.stringify(input.metadata) : null;

  if (existing) {
    // Keep acknowledged/dismissed status so recurring syncs never re-spam dismissed alerts
    db.run(
      `UPDATE financial_alerts
       SET title = ?, message = ?, severity = ?, metadata_json = COALESCE(?, metadata_json)
       WHERE id = ?`,
      [title, message, input.severity ?? existing.severity, metaJson, existing.id]
    );
    return db.get<FinancialAlertRow>(`SELECT * FROM financial_alerts WHERE id = ?`, [existing.id])!;
  }

  const id = `alert_${crypto.randomBytes(6).toString("hex")}`;
  db.run(
    `INSERT INTO financial_alerts (
      id, entity_id, kind, severity, title, message, related_type, related_id,
      dedup_key, status, metadata_json, created_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, NULL)`,
    [
      id,
      input.entityId ?? DEFAULT_ENTITY_ID,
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

  return db.get<FinancialAlertRow>(`SELECT * FROM financial_alerts WHERE id = ?`, [id])!;
}

/**
 * Auto-resolves an open alert by `dedup_key` once its underlying condition clears
 * (e.g. missed debt paid, yearly subscription confirmed, import mismatch cleared, drift recovered).
 */
export function resolveAlertByDedupKey(db: BankDatabase, dedupKey: string): boolean {
  const now = db.nowIso();
  const res = db.run(
    `UPDATE financial_alerts
     SET status = 'acknowledged', resolved_at = ?
     WHERE dedup_key = ? AND status = 'open'`,
    [now, dedupKey]
  );
  return res.changes > 0;
}

export function resolveAlertsByRelated(
  db: BankDatabase,
  relatedType: string,
  relatedId: string,
  kind?: AlertKind
): number {
  const now = db.nowIso();
  if (kind) {
    return db.run(
      `UPDATE financial_alerts
       SET status = 'acknowledged', resolved_at = ?
       WHERE related_type = ? AND related_id = ? AND kind = ? AND status = 'open'`,
      [now, relatedType, relatedId, kind]
    ).changes;
  }
  return db.run(
    `UPDATE financial_alerts
     SET status = 'acknowledged', resolved_at = ?
     WHERE related_type = ? AND related_id = ? AND status = 'open'`,
    [now, relatedType, relatedId]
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

export function listFinancialAlerts(
  db: BankDatabase,
  options: {
    entity?: string;
    status?: AlertStatus | "all";
    kind?: AlertKind;
    limit?: number;
  } = {}
) {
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

  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  const rows = db.all<FinancialAlertRow & { entity_name: string }>(
    `SELECT fa.*, e.name AS entity_name
     FROM financial_alerts fa
     JOIN entities e ON e.id = fa.entity_id
     ${where}
     ORDER BY
       CASE fa.severity WHEN 'action_required' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END ASC,
       fa.created_at DESC
     LIMIT ?`,
    [...params, limit]
  );

  return rows.map((r) => ({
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
    metadata: r.metadata_json ? (JSON.parse(r.metadata_json) as Record<string, unknown>) : null,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  }));
}
