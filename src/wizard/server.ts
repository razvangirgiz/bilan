import { manageDestinations, type DestinationAction } from "../engine/destinations.js";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import QRCode from "qrcode";
import { parseCallbackInput } from "../cli/auth-callback.js";
import { DEFAULT_REDIRECT_URI, loadConfig, parseDotEnv, type AppConfig } from "../config.js";
import { BankDatabase, type AccountRow, type ConnectionRow } from "../db/database.js";
import { listFinancialAlerts } from "../engine/alerts.js";
import {
  detectRecurringExpenses,
  getCashflowReport,
  getEntityPeriodBreakdown,
  getMoneyFlowReport,
  getOverview,
  listKnownCategories,
  queryTransactions,
  type TransactionFilter,
} from "../engine/analytics.js";
import { cashflowForecast } from "../engine/forecast.js";
import { getLatestWeeklyBriefing } from "../engine/briefing.js";
import { deleteBudget, evaluateBudgets, upsertBudget } from "../engine/budgets.js";
import {
  addDebt,
  deleteDebt,
  getMonthlyOutgoings,
  listDebts,
  updateDebt,
  updateDebtBalance,
  type DebtPriority,
  type DebtRateType,
  type DebtType,
} from "../engine/debts.js";
import {
  assignAccountEntity,
  assignConnectionEntity,
  buildAgentContextSummary,
  createEntity,
  deleteEntity,
  listEntities,
  resolveEntity,
  updateEntity,
} from "../engine/entities.js";
import { formatReportMarkdown, formatTransactionsCsv } from "../engine/export.js";
import { listUnmarkedTransfers, markTransaction } from "../engine/marking.js";
import { getSpendingPatterns } from "../engine/patterns.js";
import { countUncategorized } from "../engine/uncategorized.js";
import {
  applyRules,
  createRule,
  deleteRule,
  listRules,
  tagTransactions,
} from "../engine/rules.js";
import { listImportReviews, resolveImportReview } from "../engine/statement-import.js";
import {
  addTrial,
  getSubscriptionTotal,
  listRenewals,
  listSubscriptions,
  reviewSubscription,
  setSubscriptionReminder,
  type SubscriptionStatus,
} from "../engine/subscriptions.js";
import { getSurvivalView, setExpensePriority } from "../engine/survival.js";
import {
  createAgentToken,
  listAgentAuditLog,
  listAgentTokens,
  revokeAgentToken,
  type AgentTokenScope,
} from "../engine/tokens.js";
import {
  addWish,
  canAfford,
  configurePlanning,
  evaluateWishlist,
  updateWish,
} from "../engine/wishlist.js";
import { McpHttpGateway } from "../gateway/mcp-http.js";
import { CloudflareTunnelManager } from "../gateway/tunnel.js";
import { detectInternalTransfers } from "../engine/transfers.js";
import { ACCOUNT_TYPES, type AccountType } from "../providers/types.js";
import { PdfStatementError } from "../providers/pdf-import.js";
import type { EnableBankingAppInfo } from "../providers/enable-banking.js";
import { createBankMcpContext, type BankMcpContext } from "../server.js";
import {
  disableAutoSync,
  enableAutoSync,
  getAutoSyncStatus,
  listRecentSyncRuns,
  normalizePreset,
} from "../setup/autosync.js";
import {
  detectMcpClients,
  installMcpClient,
  resolveServerLaunchSpec,
  uninstallMcpClient,
  type SupportedClientId,
} from "../setup/clients.js";
import {
  assertValidAppId,
  assertValidCurrencyCode,
  assertValidRedirectUri,
  savePrivateKeyPem,
  updateEnvFile,
} from "../setup/env-writer.js";
import { ensureLocalhostTlsCert } from "../setup/local-tls.js";
import {
  formatLocalDate,
  formatLocalMonth,
  isValidIsoDate,
  isValidYearMonth,
} from "../utils/dates.js";
import { renderWizardHtml } from "./ui.js";
import { takeRelaySlot } from "./relay.js";

interface PendingWizardAuth {
  state: string;
  bankName: string;
  country: string;
  validUntil: string;
  defaultEntityId?: string;
  createdAt: number;
}

interface CompletedWizardAuth {
  status: "success" | "error";
  bankName?: string;
  accountsSynced?: number;
  transactionsAdded?: number;
  error?: string;
  completedAt: number;
}

export interface WizardServerOptions {
  port?: number;
  homeDir?: string;
  dbPath?: string;
  allowNetworkFx?: boolean;
  enableHttpsCallback?: boolean;
  enableGateway?: boolean;
  gatewayPort?: number;
  autosyncUserHome?: string;
  skipLaunchctl?: boolean;
}

const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB default
const MAX_STATEMENT_BODY_BYTES = 20 * 1024 * 1024; // 20 MB (supports base64-encoded 15 MB PDF statements)
const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_LOGO_CACHE_FILES = 200;
const APP_INFO_CACHE_TTL_MS = 5 * 60 * 1000;
const AUTH_TTL_MS = 15 * 60 * 1000;
const RELAY_POLL_MS = 2000;
const RELAY_WATCH_MS = 10 * 60 * 1000;
const MAX_COMPLETED_AUTHS = 100;
const MAX_EXPORT_ROWS = 25_000;

const GENERIC_AUTO_RULE_TOKENS = new Set([
  "pos",
  "bt",
  "ing",
  "bcr",
  "brd",
  "card",
  "plata",
  "transfer",
  "payment",
  "comision",
  "fee",
  "bank",
  "banca",
  "revolut",
  "wise",
  "monzo",
  "srl",
  "ltd",
  "inc",
  "sa",
  "pfa",
]);

const KNOWN_EB_BANK_LOGOS: Array<[RegExp, string]> = [
  [/\b(?:banca\s+transilvania|bt\b)/i, "https://enablebanking.com/brands/RO/Banca%20Transilvania/"],
  [/\bing\b/i, "https://enablebanking.com/brands/RO/ING/"],
  [/\bbrd\b/i, "https://enablebanking.com/brands/RO/BRD/"],
  [/\b(?:bcr|banca\s+comerciala\s+romana)\b/i, "https://enablebanking.com/brands/RO/Banca%20Comerciala%20Romana/"],
  [/\braiffeisen\b/i, "https://enablebanking.com/brands/RO/Raiffeisen%20Bank%20Romania/"],
  [/\bunicredit\b/i, "https://enablebanking.com/brands/RO/UniCredit%20Bank/"],
  [/\bcec\b/i, "https://enablebanking.com/brands/RO/CEC%20Bank/"],
  [/\blibra\b/i, "https://enablebanking.com/brands/RO/Libra%20Internet%20Bank/"],
  [/\bexim\b/i, "https://enablebanking.com/brands/RO/Exim%20Banca%20Rom%C3%A2neasc%C4%83/"],
  [/\brevolut\b/i, "https://enablebanking.com/brands/RO/Revolut/"],
  [/\bwise\b/i, "https://enablebanking.com/brands/RO/Wise/"],
  [/\bn26\b/i, "https://enablebanking.com/brands/RO/N26/"],
  [/\bbunq\b/i, "https://enablebanking.com/brands/RO/bunq/"],
  [/\bpaypal\b/i, "https://enablebanking.com/brands/RO/PayPal/"],
  [/\bairwallex\b/i, "https://enablebanking.com/brands/RO/Airwallex/"],
  [/\bpayoneer\b/i, "https://enablebanking.com/brands/RO/Payoneer/"],
  [/\bfinom\b/i, "https://enablebanking.com/brands/RO/Finom/"],
  [/\bsumup\b/i, "https://enablebanking.com/brands/RO/SumUp/"],
  [/\bviva/i, "https://enablebanking.com/brands/RO/Viva.com/"],
  [/\bbarclays\b/i, "https://enablebanking.com/brands/GB/Barclays/"],
  [/\bhsbc\b/i, "https://enablebanking.com/brands/GB/HSBC/"],
  [/\bnatwest\b/i, "https://enablebanking.com/brands/GB/NatWest/"],
];

class HttpValidationError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "HttpValidationError";
  }
}

function isAllowedEnableBankingBrandUrl(raw: string): boolean {
  try {
    if (/[\r\n\0\\@]/.test(raw)) return false;
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname !== "enablebanking.com") return false;
    if (parsed.port || parsed.username || parsed.password) return false;
    if (parsed.search || parsed.hash) return false;
    if (!parsed.pathname.startsWith("/brands/")) return false;
    // Block path traversal encoded or literal
    if (parsed.pathname.includes("..") || /%2e/i.test(parsed.pathname) || /%2f/i.test(parsed.pathname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resolveBankLogoSourceUrl(
  rawUrl: string | null,
  bankName: string,
  country: string
): string | null {
  if (rawUrl && isAllowedEnableBankingBrandUrl(rawUrl)) {
    return rawUrl;
  }
  const cleanName = bankName.trim();
  for (const [pattern, url] of KNOWN_EB_BANK_LOGOS) {
    if (pattern.test(cleanName)) return url;
  }
  const cleanCountry = country.trim().toUpperCase();
  if (cleanName && /^[A-Z]{2}$/.test(cleanCountry) && !cleanName.includes("..")) {
    const candidate = `https://enablebanking.com/brands/${cleanCountry}/${encodeURIComponent(cleanName)}/`;
    return isAllowedEnableBankingBrandUrl(candidate) ? candidate : null;
  }
  return null;
}

/**
 * Validates raster image magic bytes strictly (PNG, JPEG, WebP).
 * Intentionally rejects upstream SVGs so untrusted markup is never cached/served on localhost.
 */
function detectSafeRasterImage(buf: Buffer): { ext: "png" | "jpg" | "webp"; mime: string } | null {
  if (buf.byteLength < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

async function readStreamWithLimit(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Buffer | null> {
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return total > 0 ? Buffer.concat(chunks, total) : null;
  } finally {
    reader.releaseLock();
  }
}

function pruneLogoCache(cacheDir: string): void {
  try {
    const entries = fs
      .readdirSync(cacheDir)
      .map((name) => {
        const full = path.join(cacheDir, name);
        try {
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((e): e is { full: string; mtimeMs: number } => e !== null);

    if (entries.length <= MAX_LOGO_CACHE_FILES) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const excess = entries.length - MAX_LOGO_CACHE_FILES;
    for (let i = 0; i < excess; i++) {
      fs.rmSync(entries[i].full, { force: true });
    }
  } catch {
    // Non-fatal cache prune failure
  }
}

function buildMonogramSvg(bankName: string): string {
  const parts = String(bankName || "BK")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    parts.length >= 2
      ? (parts[0][0] + parts[1][0]).toUpperCase()
      : (parts[0] || "BK").slice(0, 2).toUpperCase();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="8" fill="#F4F4F5"/><text x="18" y="22.5" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="13" font-weight="700" fill="#0A0A0A">${initials}</text></svg>`;
}

function safeDownloadFilename(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "bilan-export";
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  data: unknown
): void {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  res.end(payload);
}

async function readJsonBody<T>(
  req: http.IncomingMessage,
  maxBytes = MAX_BODY_BYTES
): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpValidationError(
        413,
        `Request body exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`
      );
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpValidationError(400, "JSON request body must be an object.");
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof HttpValidationError) throw err;
    throw new HttpValidationError(400, "Invalid JSON request body.");
  }
}

// Source runs from src/wizard, installed builds from dist/src/wizard.
// Only the files named here are public. No request path is used as a file path.
const packageRoot = new URL(import.meta.url.endsWith(".ts") ? "../../" : "../../../", import.meta.url);
const wizardAssets = new Map<string, { url: URL; type: string }>();
function addWizardAsset(name: string, type: string, directory = "docs/assets") {
  wizardAssets.set("/assets/" + name, { url: new URL(directory + "/" + name, packageRoot), type });
}
addWizardAsset("workspace.css", "text/css", "src/wizard/web");
addWizardAsset("navigation.js", "text/javascript", "src/wizard/web");
addWizardAsset("statements.js", "text/javascript", "src/wizard/web");
addWizardAsset("guilloche.svg", "image/svg+xml");
addWizardAsset("fonts/type.css", "text/css");
for (const family of ["bricolage-grotesque", "plus-jakarta-sans"]) {
  for (const subset of ["latin", "latin-ext"]) {
    addWizardAsset("fonts/" + family + "-" + subset + "-wght-normal.woff2", "font/woff2");
  }
}

export class SetupWizardServer {
  private server: http.Server | null = null;
  private httpsCallbackServer: https.Server | null = null;
  private httpsCallbackUrl: string | null = null;
  private readonly mcpGateway: McpHttpGateway;
  private readonly tunnelManager = new CloudflareTunnelManager();
  private readonly csrfToken = crypto.randomBytes(24).toString("hex");
  private readonly pendingAuths = new Map<string, PendingWizardAuth>();
  private readonly completedAuths = new Map<string, CompletedWizardAuth>();
  /** Exchanges in flight, so a code that arrives twice (relay and direct redirect) is used once. */
  private readonly settlingAuths = new Map<string, Promise<CompletedWizardAuth>>();
  private readonly relayWatchers = new Map<string, NodeJS.Timeout>();
  private appInfoCache: {
    info: EnableBankingAppInfo | null;
    error: string | null;
    fetchedAt: number;
  } | null = null;
  private config: AppConfig;
  private db: BankDatabase;
  private ctx: BankMcpContext;
  private actualPort: number;
  private stopped = false;

  constructor(private readonly options: WizardServerOptions = {}) {
    this.actualPort = options.port ?? 8788;
    this.config = loadConfig(
      {
        homeDir: options.homeDir,
        dbPath: options.dbPath,
      },
      { preferFileOverEnv: true }
    );
    this.db = new BankDatabase(this.config.dbPath);
    this.ctx = createBankMcpContext(this.config, this.db, {
      allowNetworkFx: options.allowNetworkFx ?? true,
    });
    const resolvedGatewayPort =
      options.gatewayPort !== undefined
        ? options.gatewayPort
        : options.port === 0
          ? 0
          : undefined;
    this.mcpGateway = new McpHttpGateway({
      getContext: () => this.ctx,
      port: resolvedGatewayPort,
    });
  }

  /**
   * Counts for the terminal summary printed by `bilan setup`.
   * Deliberately no balances or names: a terminal scrollback is not the ledger.
   */
  describeLedger(): {
    homeDir: string;
    configured: boolean;
    banks: number;
    banksNeedingAttention: number;
    accounts: number;
    transactions: number;
    uncategorized: number;
  } {
    const count = (sql: string): number =>
      this.db.get<{ cnt: number }>(sql)?.cnt ?? 0;
    return {
      homeDir: this.config.homeDir,
      configured: this.ctx.enableBanking.isConfigured(),
      banks: count(`SELECT COUNT(*) AS cnt FROM connections WHERE provider IN ('enable_banking', 'mock')`),
      banksNeedingAttention: count(
        `SELECT COUNT(*) AS cnt FROM connections
         WHERE provider IN ('enable_banking', 'mock') AND status IN ('expiring_soon', 'expired', 'error')`
      ),
      accounts: count(`SELECT COUNT(*) AS cnt FROM accounts WHERE hidden = 0`),
      transactions: count(
        `SELECT COUNT(*) AS cnt FROM transactions t
         JOIN accounts a ON a.id = t.account_id WHERE a.hidden = 0`
      ),
      uncategorized: countUncategorized(this.db),
    };
  }

  get token(): string {
    return this.csrfToken;
  }

  get port(): number {
    return this.actualPort;
  }

  get gatewayPort(): number {
    return this.mcpGateway.getStatus().port;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.actualPort}`;
  }

  /**
   * Reloads `.env`, recreates providers, rebinds the local HTTPS callback server if
   * `ENABLE_BANKING_REDIRECT_URI` changed, and recalculates transaction base amounts
   * if `BASE_CURRENCY` changed — all in-place without restarting the process.
   */
  private async reloadRuntime(): Promise<void> {
    const prevDbPath = this.config.dbPath;
    const prevRedirectUri = this.config.enableBanking.redirectUri;
    const prevBaseCurrency = this.config.baseCurrency;

    this.appInfoCache = null;
    this.config = loadConfig(
      {
        homeDir: this.options.homeDir,
        dbPath: this.options.dbPath,
      },
      { preferFileOverEnv: true }
    );
    if (this.config.dbPath !== prevDbPath) {
      this.db.close();
      this.db = new BankDatabase(this.config.dbPath);
    }
    this.ctx.authServer.close();
    this.ctx = createBankMcpContext(this.config, this.db, {
      allowNetworkFx: this.options.allowNetworkFx ?? true,
    });

    if (this.config.baseCurrency !== prevBaseCurrency) {
      await this.ctx.syncService.recalculateBaseAmounts(this.config.baseCurrency);
    }

    if (
      this.options.enableHttpsCallback !== false &&
      this.config.enableBanking.redirectUri !== prevRedirectUri
    ) {
      await this.closeHttpsCallbackListener();
      await this.ensureHttpsCallbackListener();
    }
  }

  async start(): Promise<{
    url: string;
    port: number;
    httpsCallbackUrl: string | null;
    gatewayUrl: string | null;
  }> {
    if (this.server) {
      return {
        url: this.baseUrl,
        port: this.actualPort,
        httpsCallbackUrl: this.httpsCallbackUrl,
        gatewayUrl: this.mcpGateway.isRunning()
          ? this.mcpGateway.getStatus().localMcpUrl
          : null,
      };
    }

    this.stopped = false;
    this.server = http.createServer(async (req, res) => {
      try {
        await this.handleRequest(req, res);
      } catch (err) {
        if (res.headersSent) return;
        if (err instanceof HttpValidationError) {
          sendJson(res, err.status, { error: err.message });
          return;
        }
        if (err instanceof PdfStatementError) {
          const status = err.code === "PDF_INVALID_FORMAT" ? 400 : 422;
          sendJson(res, status, { error: err.message, code: err.code });
          return;
        }
        const rawMsg = err instanceof Error ? err.message : String(err);
        if (/not found/i.test(rawMsg)) {
          sendJson(res, 404, { error: rawMsg.slice(0, 300) });
          return;
        }
        if (/already resolved/i.test(rawMsg)) {
          sendJson(res, 409, { error: rawMsg.slice(0, 300) });
          return;
        }
        // Surface actionable domain validation messages as 400; scrub unexpected internal errors
        const isClientErr =
          /^(Choose a visible card|Choose an account|This card already|Enter the remaining|Entity not found|Account not found|Agent token |Invalid |Could not detect|Mapped |Budget |An entity named|The default|Expected a 3-letter|Empty callback|No 'code' query|Cash Wallet|Only the managed Cash Wallet|Cannot |Refusing |Statement |CSV |Splits |Transaction |Rule |Auto-rule|Lender |balanceLeft |originalAmount |interestRateApr |monthlyPayment |dueDay |startDate |endDate |asOfDate |balanceAsOfDate |Linked liability|Paying account|Account '|Service name|priceAfter|reminderDaysBefore|daysBefore|Subscription|Debt |notes must|note must|category must|entity must)/i.test(
            rawMsg
          );
        if (isClientErr) {
          sendJson(res, 400, { error: rawMsg.slice(0, 300) });
          return;
        }
        sendJson(res, 500, { error: "Internal server error." });
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(this.actualPort, "127.0.0.1", () => {
        const addr = this.server!.address();
        if (addr && typeof addr === "object") {
          this.actualPort = addr.port;
        }
        resolve();
      });
    });

    if (this.options.enableHttpsCallback !== false) {
      await this.ensureHttpsCallbackListener();
    }

    if (this.options.enableGateway !== false) {
      try {
        await this.mcpGateway.start();
      } catch {
        // Non-fatal if port 8789 is already bound by a standalone `bilan gateway`
      }
    }

    // Self-heal any legacy rows mismatched with current BASE_CURRENCY on startup
    try {
      await this.ctx.syncService.recalculateBaseAmounts(this.config.baseCurrency);
    } catch {
      // Non-fatal startup recalculation failure
    }

    return {
      url: this.baseUrl,
      port: this.actualPort,
      httpsCallbackUrl: this.httpsCallbackUrl,
      gatewayUrl: this.mcpGateway.isRunning()
        ? this.mcpGateway.getStatus().localMcpUrl
        : null,
    };
  }

  private async closeHttpsCallbackListener(): Promise<void> {
    if (!this.httpsCallbackServer) return;
    const srv = this.httpsCallbackServer;
    this.httpsCallbackServer = null;
    this.httpsCallbackUrl = null;
    if (typeof srv.closeAllConnections === "function") {
      srv.closeAllConnections();
    }
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  /**
   * If `ENABLE_BANKING_REDIRECT_URI` points to `https://localhost:<port>/callback`,
   * spins up a local HTTPS callback catcher on that exact port so bank redirects
   * complete automatically with zero manual URL pasting.
   */
  private async ensureHttpsCallbackListener(): Promise<void> {
    if (this.httpsCallbackServer) return;
    let parsed: URL;
    try {
      parsed = new URL(this.config.enableBanking.redirectUri);
    } catch {
      return;
    }
    const isLocal =
      parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" || !isLocal) return;

    const cbPort = parsed.port ? Number.parseInt(parsed.port, 10) : 443;
    if (!Number.isInteger(cbPort) || cbPort <= 0 || cbPort === this.actualPort) {
      return;
    }

    try {
      const tls = ensureLocalhostTlsCert(this.config.homeDir);
      const expectedPath = parsed.pathname || "/callback";
      const srv = https.createServer(
        { key: tls.key, cert: tls.cert },
        async (req, res) => {
          try {
            const host = (req.headers.host ?? "").trim().toLowerCase();
            if (
              host !== `localhost:${cbPort}` &&
              host !== `127.0.0.1:${cbPort}` &&
              !(cbPort === 443 && (host === "localhost" || host === "127.0.0.1"))
            ) {
              res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
              res.end("Forbidden host");
              return;
            }
            const reqUrl = new URL(
              req.url ?? "/",
              `https://localhost:${cbPort}`
            );
            if (reqUrl.pathname === expectedPath) {
              await this.handleOAuthCallback(reqUrl, res);
              return;
            }
            res.writeHead(302, { Location: this.baseUrl });
            res.end();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            res.writeHead(500, {
              "Content-Type": "text/plain; charset=utf-8",
              "X-Content-Type-Options": "nosniff",
            });
            res.end(`Callback error: ${msg.slice(0, 200)}`);
          }
        }
      );

      await new Promise<void>((resolve, reject) => {
        srv.once("error", reject);
        srv.listen(cbPort, "127.0.0.1", () => resolve());
      });

      this.httpsCallbackServer = srv;
      this.httpsCallbackUrl = `https://localhost:${cbPort}${expectedPath}`;
    } catch {
      // Non-fatal: port might be busy or openssl missing; manual paste still works
      this.httpsCallbackServer = null;
      this.httpsCallbackUrl = null;
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    for (const timer of this.relayWatchers.values()) clearTimeout(timer);
    this.relayWatchers.clear();
    this.ctx.authServer.close();
    await this.tunnelManager.stop();
    await this.mcpGateway.stop();
    await this.closeHttpsCallbackListener();
    if (this.server) {
      const srv = this.server;
      this.server = null;
      if (typeof srv.closeAllConnections === "function") {
        srv.closeAllConnections();
      }
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    try {
      this.db.close();
    } catch {
      // Already closed
    }
  }

  /**
   * Blocks DNS rebinding by requiring the HTTP Host header to match localhost/127.0.0.1:<port>.
   */
  private isAllowedHost(req: http.IncomingMessage): boolean {
    const rawHost = (req.headers.host ?? "").trim().toLowerCase();
    if (!rawHost) return false;
    return (
      rawHost === `127.0.0.1:${this.actualPort}` ||
      rawHost === `localhost:${this.actualPort}`
    );
  }

  private isAllowedOrigin(req: http.IncomingMessage): boolean {
    const secFetchSite = String(req.headers["sec-fetch-site"] ?? "").trim().toLowerCase();
    if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
      return false;
    }

    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      const parsed = new URL(origin);
      return (
        parsed.protocol === "http:" &&
        (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
        Number(parsed.port || 80) === this.actualPort
      );
    } catch {
      return false;
    }
  }

  private verifyCsrf(req: http.IncomingMessage): boolean {
    const provided = req.headers["x-bilan-token"];
    if (typeof provided !== "string" || !provided) return false;
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(this.csrfToken, "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  private pruneAuthMaps(): void {
    const cutoff = Date.now() - AUTH_TTL_MS;
    for (const [k, v] of this.pendingAuths.entries()) {
      if (v.createdAt < cutoff) this.pendingAuths.delete(k);
    }
    for (const [k, v] of this.completedAuths.entries()) {
      if (v.completedAt < cutoff) this.completedAuths.delete(k);
    }
    if (this.completedAuths.size > MAX_COMPLETED_AUTHS) {
      const sorted = Array.from(this.completedAuths.entries()).sort(
        (a, b) => a[1].completedAt - b[1].completedAt
      );
      const excess = sorted.length - MAX_COMPLETED_AUTHS;
      for (let i = 0; i < excess; i++) {
        this.completedAuths.delete(sorted[i][0]);
      }
    }
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    if (!this.isAllowedHost(req)) {
      sendJson(res, 403, { error: "Forbidden host." });
      return;
    }

    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", this.baseUrl);
    const pathname = url.pathname;

    const asset = wizardAssets.get(pathname);
    if (method === "GET" && asset) {
      const file = await fs.promises.readFile(asset.url);
      res.writeHead(200, {
        "Content-Type": asset.type,
        "Cache-Control": "no-cache",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(file);
      return;
    }

    // 1. Serve Setup Wizard UI with per-request CSP nonce
    if (method === "GET" && (pathname === "/" || pathname === "/setup")) {
      const cspNonce = crypto.randomBytes(16).toString("base64");
      const html = renderWizardHtml({
        csrfToken: this.csrfToken,
        localPort: this.actualPort,
        cspNonce,
      });
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": [
          "default-src 'self'",
          `script-src 'nonce-${cspNonce}'`,
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' data:",
          "connect-src 'self'",
          "object-src 'none'",
          "base-uri 'none'",
          "frame-ancestors 'none'",
          "form-action 'self'",
        ].join("; "),
      });
      res.end(html);
      return;
    }

    // 2. OAuth Callback endpoint (target for local or static GitHub Pages callback.html bounce)
    if (method === "GET" && pathname === "/callback") {
      await this.handleOAuthCallback(url, res);
      return;
    }

    // 3. API routes — enforce local origin + Sec-Fetch-Site + CSRF token on ALL data/mutation routes
    if (pathname.startsWith("/api/")) {
      if (!this.isAllowedOrigin(req)) {
        sendJson(res, 403, { error: "Forbidden origin." });
        return;
      }

      // Bank brand logos are public <img> assets (protected by Host + Sec-Fetch-Site + CORP + CSP sandbox)
      if (method === "GET" && pathname === "/api/bank-logo") {
        await this.handleBankLogo(url, res);
        return;
      }

      if (!this.verifyCsrf(req)) {
        sendJson(res, 403, { error: "Invalid or missing CSRF token." });
        return;
      }

      if (method === "GET" && pathname === "/api/status") {
        await this.handleGetStatus(url, res);
        return;
      }
      if (method === "GET" && pathname === "/api/banks") {
        await this.handleListBanks(url, res);
        return;
      }
      if (method === "GET" && pathname === "/api/autosync") {
        this.handleGetAutoSync(res);
        return;
      }
      if (method === "POST" && pathname === "/api/autosync") {
        await this.handleSetAutoSync(req, res);
        return;
      }
      if (method === "GET" && pathname === "/api/transactions") {
        this.handleGetTransactions(url, res);
        return;
      }
      if (method === "POST" && pathname === "/api/transactions/destination") {
        const input = await readJsonBody<DestinationAction & { entity?: string }>(req);
        if (!input || input.confirmed !== true || typeof input.entity !== "string" ||
            !["confirm_once", "remember", "forget", "forget_once"].includes(input.action)) {
          sendJson(res, 400, { error: "Explicit confirmation and entity required." });
          return;
        }
        try {
          sendJson(res, 200, manageDestinations(this.db, input.entity, input));
        } catch (error) {
          sendJson(res, 400, { error: error instanceof Error ? error.message : "Invalid destination" });
        }
        return;
      }
      if (method === "POST" && pathname === "/api/transactions/update") {
        await this.handleUpdateTransaction(req, res);
        return;
      }
      if (method === "GET" && pathname === "/api/rules") {
        sendJson(res, 200, { rules: listRules(this.db) });
        return;
      }
      if (method === "POST" && pathname === "/api/rules/apply") {
        const resApply = applyRules(this.db);
        sendJson(res, 200, resApply);
        return;
      }
      if (method === "POST" && pathname === "/api/rules/delete") {
        const body = await readJsonBody<{ id?: number }>(req);
        if (!body.id || !Number.isInteger(body.id)) {
          sendJson(res, 400, { error: "Valid rule id is required." });
          return;
        }
        sendJson(res, 200, {
          deleted: deleteRule(this.db, body.id),
          rules: listRules(this.db),
        });
        return;
      }
      if (method === "GET" && pathname === "/api/reports") {
        this.handleGetReports(url, res);
        return;
      }
      if (method === "POST" && pathname === "/api/budgets") {
        await this.handleUpsertBudget(req, res);
        return;
      }
      if (method === "POST" && pathname === "/api/budgets/delete") {
        const body = await readJsonBody<{ id?: number | string }>(req);
        if (body.id === undefined || body.id === null || String(body.id).trim() === "") {
          sendJson(res, 400, { error: "Budget id or name is required." });
          return;
        }
        const deleted = deleteBudget(this.db, body.id);
        sendJson(res, 200, { deleted });
        return;
      }
      if (method === "GET" && pathname === "/api/export") {
        this.handleExport(url, res);
        return;
      }
      if (method === "GET" && pathname === "/api/setup/phone-qr") {
        // Lets the Enable Banking activation step be done on the phone, where the bank apps are.
        const target = "https://enablebanking.com/sign-in/";
        const qrSvg = await QRCode.toString(target, {
          type: "svg",
          margin: 1,
          color: { dark: "#0A0A0A", light: "#FFFFFF" },
        });
        sendJson(res, 200, { url: target, qrSvg });
        return;
      }
      if (method === "GET" && pathname === "/api/banks/connect-status") {
        this.pruneAuthMaps();
        const state = url.searchParams.get("state") ?? "";
        const done = this.completedAuths.get(state);
        if (done) {
          sendJson(res, 200, done);
          return;
        }
        sendJson(res, 200, {
          status: this.pendingAuths.has(state) ? "pending" : "unknown",
        });
        return;
      }
      if (method === "POST" && pathname === "/api/setup/pem") {
        await this.handleUploadPem(req, res);
        return;
      }
      if (method === "POST" && pathname === "/api/setup/settings") {
        await this.handleSaveSettings(req, res);
        return;
      }
      if (method === "POST" && pathname === "/api/banks/connect") {
        await this.handleStartBankConnect(req, res);
        return;
      }
      if (method === "POST" && pathname === "/api/banks/complete") {
        await this.handleCompleteBankConnect(req, res);
        return;
      }
      if (method === "POST" && pathname === "/api/connections/delete") {
        const body = await readJsonBody<{ connectionId?: string }>(req);
        if (!body.connectionId?.trim()) {
          sendJson(res, 400, { error: "connectionId is required." });
          return;
        }
        const result = this.ctx.syncService.deleteConnection(body.connectionId.trim());
        sendJson(res, 200, result);
        return;
      }
      if (method === "POST" && pathname === "/api/sync") {
        await this.handleSync(req, res);
        return;
      }
      if (method === "POST" && pathname === "/api/import-csv") {
        await this.handleImportCsv(req, res);
        return;
      }
      if (method === "POST" && pathname === "/api/import-statement") {
        await this.handleImportStatement(req, res);
        return;
      }
      if (method === "GET" && pathname === "/api/import-reviews") {
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        const accountId = url.searchParams.get("accountId")?.trim() || undefined;
        sendJson(res, 200, listImportReviews(this.db, { entity, accountId }));
        return;
      }
      if (method === "POST" && pathname === "/api/import-reviews/resolve") {
        const body = await readJsonBody<{ reviewId?: unknown; action?: unknown }>(req);
        if (
          typeof body.reviewId !== "number" ||
          !Number.isInteger(body.reviewId) ||
          body.reviewId <= 0 ||
          (body.action !== "import" && body.action !== "skip")
        ) {
          sendJson(res, 400, { error: "Positive integer reviewId and action ('import' | 'skip') are required." });
          return;
        }
        const resolved = resolveImportReview(this.db, this.ctx.fx, this.config, body.reviewId, body.action);
        sendJson(res, 200, resolved);
        return;
      }
      if (method === "GET" && pathname === "/api/subscriptions") {
        await this.ctx.fx.refreshIfNeeded();
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        const status = (url.searchParams.get("status")?.trim() || undefined) as
          | SubscriptionStatus
          | "all"
          | undefined;
        const accountId = url.searchParams.get("accountId")?.trim() || undefined;
        sendJson(res, 200, {
          ...listSubscriptions(this.db, this.ctx.fx, this.config.baseCurrency, {
            entity,
            status,
            accountId,
          }),
          totals: getSubscriptionTotal(this.db, this.ctx.fx, this.config.baseCurrency, { entity }),
        });
        return;
      }
      if (method === "GET" && pathname === "/api/renewals") {
        await this.ctx.fx.refreshIfNeeded();
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        sendJson(res, 200, listRenewals(this.db, this.ctx.fx, this.config.baseCurrency, { entity }));
        return;
      }
      if (method === "POST" && pathname === "/api/subscriptions/review") {
        const body = await readJsonBody<{
          id?: unknown;
          action?: unknown;
          entity?: unknown;
          category?: unknown;
          cadence?: unknown;
          note?: unknown;
        }>(req);
        if (typeof body.id !== "string" || !body.id.trim() || typeof body.action !== "string") {
          sendJson(res, 400, { error: "id and action are required." });
          return;
        }
        sendJson(
          res,
          200,
          reviewSubscription(this.db, {
            id: body.id,
            action: body.action as Parameters<typeof reviewSubscription>[1]["action"],
            entity: body.entity as string | undefined,
            category: body.category as string | null | undefined,
            cadence: body.cadence as Parameters<typeof reviewSubscription>[1]["cadence"],
            note: body.note as string | null | undefined,
          })
        );
        return;
      }
      if (method === "POST" && pathname === "/api/subscriptions/reminder") {
        const body = await readJsonBody<{ id?: unknown; daysBefore?: unknown }>(req);
        if (typeof body.id !== "string" || !body.id.trim() || body.daysBefore === undefined) {
          sendJson(res, 400, { error: "id and daysBefore (number or null) are required." });
          return;
        }
        sendJson(
          res,
          200,
          setSubscriptionReminder(this.db, body.id, body.daysBefore as number | null)
        );
        return;
      }
      if (method === "POST" && pathname === "/api/trials") {
        const body = await readJsonBody<{
          service?: unknown;
          endDate?: unknown;
          priceAfter?: unknown;
          currency?: unknown;
          cadence?: unknown;
          accountId?: unknown;
          entity?: unknown;
          reminderDaysBefore?: unknown;
          note?: unknown;
          category?: unknown;
        }>(req);
        if (
          typeof body.service !== "string" ||
          typeof body.endDate !== "string" ||
          typeof body.priceAfter !== "number"
        ) {
          sendJson(res, 400, { error: "service (string), endDate (YYYY-MM-DD), and priceAfter (number) are required." });
          return;
        }
        let resolvedEnt: string | undefined;
        if (body.entity !== undefined && body.entity !== null && body.entity !== "") {
          if (typeof body.entity !== "string") {
            sendJson(res, 400, { error: "entity must be a string." });
            return;
          }
          const ent = resolveEntity(this.db, body.entity);
          if (!ent) {
            sendJson(res, 404, { error: `Entity not found: ${body.entity}` });
            return;
          }
          resolvedEnt = ent.id;
        }
        await this.ctx.fx.refreshIfNeeded();
        sendJson(
          res,
          200,
          addTrial(this.db, this.ctx.fx, this.config.baseCurrency, {
            service: body.service,
            endDate: body.endDate,
            priceAfter: body.priceAfter,
            currency: body.currency as string | undefined,
            cadence: body.cadence as Parameters<typeof addTrial>[3]["cadence"],
            accountId: body.accountId as string | null | undefined,
            entityId: resolvedEnt,
            reminderDaysBefore: body.reminderDaysBefore as number | null | undefined,
            note: body.note as string | null | undefined,
            category: body.category as string | null | undefined,
          })
        );
        return;
      }
      if (method === "GET" && pathname === "/api/debts") {
        await this.ctx.fx.refreshIfNeeded();
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        const includePaidOff = url.searchParams.get("includePaidOff") === "1";
        sendJson(
          res,
          200,
          listDebts(this.db, this.ctx.fx, this.config.baseCurrency, { entity, includePaidOff })
        );
        return;
      }
      if (method === "POST" && pathname === "/api/debts/save") {
        const body = await readJsonBody<{
          id?: unknown;
          lender?: unknown;
          debtType?: unknown;
          balanceLeft?: unknown;
          originalAmount?: unknown;
          currency?: unknown;
          interestRateApr?: unknown;
          rateType?: unknown;
          monthlyPayment?: unknown;
          dueDay?: unknown;
          accountId?: unknown;
          linkedLiabilityAccountId?: unknown;
          entity?: unknown;
          startDate?: unknown;
          endDate?: unknown;
          balanceAsOfDate?: unknown;
          status?: unknown;
          priority?: unknown;
          notes?: unknown;
        }>(req);
        await this.ctx.fx.refreshIfNeeded();
        if (body.id !== undefined && body.id !== null && body.id !== "") {
          if (typeof body.id !== "string") {
            sendJson(res, 400, { error: "id must be a string." });
            return;
          }
          sendJson(
            res,
            200,
            updateDebt(this.db, this.ctx.fx, this.config.baseCurrency, body.id, {
              lender: body.lender as string | undefined,
              debtType: body.debtType as DebtType | undefined,
              originalAmount: body.originalAmount as number | undefined,
              interestRateApr: body.interestRateApr as number | undefined,
              rateType: body.rateType as DebtRateType | undefined,
              monthlyPayment: body.monthlyPayment as number | null | undefined,
              dueDay: body.dueDay as number | null | undefined,
              accountId: body.accountId as string | null | undefined,
              linkedLiabilityAccountId: body.linkedLiabilityAccountId as string | null | undefined,
              entity: body.entity as string | undefined,
              startDate: body.startDate as string | null | undefined,
              endDate: body.endDate as string | null | undefined,
              status: body.status as "active" | "paid_off" | undefined,
              priority: body.priority as DebtPriority | undefined,
              notes: body.notes as string | null | undefined,
            })
          );
          return;
        }
        if (typeof body.lender !== "string" || typeof body.balanceLeft !== "number") {
          sendJson(res, 400, { error: "lender (string) and balanceLeft (number) are required." });
          return;
        }
        let resolvedEnt: string | undefined;
        if (body.entity !== undefined && body.entity !== null && body.entity !== "") {
          if (typeof body.entity !== "string") {
            sendJson(res, 400, { error: "entity must be a string." });
            return;
          }
          const ent = resolveEntity(this.db, body.entity);
          if (!ent) {
            sendJson(res, 404, { error: `Entity not found: ${body.entity}` });
            return;
          }
          resolvedEnt = ent.id;
        }
        sendJson(
          res,
          200,
          addDebt(this.db, this.ctx.fx, this.config.baseCurrency, {
            lender: body.lender,
            debtType: (body.debtType as DebtType | undefined) ?? "loan",
            balanceLeft: body.balanceLeft,
            originalAmount: body.originalAmount as number | undefined,
            currency: body.currency as string | undefined,
            interestRateApr: body.interestRateApr as number | undefined,
            rateType: body.rateType as DebtRateType | undefined,
            monthlyPayment: body.monthlyPayment as number | null | undefined,
            dueDay: body.dueDay as number | null | undefined,
            accountId: body.accountId as string | null | undefined,
            linkedLiabilityAccountId: body.linkedLiabilityAccountId as string | null | undefined,
            entityId: resolvedEnt,
            startDate: body.startDate as string | null | undefined,
            endDate: body.endDate as string | null | undefined,
            balanceAsOfDate: body.balanceAsOfDate as string | undefined,
            priority: body.priority as DebtPriority | undefined,
            notes: body.notes as string | null | undefined,
          })
        );
        return;
      }
      if (method === "POST" && pathname === "/api/debts/balance") {
        const body = await readJsonBody<{
          id?: unknown;
          balanceLeft?: unknown;
          asOfDate?: unknown;
          notes?: unknown;
        }>(req);
        if (typeof body.id !== "string" || !body.id.trim() || typeof body.balanceLeft !== "number") {
          sendJson(res, 400, { error: "id (string) and balanceLeft (number) are required." });
          return;
        }
        await this.ctx.fx.refreshIfNeeded();
        sendJson(
          res,
          200,
          updateDebtBalance(this.db, this.ctx.fx, this.config.baseCurrency, {
            id: body.id,
            balanceLeft: body.balanceLeft,
            asOfDate: body.asOfDate as string | undefined,
            notes: body.notes as string | null | undefined,
          })
        );
        return;
      }
      if (method === "POST" && pathname === "/api/debts/delete") {
        const body = await readJsonBody<{ id?: unknown }>(req);
        if (typeof body.id !== "string" || !body.id.trim()) {
          sendJson(res, 400, { error: "id (string) is required." });
          return;
        }
        sendJson(res, 200, deleteDebt(this.db, body.id));
        return;
      }
      if (method === "GET" && pathname === "/api/outgoings") {
        await this.ctx.fx.refreshIfNeeded();
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        sendJson(res, 200, getMonthlyOutgoings(this.db, this.ctx.fx, this.config.baseCurrency, { entity }));
        return;
      }
      if (method === "GET" && pathname === "/api/patterns") {
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        const monthsParam = Number(url.searchParams.get("months") || "6");
        const months = Number.isFinite(monthsParam) ? monthsParam : 6;
        sendJson(
          res,
          200,
          getSpendingPatterns(this.db, this.ctx.fx, this.config.baseCurrency, {
            months,
            entity,
            persistAlerts: false,
          })
        );
        return;
      }
      if (method === "GET" && pathname === "/api/survival") {
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        sendJson(res, 200, getSurvivalView(this.db, this.ctx.fx, this.config.baseCurrency, { entity }));
        return;
      }
      if (method === "POST" && pathname === "/api/priorities") {
        const body = await readJsonBody<{ id?: string; priority?: string; entity?: string }>(req);
        if (!body.id || !body.priority) {
          sendJson(res, 400, { error: "id and priority are required." });
          return;
        }
        const resolvedEnt = body.entity ? resolveEntity(this.db, body.entity)?.id : undefined;
        sendJson(
          res,
          200,
          setExpensePriority(this.db, { id: body.id, priority: body.priority, entityId: resolvedEnt })
        );
        return;
      }
      if (method === "GET" && pathname === "/api/wishlist") {
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        const includeClosed = url.searchParams.get("includeClosed") === "1";
        sendJson(
          res,
          200,
          evaluateWishlist(this.db, this.ctx.fx, this.config.baseCurrency, {
            entity,
            includeClosed,
            persist: false,
          })
        );
        return;
      }
      if (method === "POST" && pathname === "/api/wishlist/save") {
        const body = await readJsonBody<{
          id?: string;
          name?: string;
          price?: number;
          currency?: string;
          priority?: number;
          targetDate?: string | null;
          link?: string | null;
          note?: string | null;
          status?: "saving" | "affordable" | "bought" | "cancelled";
          entity?: string;
        }>(req);
        if (body.id) {
          sendJson(res, 200, updateWish(this.db, body.id, body));
          return;
        }
        if (!body.name || !body.price) {
          sendJson(res, 400, { error: "name and price are required." });
          return;
        }
        const resolvedEnt = body.entity ? resolveEntity(this.db, body.entity)?.id : undefined;
        sendJson(
          res,
          200,
          addWish(this.db, {
            name: body.name,
            price: body.price,
            currency: body.currency ?? this.config.baseCurrency,
            priority: body.priority,
            targetDate: body.targetDate,
            link: body.link,
            note: body.note,
            entityId: resolvedEnt,
          })
        );
        return;
      }
      if (method === "GET" && pathname === "/api/forecast") {
        const entity=url.searchParams.get("entity")?.trim() || undefined;
        const days=Number(url.searchParams.get("days") ?? 30);
        if (!Number.isInteger(days) || days<1 || days>30) {
          sendJson(res,400,{error:"Choose 1 to 30 forecast days."});
          return;
        }
        sendJson(res,200,cashflowForecast(this.db,this.ctx.fx,this.config.baseCurrency,{entity,days}));
        return;
      }
      if (method === "GET" && pathname === "/api/can-afford") {
        const amount = Number(url.searchParams.get("amount") || "0");
        const currency = url.searchParams.get("currency")?.trim() || undefined;
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        if (!Number.isFinite(amount) || amount <= 0) {
          sendJson(res, 400, { error: "Positive amount query param is required." });
          return;
        }
        sendJson(
          res,
          200,
          canAfford(this.db, this.ctx.fx, this.config.baseCurrency, { amount, currency, entity })
        );
        return;
      }
      if (method === "GET" && pathname === "/api/briefing") {
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        sendJson(
          res,
          200,
          getLatestWeeklyBriefing(this.db, this.ctx.fx, this.config.baseCurrency, {
            entity,
            persist: false,
            markDelivered: false,
          })
        );
        return;
      }
      if (method === "POST" && pathname === "/api/planning") {
        const body = await readJsonBody<{
          entity?: string;
          cardStatement?: {accountId:string; amountDue:number; dueDate:string; paymentAccountId?:string|null};
          safetyBufferAmount?: number;
          safetyBufferCurrency?: string;
          expectedPaydayDay?: number | null;
          accountCashOverrides?: Array<{ accountId: string; includeInAvailableCash: boolean | null }>;
        }>(req);
        const resolvedEnt = typeof body.entity === "string" && body.entity ? resolveEntity(this.db, body.entity)?.id : undefined;
        if ((body.entity && !resolvedEnt) || (body.cardStatement && !resolvedEnt)) {
          sendJson(res,400,{error:"Choose a workspace for the payment."});
          return;
        }
        sendJson(
          res,
          200,
          configurePlanning(this.db, {
            entityId: resolvedEnt,
            cardStatement: body.cardStatement,
            safetyBufferAmount: body.safetyBufferAmount,
            safetyBufferCurrency: body.safetyBufferCurrency,
            expectedPaydayDay: body.expectedPaydayDay,
            accountCashOverrides: body.accountCashOverrides,
          }, {fx:this.ctx.fx,baseCurrency:this.config.baseCurrency})
        );
        return;
      }
      if (method === "GET" && pathname === "/api/review-queue") {
        const entity = url.searchParams.get("entity")?.trim() || undefined;
        sendJson(res, 200, {
          unmarkedTransfers: listUnmarkedTransfers(this.db, { entity, limit: 50 }),
          importReviews: listImportReviews(this.db, { entity, status: "pending", limit: 50 }),
          alerts: listFinancialAlerts(this.db, { entity, status: "open", limit: 50 }),
        });
        return;
      }
      if (method === "POST" && pathname === "/api/transactions/mark") {
        const body = await readJsonBody<{
          id?: string;
          category?: string | null;
          note?: string | null;
          splits?: Array<{ category: string; amount: number; note?: string | null }>;
          isInternalTransfer?: boolean;
          isPersonTransfer?: boolean;
          isOneOff?: boolean;
        }>(req);
        if (!body.id) {
          sendJson(res, 400, { error: "id is required." });
          return;
        }
        sendJson(
          res,
          200,
          markTransaction(this.db, {
            transactionId: body.id,
            category: body.category,
            note: body.note,
            splits: body.splits,
            isInternalTransfer: body.isInternalTransfer,
            isPersonTransfer: body.isPersonTransfer,
            isOneOff: body.isOneOff,
          })
        );
        return;
      }
      if (method === "POST" && pathname === "/api/demo/clear") {
        const result = this.ctx.syncService.clearDemoData();
        sendJson(res, 200, result);
        return;
      }
      if (method === "POST" && pathname === "/api/clients/install") {
        const body = await readJsonBody<{ clientId?: SupportedClientId }>(req);
        if (!body.clientId) {
          sendJson(res, 400, { error: "clientId is required." });
          return;
        }
        const result = installMcpClient(body.clientId, {
          homeDir: this.config.homeDir,
        });
        sendJson(res, 200, { ...result, clients: detectMcpClients() });
        return;
      }
      if (method === "POST" && pathname === "/api/clients/uninstall") {
        const body = await readJsonBody<{ clientId?: SupportedClientId }>(req);
        if (!body.clientId) {
          sendJson(res, 400, { error: "clientId is required." });
          return;
        }
        const result = uninstallMcpClient(body.clientId);
        sendJson(res, 200, { ...result, clients: detectMcpClients() });
        return;
      }
      if (method === "GET" && pathname === "/api/gateway") {
        sendJson(res, 200, this.buildGatewayPayload());
        return;
      }
      if (method === "POST" && pathname === "/api/gateway/toggle") {
        const body = await readJsonBody<{ enabled?: boolean }>(req);
        if (body.enabled === false) {
          await this.tunnelManager.stop();
          await this.mcpGateway.stop();
        } else {
          await this.mcpGateway.start();
        }
        sendJson(res, 200, this.buildGatewayPayload());
        return;
      }
      if (method === "POST" && pathname === "/api/gateway/tunnel") {
        const body = await readJsonBody<{ enabled?: boolean }>(req);
        if (body.enabled === false) {
          await this.tunnelManager.stop();
        } else {
          if (!this.mcpGateway.isRunning()) {
            await this.mcpGateway.start();
          }
          const envVars = parseDotEnv(path.join(this.config.homeDir, ".env"));
          await this.tunnelManager.start(this.mcpGateway.getStatus().port, {
            namedToken:
              process.env.CLOUDFLARE_TUNNEL_TOKEN ??
              envVars.CLOUDFLARE_TUNNEL_TOKEN,
            namedPublicUrl:
              process.env.CLOUDFLARE_TUNNEL_PUBLIC_URL ??
              envVars.CLOUDFLARE_TUNNEL_PUBLIC_URL,
          });
        }
        sendJson(res, 200, this.buildGatewayPayload());
        return;
      }
      if (method === "POST" && pathname === "/api/gateway/tokens") {
        const body = await readJsonBody<{
          name?: string;
          scope?: AgentTokenScope;
          entityScope?: string | null;
        }>(req);
        const created = createAgentToken(this.db, {
          name: body.name ?? "",
          scope: body.scope === "read_write" ? "read_write" : "read_only",
          entityScope: body.entityScope ?? null,
        });
        sendJson(res, 200, {
          token: created.token,
          plaintext: created.plaintext,
          gateway: this.buildGatewayPayload(),
        });
        return;
      }
      if (method === "POST" && pathname === "/api/gateway/tokens/revoke") {
        const body = await readJsonBody<{ id?: string }>(req);
        if (!body.id?.trim()) {
          sendJson(res, 400, { error: "Token id is required." });
          return;
        }
        const revoked = revokeAgentToken(this.db, body.id.trim());
        sendJson(res, 200, {
          revoked,
          gateway: this.buildGatewayPayload(),
        });
        return;
      }
      if (method === "POST" && pathname === "/api/entities") {
        const body = await readJsonBody<{
          name?: string;
          kind?: "personal" | "business";
          country?: string | null;
          currency?: string | null;
          color?: string;
          taxId?: string | null;
          notes?: string | null;
          accountIds?: string[];
        }>(req);
        if (!body.name?.trim()) {
          sendJson(res, 400, { error: "Entity name is required." });
          return;
        }
        const entity = createEntity(this.db, {
          name: body.name,
          kind: body.kind,
          country: body.country,
          currency: body.currency,
          color: body.color,
          taxId: body.taxId,
          notes: body.notes,
          accountIds: Array.isArray(body.accountIds) ? body.accountIds : undefined,
        });
        sendJson(res, 200, { entity, entities: listEntities(this.db) });
        return;
      }
      if (method === "POST" && pathname === "/api/entities/update") {
        const body = await readJsonBody<{
          id?: string;
          name?: string;
          kind?: "personal" | "business";
          country?: string | null;
          currency?: string | null;
          color?: string;
          taxId?: string | null;
          notes?: string | null;
          accountIds?: string[];
        }>(req);
        if (!body.id) {
          sendJson(res, 400, { error: "Entity id is required." });
          return;
        }
        const entity = updateEntity(this.db, body.id, {
          name: body.name,
          kind: body.kind,
          country: body.country,
          currency: body.currency,
          color: body.color,
          taxId: body.taxId,
          notes: body.notes,
          accountIds: Array.isArray(body.accountIds) ? body.accountIds : undefined,
        });
        sendJson(res, 200, { entity, entities: listEntities(this.db) });
        return;
      }
      if (method === "POST" && pathname === "/api/entities/delete") {
        const body = await readJsonBody<{ id?: string }>(req);
        if (!body.id) {
          sendJson(res, 400, { error: "Entity id is required." });
          return;
        }
        const result = deleteEntity(this.db, body.id);
        sendJson(res, 200, { ...result, entities: listEntities(this.db) });
        return;
      }
      if (method === "POST" && pathname === "/api/accounts/assign") {
        const body = await readJsonBody<{
          accountId?: string;
          connectionId?: string;
          entityId?: string;
          applyToAccounts?: boolean;
        }>(req);
        if (!body.entityId) {
          sendJson(res, 400, { error: "entityId is required." });
          return;
        }
        if (body.accountId) {
          const result = assignAccountEntity(this.db, body.accountId, body.entityId);
          sendJson(res, 200, result);
          return;
        }
        if (body.connectionId) {
          const result = assignConnectionEntity(
            this.db,
            body.connectionId,
            body.entityId,
            body.applyToAccounts !== false
          );
          sendJson(res, 200, result);
          return;
        }
        sendJson(res, 400, { error: "accountId or connectionId is required." });
        return;
      }
      if (method === "POST" && pathname === "/api/accounts/update") {
        await this.handleUpdateAccount(req, res);
        return;
      }
    }

    sendJson(res, 404, { error: "Not found" });
  }

  private async getCachedApplicationInfo(forceRefresh = false): Promise<{
    info: EnableBankingAppInfo | null;
    error: string | null;
  }> {
    if (!this.ctx.enableBanking.isConfigured()) {
      return { info: null, error: null };
    }
    const now = Date.now();
    if (
      !forceRefresh &&
      this.appInfoCache &&
      now - this.appInfoCache.fetchedAt < APP_INFO_CACHE_TTL_MS
    ) {
      return { info: this.appInfoCache.info, error: this.appInfoCache.error };
    }
    try {
      const info = await this.ctx.enableBanking.getApplicationInfo();
      this.appInfoCache = { info, error: null, fetchedAt: now };
      return { info, error: null };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.appInfoCache = { info: null, error, fetchedAt: now };
      return { info: null, error };
    }
  }

  private async handleGetStatus(
    url: URL,
    res: http.ServerResponse
  ): Promise<void> {
    const forceAppRefresh = url.searchParams.get("refresh") === "1";
    const { info: appInfo, error: appError } =
      await this.getCachedApplicationInfo(forceAppRefresh);

    const entityParam = url.searchParams.get("entity")?.trim() || undefined;
    const connections = this.db.all<ConnectionRow>(
      `SELECT * FROM connections ORDER BY bank_name ASC`
    );
    const overview = getOverview(this.db, this.ctx.fx, this.config.baseCurrency, {
      entity: entityParam,
    });
    const entities = listEntities(this.db);
    const entityById = new Map(entities.map((e) => [e.id, e]));
    const clients = detectMcpClients();
    const launchSpec = resolveServerLaunchSpec(this.config.homeDir);
    const autosync = this.buildAutoSyncPayload(8);
    const globalUncategorizedCount = overview.entityScope.filter === "all"
      ? overview.uncategorizedCount : countUncategorized(this.db);

    sendJson(res, 200, {
      config: {
        homeDir: this.config.homeDir,
        baseCurrency: this.config.baseCurrency,
        appId: this.config.enableBanking.appId,
        hasPrivateKey: fs.existsSync(this.config.enableBanking.privateKeyPath),
        redirectUri: this.config.enableBanking.redirectUri,
        configured: this.ctx.enableBanking.isConfigured(),
        localCallbackUrl: `${this.baseUrl}/callback`,
        httpsCallbackUrl: this.httpsCallbackUrl,
        autoCallbackActive: this.isAutoCallbackReady(),
      },
      enableBankingApp: appInfo,
      enableBankingError: appError,
      entities,
      agentContext: buildAgentContextSummary(this.db, this.config.baseCurrency),
      autosync,
      globalUncategorizedCount,
      connections: connections.map((c) => {
        const ent = entityById.get(c.default_entity_id);
        return {
          id: c.id,
          provider: c.provider,
          bankName: c.bank_name,
          country: c.country,
          status: c.status,
          defaultEntityId: c.default_entity_id,
          defaultEntityName: ent?.name ?? "Personal",
          defaultEntityColor: ent?.color ?? "#71717A",
          consentValidUntil: c.consent_valid_until,
          lastSyncedAt: c.last_synced_at,
          lastError: c.last_error,
        };
      }),
      overview,
      clients,
      gateway: this.buildGatewayPayload(),
      mcpSnippet: {
        mcpServers: {
          bilan: launchSpec,
        },
      },
    });
  }

  private buildGatewayPayload() {
    const gw = this.mcpGateway.getStatus();
    const tunnel = this.tunnelManager.getStatus();
    const tokens = listAgentTokens(this.db);
    const auditLog = listAgentAuditLog(this.db, 20);
    return {
      ...gw,
      tunnel,
      activeMcpUrl: tunnel.mcpUrl ?? gw.localMcpUrl,
      activeSseUrl: tunnel.sseUrl ?? gw.localSseUrl,
      tokens,
      auditLog,
      activeTokenCount: tokens.filter((t) => t.active).length,
    };
  }

  private async handleUploadPem(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      filename?: string;
      pemContent?: string;
      appId?: string;
      baseCurrency?: string;
      redirectUri?: string;
    }>(req);

    if (!body.pemContent) {
      sendJson(res, 400, { error: "Missing pemContent." });
      return;
    }

    const baseCurrency = body.baseCurrency?.trim()
      ? assertValidCurrencyCode(body.baseCurrency)
      : undefined;
    const redirectUri = body.redirectUri?.trim()
      ? assertValidRedirectUri(body.redirectUri)
      : undefined;

    const saved = savePrivateKeyPem(
      this.config.homeDir,
      body.pemContent,
      body.filename
    );
    const rawAppId =
      body.appId?.trim() ||
      saved.extractedAppId ||
      this.config.enableBanking.appId;
    const resolvedAppId = rawAppId ? assertValidAppId(rawAppId) : "";

    updateEnvFile(this.config.homeDir, {
      ENABLE_BANKING_APP_ID: resolvedAppId || undefined,
      ENABLE_BANKING_PRIVATE_KEY_PATH: "./secrets/enable-banking.pem",
      BASE_CURRENCY: baseCurrency,
      ENABLE_BANKING_REDIRECT_URI: redirectUri,
    });

    await this.reloadRuntime();

    let appInfo: EnableBankingAppInfo | null = null;
    let appError: string | null = null;
    if (this.ctx.enableBanking.isConfigured()) {
      const fetched = await this.getCachedApplicationInfo(true);
      appInfo = fetched.info;
      appError = fetched.error;
      // Auto-sync redirect URI if Enable Banking already has a valid one registered
      if (
        appInfo?.redirect_urls?.length &&
        !redirectUri &&
        !appInfo.redirect_urls.includes(this.config.enableBanking.redirectUri)
      ) {
        try {
          const safeRedirect = assertValidRedirectUri(appInfo.redirect_urls[0]);
          updateEnvFile(this.config.homeDir, {
            ENABLE_BANKING_REDIRECT_URI: safeRedirect,
          });
          await this.reloadRuntime();
          // Re-populate cache with the fresh appInfo
          this.appInfoCache = { info: appInfo, error: null, fetchedAt: Date.now() };
        } catch {
          // Ignore invalid upstream redirect URL
        }
      }
    }

    sendJson(res, 200, {
      savedKeyPath: saved.keyPath,
      appId: resolvedAppId,
      extractedFromFilename: Boolean(saved.extractedAppId),
      redirectUri: this.config.enableBanking.redirectUri,
      enableBankingApp: appInfo,
      enableBankingError: appError,
    });
  }

  private async handleSaveSettings(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      appId?: string;
      baseCurrency?: string;
      redirectUri?: string;
    }>(req);

    const validatedAppId =
      body.appId !== undefined
        ? body.appId.trim()
          ? assertValidAppId(body.appId)
          : ""
        : undefined;
    const validatedCurrency = body.baseCurrency?.trim()
      ? assertValidCurrencyCode(body.baseCurrency)
      : undefined;
    const validatedRedirect = body.redirectUri?.trim()
      ? assertValidRedirectUri(body.redirectUri)
      : undefined;

    updateEnvFile(this.config.homeDir, {
      ENABLE_BANKING_APP_ID: validatedAppId,
      BASE_CURRENCY: validatedCurrency,
      ENABLE_BANKING_REDIRECT_URI: validatedRedirect,
    });

    await this.reloadRuntime();
    sendJson(res, 200, {
      saved: true,
      baseCurrency: this.config.baseCurrency,
      appId: this.config.enableBanking.appId,
      redirectUri: this.config.enableBanking.redirectUri,
    });
  }

  private async handleBankLogo(
    url: URL,
    res: http.ServerResponse
  ): Promise<void> {
    const rawUrl = url.searchParams.get("url")?.trim() || null;
    const bankName = url.searchParams.get("name")?.trim() || "Bank";
    const country = url.searchParams.get("country")?.trim() || "";
    const targetUrl = resolveBankLogoSourceUrl(rawUrl, bankName, country);

    const logoHeaders = (contentType: string, maxAgeSec: number) => ({
      "Content-Type": contentType,
      "Cache-Control": `public, max-age=${maxAgeSec}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    });

    const sendFallback = () => {
      res.writeHead(200, logoHeaders("image/svg+xml; charset=utf-8", 3600));
      res.end(buildMonogramSvg(bankName));
    };

    if (!targetUrl) {
      sendFallback();
      return;
    }

    const cacheDir = path.join(this.config.homeDir, "cache", "logos");
    const hash = crypto.createHash("sha256").update(targetUrl).digest("hex").slice(0, 24);
    const pngPath = path.join(cacheDir, `${hash}.png`);
    const jpgPath = path.join(cacheDir, `${hash}.jpg`);
    const webpPath = path.join(cacheDir, `${hash}.webp`);
    const missPath = path.join(cacheDir, `${hash}.miss`);

    try {
      if (fs.existsSync(pngPath)) {
        res.writeHead(200, logoHeaders("image/png", 604800));
        res.end(fs.readFileSync(pngPath));
        return;
      }
      if (fs.existsSync(jpgPath)) {
        res.writeHead(200, logoHeaders("image/jpeg", 604800));
        res.end(fs.readFileSync(jpgPath));
        return;
      }
      if (fs.existsSync(webpPath)) {
        res.writeHead(200, logoHeaders("image/webp", 604800));
        res.end(fs.readFileSync(webpPath));
        return;
      }
      if (fs.existsSync(missPath)) {
        const ageMs = Date.now() - fs.statSync(missPath).mtimeMs;
        if (ageMs < 24 * 60 * 60 * 1000) {
          sendFallback();
          return;
        }
      }

      // Disallow redirects to prevent open-redirect SSRF off enablebanking.com
      const upstream = await fetch(targetUrl, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!upstream.ok) {
        fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(missPath, "", { encoding: "utf8", mode: 0o600 });
        pruneLogoCache(cacheDir);
        sendFallback();
        return;
      }

      const buf = await readStreamWithLimit(upstream.body, MAX_LOGO_BYTES);
      const detected = buf ? detectSafeRasterImage(buf) : null;
      if (!buf || !detected) {
        // Reject SVG / invalid / oversized payloads and cache a short miss marker
        fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(missPath, "", { encoding: "utf8", mode: 0o600 });
        pruneLogoCache(cacheDir);
        sendFallback();
        return;
      }

      fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
      const outFile =
        detected.ext === "webp"
          ? webpPath
          : detected.ext === "jpg"
            ? jpgPath
            : pngPath;
      fs.writeFileSync(outFile, buf, { mode: 0o600 });
      pruneLogoCache(cacheDir);

      res.writeHead(200, logoHeaders(detected.mime, 604800));
      res.end(buf);
    } catch {
      sendFallback();
    }
  }

  private async handleListBanks(
    url: URL,
    res: http.ServerResponse
  ): Promise<void> {
    if (!this.ctx.enableBanking.isConfigured()) {
      sendJson(res, 400, { error: "Enable Banking is not configured yet." });
      return;
    }
    const country = (url.searchParams.get("country")?.trim() || "RO").toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) {
      sendJson(res, 400, { error: "country must be a 2-letter ISO code (e.g. RO, GB)." });
      return;
    }
    const search = url.searchParams.get("search")?.trim() || undefined;
    const banks = await this.ctx.enableBanking.listBanks(country, search);
    sendJson(res, 200, { country, banks });
  }

  private async handleStartBankConnect(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    if (!this.ctx.enableBanking.isConfigured()) {
      sendJson(res, 400, { error: "Enable Banking is not configured yet." });
      return;
    }
    const body = await readJsonBody<{
      bankName?: string;
      country?: string;
      psuType?: "personal" | "business";
      entityId?: string;
    }>(req);

    if (!body.bankName || !body.country) {
      sendJson(res, 400, { error: "bankName and country are required." });
      return;
    }

    const targetEntity = body.entityId ? resolveEntity(this.db, body.entityId) : undefined;
    if (body.entityId && !targetEntity) {
      sendJson(res, 400, { error: `Entity not found: ${body.entityId}` });
      return;
    }

    this.pruneAuthMaps();

    const state = crypto.randomBytes(18).toString("hex");
    const effectivePsuType =
      body.psuType ?? (targetEntity?.kind === "business" ? "business" : "personal");
    const { url, validUntil } = await this.ctx.enableBanking.startAuth({
      bankName: body.bankName,
      country: body.country,
      psuType: effectivePsuType,
      state,
    });

    this.pendingAuths.set(state, {
      state,
      bankName: body.bankName,
      country: body.country.toUpperCase(),
      validUntil,
      defaultEntityId: targetEntity?.id,
      createdAt: Date.now(),
    });
    this.watchRelay(state);

    const qrSvg = await QRCode.toString(url, {
      type: "svg",
      margin: 1,
      color: { dark: "#0A0A0A", light: "#FFFFFF" },
    });

    sendJson(res, 200, {
      authUrl: url,
      qrSvg,
      state,
      validUntil,
      redirectUri: this.config.enableBanking.redirectUri,
      autoCallbackActive: this.isAutoCallbackReady(),
      // With the relay, an approval finished on the phone comes back by itself: lead with the QR code.
      phoneReady: this.relayActive(),
    });
  }

  /** The relay only serves the hosted redirect page; a custom redirect URL never goes through it. */
  private relayActive(): boolean {
    return Boolean(
      this.config.relayUrl &&
        this.config.enableBanking.redirectUri.trim().startsWith(DEFAULT_REDIRECT_URI)
    );
  }

  /**
   * Waits for the approval to come back through the relay: that is the path when the user
   * finishes at the bank on another device, where the redirect page cannot reach 127.0.0.1.
   * Stops as soon as the approval is no longer pending (done, failed, expired or cancelled).
   */
  private watchRelay(state: string): void {
    if (!this.relayActive()) return;
    const relayUrl = this.config.relayUrl;
    const startedAt = Date.now();
    const tick = async (): Promise<void> => {
      this.relayWatchers.delete(state);
      if (this.stopped || !this.pendingAuths.has(state)) return;
      if (Date.now() - startedAt > RELAY_WATCH_MS) return;
      try {
        const arrived = await takeRelaySlot(relayUrl, state);
        if (arrived && !this.stopped && this.pendingAuths.has(state)) {
          if ("code" in arrived) {
            await this.settleAuth(state, arrived.code);
          } else {
            // The approval ended on the other device without a code: stop the wait and say why.
            this.pendingAuths.delete(state);
            this.completedAuths.set(state, {
              status: "error",
              error:
                arrived.error === "access_denied"
                  ? "The approval was cancelled. Nothing was shared."
                  : `The bank did not finish the approval (${arrived.detail || arrived.error}). Try again; if it happens twice, the bank's connection is having trouble.`,
              completedAt: Date.now(),
            });
          }
          return;
        }
      } catch {
        // Relay unreachable for a moment: the next tick tries again, and the direct redirect still works.
      }
      if (this.stopped || !this.pendingAuths.has(state)) return;
      const timer = setTimeout(() => void tick(), RELAY_POLL_MS);
      timer.unref();
      this.relayWatchers.set(state, timer);
    };
    const first = setTimeout(() => void tick(), RELAY_POLL_MS);
    first.unref();
    this.relayWatchers.set(state, first);
  }

  /** Exchanges the code once and records the outcome the UI is polling for. */
  private settleAuth(state: string, code: string): Promise<CompletedWizardAuth> {
    const running = this.settlingAuths.get(state);
    if (running) return running;
    const settle = (async (): Promise<CompletedWizardAuth> => {
      let done: CompletedWizardAuth;
      try {
        const result = await this.completeExchange(code, state);
        done = {
          status: "success",
          bankName: result.bankName,
          accountsSynced: result.accountsSynced,
          transactionsAdded: result.transactionsAdded,
          completedAt: Date.now(),
        };
      } catch (err) {
        done = {
          status: "error",
          error: err instanceof Error ? err.message : String(err),
          completedAt: Date.now(),
        };
      }
      this.completedAuths.set(state, done);
      this.settlingAuths.delete(state);
      return done;
    })();
    this.settlingAuths.set(state, settle);
    return settle;
  }

  private isAutoCallbackReady(): boolean {
    if (this.httpsCallbackUrl) return true;
    if (this.relayActive()) return true;
    const uri = this.config.enableBanking.redirectUri.trim();
    return (
      uri.startsWith(DEFAULT_REDIRECT_URI) &&
      (this.actualPort === 8788 || this.actualPort === 8787)
    );
  }

  private async completeExchange(
    code: string,
    state: string | null
  ): Promise<{
    connectionId: string;
    bankName: string;
    accountsSynced: number;
    transactionsAdded: number;
  }> {
    const pending = state ? this.pendingAuths.get(state) : undefined;
    if (state && pending) {
      this.pendingAuths.delete(state);
    }

    const session = await this.ctx.enableBanking.exchangeCode(code);
    const conn = this.ctx.syncService.saveEnableBankingConnection({
      sessionId: session.sessionId,
      bankName: session.bankName || pending?.bankName || "Connected Bank",
      country: session.country || pending?.country || "EU",
      validUntil: session.validUntil ?? pending?.validUntil ?? null,
      rawAccounts: session.accounts,
      defaultEntityId: pending?.defaultEntityId,
    });

    const syncRes = await this.ctx.syncService.syncConnection(conn.id, {
      force: true,
      daysBack: 90,
    });

    return {
      connectionId: conn.id,
      bankName: conn.bank_name,
      accountsSynced: syncRes.accountsSynced,
      transactionsAdded: syncRes.transactionsAdded,
    };
  }

  private async handleCompleteBankConnect(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      callbackUrlOrCode?: string;
      state?: string;
    }>(req);
    if (!body.callbackUrlOrCode) {
      sendJson(res, 400, { error: "callbackUrlOrCode is required." });
      return;
    }

    this.pruneAuthMaps();
    const { code, state: parsedState } = parseCallbackInput(body.callbackUrlOrCode);
    const effectiveState = parsedState ?? body.state?.trim() ?? null;

    if (effectiveState && !this.pendingAuths.has(effectiveState)) {
      sendJson(res, 400, {
        error: "Invalid or expired OAuth state. Please start the bank connection again.",
      });
      return;
    }

    if (!effectiveState && this.pendingAuths.size > 0) {
      sendJson(res, 400, {
        error: "Missing OAuth state. Paste the full callback URL (including state=) instead of only the code.",
      });
      return;
    }

    const result = await this.completeExchange(code, effectiveState);
    if (effectiveState) {
      this.completedAuths.set(effectiveState, {
        status: "success",
        bankName: result.bankName,
        accountsSynced: result.accountsSynced,
        transactionsAdded: result.transactionsAdded,
        completedAt: Date.now(),
      });
    }
    sendJson(res, 200, result);
  }

  private async handleOAuthCallback(
    url: URL,
    res: http.ServerResponse
  ): Promise<void> {
    this.pruneAuthMaps();
    const error = url.searchParams.get("error");
    const errorDesc = url.searchParams.get("error_description");
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");

    if (error || !code) {
      const errText = (errorDesc || error || "Missing code").slice(0, 200);
      if (state && this.pendingAuths.has(state)) {
        this.pendingAuths.delete(state);
        this.completedAuths.set(state, {
          status: "error",
          error: errText,
          completedAt: Date.now(),
        });
      }
      const msg = encodeURIComponent(errText);
      res.writeHead(302, { Location: `${this.baseUrl}/?step=banks&error=${msg}` });
      res.end();
      return;
    }

    // The same approval may already have arrived through the relay: show its outcome instead of an error.
    const already = state
      ? (await this.settlingAuths.get(state)) ?? this.completedAuths.get(state)
      : undefined;
    if (!state || (!already && !this.pendingAuths.has(state))) {
      const msg = encodeURIComponent(
        "Expired or unknown OAuth state. Please start the bank connection again from bilan."
      );
      res.writeHead(302, { Location: `${this.baseUrl}/?step=banks&error=${msg}` });
      res.end();
      return;
    }

    const done = already ?? (await this.settleAuth(state, code));
    if (done.status === "success") {
      const q = new URLSearchParams({
        step: "banks",
        connected: done.bankName ?? "Bank",
        accounts: String(done.accountsSynced ?? 0),
        tx: String(done.transactionsAdded ?? 0),
      });
      res.writeHead(302, { Location: `${this.baseUrl}/?${q.toString()}` });
    } else {
      const msg = encodeURIComponent(done.error ?? "Bank connection failed.");
      res.writeHead(302, { Location: `${this.baseUrl}/?step=banks&error=${msg}` });
    }
    res.end();
  }

  private async handleSync(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{ connectionId?: string; force?: boolean }>(req);
    if (body.connectionId) {
      const one = await this.ctx.syncService.syncConnection(body.connectionId, {
        force: body.force ?? true,
      });
      sendJson(res, 200, { results: [one] });
      return;
    }
    const results = await this.ctx.syncService.syncAll({
      force: body.force ?? true,
    });
    sendJson(res, 200, { results });
  }

  private async handleImportCsv(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      csvContent?: string;
      bankName?: string;
      accountAlias?: string;
      currency?: string;
      currentBalance?: number;
      entityId?: string;
    }>(req);

    if (!body.csvContent || !body.bankName || !body.accountAlias || !body.currency) {
      sendJson(res, 400, {
        error: "csvContent, bankName, accountAlias, and currency are required.",
      });
      return;
    }

    const currency = assertValidCurrencyCode(body.currency);
    // Parse directly in memory — never spill bank statements into shared os.tmpdir()
    const result = await this.ctx.syncService.importCsv({
      csvContent: body.csvContent,
      bankName: body.bankName.trim(),
      accountAlias: body.accountAlias.trim(),
      currency,
      entityId: body.entityId?.trim() || undefined,
      currentBalance:
        typeof body.currentBalance === "number" &&
        Number.isFinite(body.currentBalance)
          ? body.currentBalance
          : undefined,
    });
    sendJson(res, 200, result);
  }

  private async handleImportStatement(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      csvContent?: string;
      pdfBase64?: string;
      fileName?: string;
      accountId?: string;
      bankName?: string;
      accountAlias?: string;
      currency?: string;
      currentBalance?: number;
      entityId?: string;
      password?: string;
      openingBalance?: number;
      closingBalance?: number;
      dryRun?: boolean;
      createOnly?: boolean;
    }>(req, MAX_STATEMENT_BODY_BYTES);

    const csvContent = typeof body.csvContent === "string" ? body.csvContent : undefined;
    const pdfBase64Raw = typeof body.pdfBase64 === "string" ? body.pdfBase64 : undefined;
    if ((body.csvContent !== undefined && !csvContent) || (body.pdfBase64 !== undefined && !pdfBase64Raw)) {
      sendJson(res, 400, { error: "csvContent and pdfBase64 must be non-empty strings when provided." });
      return;
    }
    if (!csvContent && !pdfBase64Raw) {
      sendJson(res, 400, { error: "Provide either csvContent or pdfBase64." });
      return;
    }
    const accountId = typeof body.accountId === "string" ? body.accountId.trim() || undefined : undefined;
    const bankName = typeof body.bankName === "string" ? body.bankName.trim() || undefined : undefined;
    const accountAlias = typeof body.accountAlias === "string" ? body.accountAlias.trim() || undefined : undefined;
    const currencyRaw = typeof body.currency === "string" ? body.currency.trim() || undefined : undefined;
    const entityId = typeof body.entityId === "string" ? body.entityId.trim() || undefined : undefined;
    const fileName = typeof body.fileName === "string" ? body.fileName.trim() || undefined : undefined;
    const password = typeof body.password === "string" ? body.password : undefined;

    if (!accountId && (!bankName || !accountAlias || !currencyRaw)) {
      sendJson(res, 400, {
        error: "Provide either accountId (existing account) OR bankName + accountAlias + currency.",
      });
      return;
    }

    if (csvContent && Buffer.byteLength(csvContent, "utf8") > 5 * 1024 * 1024) {
      sendJson(res, 413, { error: "CSV statement exceeds the 5 MB safety limit." });
      return;
    }

    let fileBuffer: Buffer | undefined;
    if (pdfBase64Raw) {
      const stripped = pdfBase64Raw
        .replace(/^data:application\/pdf;base64,/i, "")
        .replace(/\s+/g, "");
      if (!stripped || stripped.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(stripped)) {
        sendJson(res, 400, { error: "Invalid base64 encoding in pdfBase64." });
        return;
      }
      fileBuffer = Buffer.from(stripped, "base64");
      if (fileBuffer.length === 0) {
        sendJson(res, 400, { error: "Decoded PDF file is empty." });
        return;
      }
      if (fileBuffer.length > 15 * 1024 * 1024) {
        sendJson(res, 413, { error: "PDF statement exceeds the 15 MB safety limit." });
        return;
      }
    }

    const result = await this.ctx.syncService.importStatement({
      csvContent,
      fileBuffer,
      fileName: fileName || (fileBuffer ? "statement.pdf" : "statement.csv"),
      fileFormat: fileBuffer ? "pdf" : "csv",
      accountId,
      bankName,
      accountAlias,
      currency: currencyRaw ? assertValidCurrencyCode(currencyRaw) : undefined,
      entityId,
      password,
      openingBalance:
        typeof body.openingBalance === "number" && Number.isFinite(body.openingBalance)
          ? body.openingBalance
          : undefined,
      closingBalance:
        typeof body.closingBalance === "number" && Number.isFinite(body.closingBalance)
          ? body.closingBalance
          : undefined,
      currentBalance:
        typeof body.currentBalance === "number" && Number.isFinite(body.currentBalance)
          ? body.currentBalance
          : undefined,
      dryRun: Boolean(body.dryRun),
      createOnly: body.createOnly === true,
    });
    sendJson(res, 200, result);
  }

  private getAutoSyncOpts() {
    return {
      homeDir: this.config.homeDir,
      userHome: this.options.autosyncUserHome,
      skipLaunchctl: this.options.skipLaunchctl,
    };
  }

  private buildAutoSyncPayload(runLimit = 12) {
    return {
      ...getAutoSyncStatus(this.getAutoSyncOpts()),
      recentRuns: listRecentSyncRuns(this.db, runLimit),
    };
  }

  private handleGetAutoSync(res: http.ServerResponse): void {
    sendJson(res, 200, this.buildAutoSyncPayload(12));
  }

  private async handleSetAutoSync(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{ enabled?: boolean; preset?: string }>(req);
    if (typeof body.enabled !== "boolean") {
      sendJson(res, 400, { error: "enabled (boolean) is required." });
      return;
    }
    if (body.enabled) {
      const preset = normalizePreset(body.preset ?? "2x");
      enableAutoSync(preset, this.getAutoSyncOpts());
    } else {
      disableAutoSync(this.getAutoSyncOpts());
    }
    sendJson(res, 200, this.buildAutoSyncPayload(12));
  }

  private parseValidatedIsoDate(raw: string | null, name: string): string | undefined {
    const val = raw?.trim();
    if (!val) return undefined;
    if (!isValidIsoDate(val)) {
      throw new HttpValidationError(400, `Invalid ${name} '${val}'. Expected YYYY-MM-DD.`);
    }
    return val;
  }

  private parseTransactionFilter(url: URL, defaultLimit = 50): TransactionFilter {
    const p = url.searchParams;
    const rawDir = p.get("direction")?.trim().toLowerCase();
    const direction =
      rawDir === "debit" || rawDir === "credit" ? rawDir : undefined;
    const limitRaw = p.get("limit");
    const offsetRaw = p.get("offset");
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : defaultLimit;
    const offset = offsetRaw ? Number.parseInt(offsetRaw, 10) : 0;
    const incTransfers = p.get("includeInternalTransfers");

    return {
      entity: p.get("entity")?.trim() || undefined,
      accountId: p.get("accountId")?.trim() || undefined,
      bankName: p.get("bankName")?.trim() || undefined,
      category: p.get("category")?.trim() || undefined,
      tag: p.get("tag")?.trim() || undefined,
      search: p.get("search")?.trim() || undefined,
      dateFrom: this.parseValidatedIsoDate(p.get("dateFrom"), "dateFrom"),
      dateTo: this.parseValidatedIsoDate(p.get("dateTo"), "dateTo"),
      direction,
      onlyUncategorized: p.get("onlyUncategorized") === "true" || p.get("onlyUncategorized") === "1",
      includeInternalTransfers:
        incTransfers === "false" || incTransfers === "0" ? false : true,
      limit: Number.isFinite(limit) ? limit : defaultLimit,
      offset: Number.isFinite(offset) && offset >= 0 ? offset : 0,
    };
  }

  private handleGetTransactions(url: URL, res: http.ServerResponse): void {
    const filter = this.parseTransactionFilter(url, 50);
    const result = queryTransactions(this.db, filter);
    sendJson(res, 200, {
      ...result,
      baseCurrency: this.config.baseCurrency,
      categories: listKnownCategories(this.db),
    });
  }

  private async handleUpdateTransaction(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      transactionId?: unknown;
      category?: unknown;
      clearSplits?: unknown;
      tags?: unknown;
      notes?: unknown;
      isInternalTransfer?: unknown;
      createRule?: {
        matchMerchant?: unknown;
        name?: unknown;
      } | null;
    }>(req);

    if (typeof body.transactionId !== "string" || !body.transactionId.trim()) {
      sendJson(res, 400, { error: "transactionId is required." });
      return;
    }
    if (
      body.category !== undefined &&
      body.category !== null &&
      typeof body.category !== "string"
    ) {
      sendJson(res, 400, { error: "category must be a string or null." });
      return;
    }
    if (body.notes !== undefined && body.notes !== null && typeof body.notes !== "string") {
      sendJson(res, 400, { error: "notes must be a string or null." });
      return;
    }
    if (
      body.tags !== undefined &&
      (!Array.isArray(body.tags) || !body.tags.every((t) => typeof t === "string"))
    ) {
      sendJson(res, 400, { error: "tags must be an array of strings." });
      return;
    }

    const txId = body.transactionId.trim();
    const existingTx = this.db.get<{ id: string; amount: number }>(
      `SELECT id, amount FROM transactions WHERE id = ?`,
      [txId]
    );
    if (!existingTx) {
      sendJson(res, 404, { error: "Transaction not found." });
      return;
    }

    const cleanCat =
      body.category === undefined
        ? undefined
        : body.category === null || body.category.trim() === ""
          ? null
          : body.category.trim();

    const cleanNotes =
      body.notes === undefined
        ? undefined
        : body.notes === null || body.notes.trim() === ""
          ? null
          : body.notes.trim();

    const cleanTags = Array.isArray(body.tags) ? (body.tags as string[]) : undefined;

    // Validate auto-rule pattern BEFORE mutating if requested
    let safeRulePattern: string | null = null;
    const rawMatchMerchant =
      body.createRule && typeof body.createRule.matchMerchant === "string"
        ? body.createRule.matchMerchant.trim()
        : "";
    if (rawMatchMerchant && cleanCat) {
      // Strip slashes so UI auto-rules are strictly safe literal substrings (never regex)
      const stripped = rawMatchMerchant
        .replace(/^\/+|\/+[gimsuy]*$/g, "")
        .replace(/\//g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (stripped.length < 3 || GENERIC_AUTO_RULE_TOKENS.has(stripped.toLowerCase())) {
        sendJson(res, 400, {
          error:
            `Auto-rule pattern '${stripped || rawMatchMerchant}' is too generic. Use at least 3 specific merchant characters.`,
        });
        return;
      }
      safeRulePattern = stripped;
    }

    let tagRes: { updated: number };
    let ruleCreated: { id: number; name: string } | null = null;
    let rulesMatched = 0;

    try {
      // Run transaction edit + optional rule creation atomically so a P2P rule guard failure rolls back cleanly
      const outcome = this.db.transaction(() => {
        const resTag = tagTransactions(this.db, [
          {
            transactionId: txId,
            category: cleanCat,
            clearSplits: body.clearSplits === true,
            replaceTags: cleanTags,
            notes: cleanNotes,
            isInternalTransfer:
              typeof body.isInternalTransfer === "boolean"
                ? body.isInternalTransfer
                : undefined,
            source: "manual",
          },
        ]);

        let createdRule: { id: number; name: string } | null = null;
        let matched = 0;
        if (safeRulePattern && cleanCat) {
          const rawRuleName =
            body.createRule && typeof body.createRule.name === "string"
              ? body.createRule.name.trim()
              : "";
          const ruleName = rawRuleName || `${safeRulePattern} -> ${cleanCat}`;
          const matchDirection: "debit" | "credit" =
            existingTx.amount < 0 ? "debit" : "credit";
          const rule = createRule(this.db, {
            name: ruleName,
            priority: 40,
            matchMerchant: safeRulePattern,
            matchDirection,
            setCategory: cleanCat,
            addTags: cleanTags ?? [],
            setInternalTransfer:
              typeof body.isInternalTransfer === "boolean" && body.isInternalTransfer
                ? true
                : null,
          });
          const applied = applyRules(this.db);
          createdRule = { id: rule.id, name: rule.name };
          matched = applied.matched;
        }
        return { resTag, createdRule, matched };
      });
      tagRes = outcome.resTag;
      ruleCreated = outcome.createdRule;
      rulesMatched = outcome.matched;
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    sendJson(res, 200, {
      updated: tagRes.updated,
      ruleCreated,
      rulesMatched,
      categories: listKnownCategories(this.db),
    });
  }

  private resolveReportPeriod(url: URL): {
    months: number;
    dateFrom?: string;
    dateTo?: string;
    budgetMonth: string;
  } {
    const p = url.searchParams;
    const monthsRaw = Number.parseInt(p.get("months") ?? "3", 10);
    const months = Number.isFinite(monthsRaw)
      ? Math.min(Math.max(monthsRaw, 1), 24)
      : 3;
    const dateFrom = this.parseValidatedIsoDate(p.get("dateFrom"), "dateFrom");
    const dateTo = this.parseValidatedIsoDate(p.get("dateTo"), "dateTo");
    const rawBudgetMonth = p.get("budgetMonth")?.trim();
    const budgetMonth =
      rawBudgetMonth || (dateTo ? dateTo.slice(0, 7) : formatLocalMonth());
    if (!isValidYearMonth(budgetMonth)) {
      throw new HttpValidationError(
        400,
        `Invalid budgetMonth '${budgetMonth}'. Expected YYYY-MM.`
      );
    }
    return { months, dateFrom, dateTo, budgetMonth };
  }

  private handleGetReports(url: URL, res: http.ServerResponse): void {
    const entity = url.searchParams.get("entity")?.trim() || undefined;
    const { months, dateFrom, dateTo, budgetMonth } = this.resolveReportPeriod(url);

    const cashflow = getCashflowReport(this.db, this.config.baseCurrency, {
      months,
      dateFrom,
      dateTo,
      entity,
    });
    const moneyFlow = getMoneyFlowReport(
      this.db,
      this.ctx.fx,
      this.config.baseCurrency,
      {
        dateFrom: cashflow.period.dateFrom,
        dateTo: cashflow.period.dateTo,
        entity,
      }
    );
    const recurring = detectRecurringExpenses(
      this.db,
      this.config.baseCurrency,
      Math.max(6, months),
      entity,
      this.ctx.fx
    );
    const budgets = evaluateBudgets(
      this.db,
      this.ctx.fx,
      this.config.baseCurrency,
      budgetMonth,
      entity
    );
    const entityBreakdown = getEntityPeriodBreakdown(this.db, {
      dateFrom: cashflow.period.dateFrom,
      dateTo: cashflow.period.dateTo,
      entity,
    });
    const uncategorizedCount = entityBreakdown.reduce(
      (s, e) => s + e.uncategorizedCount,
      0
    );

    sendJson(res, 200, {
      baseCurrency: this.config.baseCurrency,
      budgetMonth,
      cashflow,
      moneyFlow,
      recurring,
      budgets,
      entityBreakdown,
      uncategorizedCount,
      categories: listKnownCategories(this.db),
    });
  }

  private async handleUpdateAccount(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      accountId?: string;
      alias?: string;
      entityId?: string;
      accountType?: string;
      isPrimary?: boolean;
      notes?: string | null;
      includeInNetWorth?: boolean;
      hidden?: boolean;
    }>(req);

    const accountId = typeof body.accountId === "string" ? body.accountId.trim() : "";
    if (!accountId) {
      sendJson(res, 400, { error: "accountId is required." });
      return;
    }

    const existing = this.db.get<AccountRow>(
      `SELECT * FROM accounts WHERE id = ?`,
      [accountId]
    );
    if (!existing) {
      sendJson(res, 404, { error: `Account not found: ${accountId}` });
      return;
    }

    const isManagedCashWallet =
      existing.connection_id === "cash:wallet" || existing.account_type === "cash";

    let nextType = existing.account_type;
    if (body.accountType !== undefined) {
      if (typeof body.accountType !== "string") {
        sendJson(res, 400, { error: "accountType must be a string." });
        return;
      }
      const candidate = body.accountType.trim().toLowerCase() as AccountType;
      if (!ACCOUNT_TYPES.includes(candidate)) {
        sendJson(res, 400, {
          error: `Invalid accountType '${body.accountType}'. Use one of: ${ACCOUNT_TYPES.join(", ")}.`,
        });
        return;
      }
      if (isManagedCashWallet && candidate !== "cash") {
        sendJson(res, 400, { error: "Cash Wallet accounts must keep accountType 'cash'." });
        return;
      }
      if (!isManagedCashWallet && candidate === "cash") {
        sendJson(res, 400, { error: "Only the managed Cash Wallet can have accountType 'cash'." });
        return;
      }
      nextType = candidate;
    }

    let nextAlias = existing.alias;
    if (body.alias !== undefined) {
      if (typeof body.alias !== "string") {
        sendJson(res, 400, { error: "alias must be a string." });
        return;
      }
      const trimmed = body.alias.trim().slice(0, 80);
      if (!trimmed) {
        sendJson(res, 400, { error: "Account alias cannot be empty." });
        return;
      }
      nextAlias = trimmed;
    }

    const nextNotes =
      body.notes === undefined
        ? existing.notes
        : body.notes === null || (typeof body.notes === "string" && !body.notes.trim())
          ? null
          : typeof body.notes === "string"
            ? body.notes.trim().slice(0, 300)
            : existing.notes;

    const nextIsPrimary =
      typeof body.isPrimary === "boolean"
        ? body.isPrimary
          ? 1
          : 0
        : existing.is_primary;
    const nextInclude =
      typeof body.includeInNetWorth === "boolean"
        ? body.includeInNetWorth
          ? 1
          : 0
        : existing.include_in_net_worth;
    const nextHidden =
      typeof body.hidden === "boolean" ? (body.hidden ? 1 : 0) : existing.hidden;

    if (typeof body.entityId === "string" && body.entityId.trim()) {
      if (isManagedCashWallet) {
        const targetEnt = resolveEntity(this.db, body.entityId.trim());
        if (!targetEnt || targetEnt.id !== existing.entity_id) {
          sendJson(res, 400, { error: "Cash Wallet accounts cannot be moved across entities." });
          return;
        }
      } else {
        assignAccountEntity(this.db, accountId, body.entityId.trim());
      }
    }

    const now = this.db.nowIso();
    this.db.run(
      `UPDATE accounts
       SET alias = ?, account_type = ?, is_primary = ?, notes = ?,
           include_in_net_worth = ?, hidden = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextAlias,
        nextType,
        nextIsPrimary,
        nextNotes,
        nextInclude,
        nextHidden,
        now,
        accountId,
      ]
    );

    if (nextType !== "card" && nextType !== "loan") {
      this.db.run(
        `UPDATE debts SET linked_liability_account_id = NULL, updated_at = ? WHERE linked_liability_account_id = ?`,
        [now, accountId]
      );
    }

    if (existing.hidden !== nextHidden) {
      detectInternalTransfers(this.db);
    }

    const updated = this.db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [
      accountId,
    ]);
    sendJson(res, 200, {
      updated: true,
      account: updated
        ? {
            id: updated.id,
            alias: updated.alias,
            accountType: updated.account_type,
            isPrimary: Boolean(updated.is_primary),
            notes: updated.notes ?? null,
            entityId: updated.entity_id,
            includeInNetWorth: Boolean(updated.include_in_net_worth),
            hidden: Boolean(updated.hidden),
          }
        : null,
    });
  }

  private async handleUpsertBudget(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const body = await readJsonBody<{
      name?: string;
      targetType?: "category" | "tag" | "total";
      targetValue?: string | null;
      monthlyLimit?: number;
      currency?: string;
      alertThresholdPct?: number;
      entityId?: string | null;
    }>(req);

    if (!body.name?.trim()) {
      sendJson(res, 400, { error: "Budget name is required." });
      return;
    }
    if (
      body.targetType !== "category" &&
      body.targetType !== "tag" &&
      body.targetType !== "total"
    ) {
      sendJson(res, 400, { error: "targetType must be 'category', 'tag', or 'total'." });
      return;
    }
    const limit = Number(body.monthlyLimit);
    if (!Number.isFinite(limit) || limit <= 0) {
      sendJson(res, 400, { error: "monthlyLimit must be a positive number." });
      return;
    }
    const currency = body.currency?.trim()
      ? assertValidCurrencyCode(body.currency)
      : this.config.baseCurrency;

    const row = upsertBudget(
      this.db,
      {
        name: body.name.trim(),
        targetType: body.targetType,
        targetValue: body.targetValue ?? null,
        monthlyLimit: limit,
        currency,
        alertThresholdPct:
          typeof body.alertThresholdPct === "number" &&
          Number.isFinite(body.alertThresholdPct)
            ? Math.min(Math.max(body.alertThresholdPct, 10), 100)
            : 80,
        entityId: body.entityId ?? null,
      },
      this.config.baseCurrency
    );
    sendJson(res, 200, { budget: row });
  }

  private handleExport(url: URL, res: http.ServerResponse): void {
    const format = (url.searchParams.get("format") ?? "csv").trim().toLowerCase();
    const kind = (url.searchParams.get("kind") ?? "transactions").trim().toLowerCase();
    const entity = url.searchParams.get("entity")?.trim() || undefined;
    const scopeSlug =
      (entity || "all")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "all";

    if (format === "markdown" || format === "md" || kind === "report") {
      const { months, dateFrom, dateTo, budgetMonth } = this.resolveReportPeriod(url);
      const cashflow = getCashflowReport(this.db, this.config.baseCurrency, {
        months,
        dateFrom,
        dateTo,
        entity,
      });
      const recurring = detectRecurringExpenses(
        this.db,
        this.config.baseCurrency,
        Math.max(6, months),
        entity,
        this.ctx.fx
      );
      const budgets = evaluateBudgets(
        this.db,
        this.ctx.fx,
        this.config.baseCurrency,
        budgetMonth,
        entity
      );
      const entityBreakdown = getEntityPeriodBreakdown(this.db, {
        dateFrom: cashflow.period.dateFrom,
        dateTo: cashflow.period.dateTo,
        entity,
      });
      const singleEntity = entity ? resolveEntity(this.db, entity) : undefined;

      if (format === "csv") {
        const { rows, truncated, totalMatches } = this.fetchAllExportTransactions({
          entity,
          dateFrom: cashflow.period.dateFrom,
          dateTo: cashflow.period.dateTo,
          includeInternalTransfers: false,
        });
        const csv = formatTransactionsCsv(rows);
        const filename = safeDownloadFilename(
          `bilan-${scopeSlug}-${cashflow.period.dateFrom}_to_${cashflow.period.dateTo}.csv`
        );
        const headers: Record<string, string> = {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Bilan-Total-Rows": String(totalMatches),
        };
        if (truncated) headers["X-Bilan-Truncated"] = "true";
        res.writeHead(200, headers);
        res.end(csv);
        return;
      }

      const md = formatReportMarkdown({
        baseCurrency: this.config.baseCurrency,
        entityScope: cashflow.entityScope,
        entityMeta: singleEntity
          ? {
              country: singleEntity.country,
              taxId: singleEntity.tax_id,
              notes: singleEntity.notes,
            }
          : null,
        period: cashflow.period,
        totals: cashflow.totals,
        entityBreakdown,
        monthly: cashflow.monthly,
        expensesByCategory: cashflow.expensesByCategory,
        topMerchants: cashflow.topMerchants,
        budgets,
        recurring,
      });
      const filename = safeDownloadFilename(
        `bilan-report-${scopeSlug}-${cashflow.period.dateFrom}_to_${cashflow.period.dateTo}.md`
      );
      res.writeHead(200, {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      });
      res.end(md);
      return;
    }

    // Default: CSV export of filtered transactions
    const filter = this.parseTransactionFilter(url, 250);
    const { rows, truncated, totalMatches } = this.fetchAllExportTransactions(filter);
    const csv = formatTransactionsCsv(rows);
    const dateStamp = formatLocalDate();
    const filename = safeDownloadFilename(`bilan-transactions-${scopeSlug}-${dateStamp}.csv`);
    const headers: Record<string, string> = {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Bilan-Total-Rows": String(totalMatches),
    };
    if (truncated) headers["X-Bilan-Truncated"] = "true";
    res.writeHead(200, headers);
    res.end(csv);
  }

  private fetchAllExportTransactions(filter: TransactionFilter): {
    rows: ReturnType<typeof queryTransactions>["transactions"];
    truncated: boolean;
    totalMatches: number;
  } {
    const out: ReturnType<typeof queryTransactions>["transactions"] = [];
    const batchSize = 250;
    let offset = 0;
    let totalMatches = 0;
    while (offset < MAX_EXPORT_ROWS) {
      const page = queryTransactions(this.db, {
        ...filter,
        limit: batchSize,
        offset,
      });
      totalMatches = page.totalMatches;
      out.push(...page.transactions);
      if (page.returned < batchSize || out.length >= page.totalMatches) break;
      offset += batchSize;
    }
    return {
      rows: out,
      truncated: totalMatches > out.length,
      totalMatches,
    };
  }
}
