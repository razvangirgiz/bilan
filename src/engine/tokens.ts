import crypto from "node:crypto";
import type { AgentAuditRow, AgentTokenRow, BankDatabase } from "../db/database.js";
import { buildEntityScope } from "./entities.js";

export type AgentTokenScope = "read_only" | "read_write";

export interface AgentTokenSummary {
  id: string;
  name: string;
  tokenPrefix: string;
  scope: AgentTokenScope;
  entityScope: string | null;
  entityLabel: string;
  createdAt: string;
  lastUsedAt: string | null;
  requestCount: number;
  revokedAt: string | null;
  active: boolean;
}

export interface VerifiedAgentToken {
  id: string;
  name: string;
  scope: AgentTokenScope;
  entityScope: string | null;
}

const TOKEN_PREFIX_TAG = "bilan_sk_";
const MAX_AUDIT_ROWS = 500;

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

function toSummary(db: BankDatabase, row: AgentTokenRow): AgentTokenSummary {
  let entityLabel = "All entities";
  if (row.entity_scope) {
    try {
      entityLabel = buildEntityScope(db, row.entity_scope).label;
    } catch {
      entityLabel = row.entity_scope;
    }
  }
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    scope: row.scope === "read_write" ? "read_write" : "read_only",
    entityScope: row.entity_scope ?? null,
    entityLabel,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at ?? null,
    requestCount: row.request_count,
    revokedAt: row.revoked_at ?? null,
    active: row.revoked_at === null,
  };
}

/**
 * Generates a high-entropy Bearer API key (`bilan_sk_...`) for an external or cloud AI agent
 * (Hark, Grokbot, ChatGPT, Claude web, n8n, custom apps).
 * Stores ONLY the SHA-256 hash in SQLite; plaintext is returned once to the caller.
 */
export function createAgentToken(
  db: BankDatabase,
  input: {
    name: string;
    scope?: AgentTokenScope;
    entityScope?: string | null;
  }
): { token: AgentTokenSummary; plaintext: string } {
  const cleanName = input.name.trim().slice(0, 60);
  if (!cleanName) {
    throw new Error("Agent token name is required (e.g. 'Hark', 'Grokbot', 'ChatGPT').");
  }

  const scope: AgentTokenScope =
    input.scope === "read_write" ? "read_write" : "read_only";

  let normalizedEntityScope: string | null = null;
  const rawEntity = input.entityScope?.trim();
  if (rawEntity && rawEntity.toLowerCase() !== "all") {
    const resolved = buildEntityScope(db, rawEntity);
    normalizedEntityScope = resolved.filter;
  }

  const id = `tok_${crypto.randomBytes(8).toString("hex")}`;
  const plaintext = `${TOKEN_PREFIX_TAG}${crypto.randomBytes(24).toString("base64url")}`;
  const tokenHash = sha256Hex(plaintext);
  const tokenPrefix = `${plaintext.slice(0, 15)}...`;
  const now = db.nowIso();

  db.run(
    `INSERT INTO agent_tokens (
      id, name, token_prefix, token_hash, scope, entity_scope, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, cleanName, tokenPrefix, tokenHash, scope, normalizedEntityScope, now]
  );

  const row = db.get<AgentTokenRow>(`SELECT * FROM agent_tokens WHERE id = ?`, [id])!;
  return {
    token: toSummary(db, row),
    plaintext,
  };
}

/**
 * Verifies a Bearer/X-API-Key token using SHA-256 + constant-time comparison,
 * updating usage stats on match. Returns `null` if invalid or revoked.
 */
export function verifyAgentToken(
  db: BankDatabase,
  rawSecret: string | null | undefined
): VerifiedAgentToken | null {
  if (!rawSecret) return null;
  const trimmed = rawSecret.trim();
  if (!trimmed.startsWith(TOKEN_PREFIX_TAG) || trimmed.length < 24 || trimmed.length > 160) {
    return null;
  }

  const candidateHash = sha256Hex(trimmed);
  const row = db.get<AgentTokenRow>(
    `SELECT * FROM agent_tokens WHERE token_hash = ? AND revoked_at IS NULL LIMIT 1`,
    [candidateHash]
  );
  if (!row) return null;

  const a = Buffer.from(row.token_hash, "hex");
  const b = Buffer.from(candidateHash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  const now = db.nowIso();
  try {
    db.run(
      `UPDATE agent_tokens
       SET last_used_at = ?, request_count = request_count + 1
       WHERE id = ?`,
      [now, row.id]
    );
  } catch {
    // Non-fatal stats update
  }

  return {
    id: row.id,
    name: row.name,
    scope: row.scope === "read_write" ? "read_write" : "read_only",
    entityScope: row.entity_scope ?? null,
  };
}

export function listAgentTokens(db: BankDatabase): AgentTokenSummary[] {
  const rows = db.all<AgentTokenRow>(
    `SELECT * FROM agent_tokens ORDER BY revoked_at IS NOT NULL ASC, created_at DESC`
  );
  return rows.map((r) => toSummary(db, r));
}

export function revokeAgentToken(
  db: BankDatabase,
  id: string,
  hardDelete = false
): boolean {
  const cleanId = id.trim();
  if (!cleanId) return false;
  if (hardDelete) {
    return db.run(`DELETE FROM agent_tokens WHERE id = ?`, [cleanId]).changes > 0;
  }
  const existing = db.get<AgentTokenRow>(
    `SELECT * FROM agent_tokens WHERE id = ?`,
    [cleanId]
  );
  if (!existing) return false;
  if (existing.revoked_at) {
    // Second revoke permanently removes the revoked entry from the list
    return db.run(`DELETE FROM agent_tokens WHERE id = ?`, [cleanId]).changes > 0;
  }
  const now = db.nowIso();
  return (
    db.run(`UPDATE agent_tokens SET revoked_at = ? WHERE id = ?`, [now, cleanId])
      .changes > 0
  );
}

export function recordAgentAudit(
  db: BankDatabase,
  entry: {
    tokenId: string | null;
    tokenName: string;
    transport: string;
    method: string;
    status: "ok" | "error" | "denied";
  }
): void {
  try {
    const now = db.nowIso();
    db.run(
      `INSERT INTO agent_audit_log (token_id, token_name, transport, method, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        entry.tokenId,
        entry.tokenName.slice(0, 60),
        entry.transport.slice(0, 24),
        entry.method.slice(0, 80),
        entry.status,
        now,
      ]
    );
    // Keep audit log bounded
    db.run(
      `DELETE FROM agent_audit_log
       WHERE id NOT IN (SELECT id FROM agent_audit_log ORDER BY id DESC LIMIT ?)`,
      [MAX_AUDIT_ROWS]
    );
  } catch {
    // Non-fatal audit failure
  }
}

export function listAgentAuditLog(
  db: BankDatabase,
  limit = 25
): Array<{
  id: number;
  tokenId: string | null;
  tokenName: string;
  transport: string;
  method: string;
  status: string;
  createdAt: string;
}> {
  const clamped = Math.min(Math.max(limit, 1), 100);
  const rows = db.all<AgentAuditRow>(
    `SELECT * FROM agent_audit_log ORDER BY id DESC LIMIT ?`,
    [clamped]
  );
  return rows.map((r) => ({
    id: r.id,
    tokenId: r.token_id,
    tokenName: r.token_name,
    transport: r.transport,
    method: r.method,
    status: r.status,
    createdAt: r.created_at,
  }));
}
