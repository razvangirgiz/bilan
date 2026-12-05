import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import type { SyncService } from "../engine/sync.js";
import type { EnableBankingProvider } from "../providers/enable-banking.js";
import { ensureLocalhostTlsCert } from "../setup/local-tls.js";

interface PendingAuth {
  state: string;
  bankName: string;
  country: string;
  validUntil: string;
  defaultEntityId?: string;
  createdAt: number;
  onComplete?: (result: AuthCompletionResult) => void;
  onError?: (err: Error) => void;
}

export interface AuthCompletionResult {
  connectionId: string;
  bankName: string;
  accountsSynced: number;
  transactionsAdded: number;
}

const CALLBACK_SECURITY_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
};

/**
 * Extracts `code` and optional `state` from either a full redirect callback URL
 * (e.g. `https://localhost:8787/callback?code=abc&state=xyz`) or a raw code string.
 */
export function parseCallbackInput(rawInput: string): {
  code: string;
  state: string | null;
} {
  const trimmed = rawInput.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    const err = url.searchParams.get("error");
    if (err) {
      throw new Error(
        `Bank returned error: ${url.searchParams.get("error_description") || err}`
      );
    }
    const code = url.searchParams.get("code")?.trim();
    if (!code) {
      throw new Error("No 'code' query parameter found in the pasted callback URL.");
    }
    return {
      code,
      state: url.searchParams.get("state")?.trim() || null,
    };
  }
  if (!trimmed) {
    throw new Error("Empty callback URL / authorization code.");
  }
  return { code: trimmed, state: null };
}

/**
 * Handles Enable Banking PSD2 OAuth callbacks automatically on `127.0.0.1`:
 * - `https://localhost:<port>/callback`: spins up a local HTTPS listener using a
 *   generated self-signed localhost TLS cert (zero copy-paste required!).
 * - `http://localhost:<port>/callback`: spins up a local HTTP listener.
 * - Remote `https://...` (or if TLS/port setup fails): falls back gracefully to manual paste.
 */
export class LocalAuthCallbackServer {
  private server: http.Server | https.Server | null = null;
  private pending = new Map<string, PendingAuth>();
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly redirectUri: string,
    private readonly enableBanking: EnableBankingProvider,
    private readonly syncService: SyncService,
    private readonly homeDir?: string
  ) {}

  private isLocalhostRedirect(): { isLocal: boolean; isHttps: boolean } {
    const parsed = new URL(this.redirectUri);
    const isLocal =
      parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    return { isLocal, isHttps: parsed.protocol === "https:" };
  }

  async startBankAuth(params: {
    bankName: string;
    country: string;
    psuType?: "personal" | "business";
    consentDays?: number;
    defaultEntityId?: string;
    timeoutMs?: number;
  }): Promise<{
    authUrl: string;
    state: string;
    validUntil: string;
    callbackUrl: string;
    mode: "local_http" | "local_https" | "manual_paste";
    completion: Promise<AuthCompletionResult>;
  }> {
    if (!this.enableBanking.isConfigured()) {
      throw new Error(
        "Enable Banking is not configured yet. Set ENABLE_BANKING_APP_ID and place your .pem key at ENABLE_BANKING_PRIVATE_KEY_PATH in .env."
      );
    }

    const { isLocal, isHttps } = this.isLocalhostRedirect();
    let mode: "local_http" | "local_https" | "manual_paste" = "manual_paste";

    if (isLocal) {
      try {
        await this.ensureListening(isHttps);
        mode = isHttps ? "local_https" : "local_http";
      } catch {
        // Port busy (e.g. Setup Wizard already listening) or openssl unavailable -> manual paste still works
        mode = "manual_paste";
      }
    }

    const state = crypto.randomBytes(18).toString("hex");
    const { url, validUntil } = await this.enableBanking.startAuth({
      bankName: params.bankName,
      country: params.country,
      psuType: params.psuType ?? "personal",
      state,
      consentDays: params.consentDays,
    });

    const timeoutMs = params.timeoutMs ?? 10 * 60 * 1000;

    const completion = new Promise<AuthCompletionResult>((resolve, reject) => {
      const entry: PendingAuth = {
        state,
        bankName: params.bankName,
        country: params.country.toUpperCase(),
        validUntil,
        defaultEntityId: params.defaultEntityId,
        createdAt: Date.now(),
        onComplete: resolve,
        onError: reject,
      };
      this.pending.set(state, entry);

      const timer = setTimeout(() => {
        if (this.pending.has(state)) {
          this.pending.delete(state);
          reject(
            new Error(
              `Bank authorization timed out after ${Math.round(timeoutMs / 1000)}s.`
            )
          );
          this.scheduleCloseIfIdle();
        }
      }, timeoutMs);
      timer.unref();
    });

    if (mode !== "manual_paste") {
      this.resetIdleTimer(timeoutMs + 10_000);
    }

    return {
      authUrl: url,
      state,
      validUntil,
      callbackUrl: this.redirectUri,
      mode,
      completion,
    };
  }

  /**
   * Completes an authorization using either the full redirected URL from the browser
   * address bar or just the `code` query parameter.
   */
  async completeWithCallback(
    callbackUrlOrCode: string,
    fallbackBank?: { bankName?: string; country?: string }
  ): Promise<AuthCompletionResult> {
    const { code, state } = parseCallbackInput(callbackUrlOrCode);
    const pending = state ? this.pending.get(state) : undefined;
    if (state && pending) {
      this.pending.delete(state);
    }

    try {
      const session = await this.enableBanking.exchangeCode(code);
      const conn = this.syncService.saveEnableBankingConnection({
        sessionId: session.sessionId,
        bankName:
          session.bankName ||
          pending?.bankName ||
          fallbackBank?.bankName ||
          "Connected Bank",
        country:
          session.country || pending?.country || fallbackBank?.country || "EU",
        validUntil: session.validUntil ?? pending?.validUntil ?? null,
        rawAccounts: session.accounts,
        defaultEntityId: pending?.defaultEntityId,
      });

      const syncRes = await this.syncService.syncConnection(conn.id, {
        force: true,
        daysBack: 90,
      });

      const result: AuthCompletionResult = {
        connectionId: conn.id,
        bankName: conn.bank_name,
        accountsSynced: syncRes.accountsSynced,
        transactionsAdded: syncRes.transactionsAdded,
      };

      pending?.onComplete?.(result);
      this.scheduleCloseIfIdle();
      return result;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      pending?.onError?.(err);
      this.scheduleCloseIfIdle();
      throw err;
    }
  }

  private async ensureListening(useHttps: boolean): Promise<void> {
    if (this.server) return;

    const parsed = new URL(this.redirectUri);
    const port = parsed.port
      ? Number.parseInt(parsed.port, 10)
      : useHttps
        ? 443
        : 80;
    const expectedPath = parsed.pathname || "/callback";
    const scheme = useHttps ? "https" : "http";

    const handler = async (
      req: http.IncomingMessage,
      res: http.ServerResponse
    ) => {
      try {
        const reqUrl = new URL(req.url ?? "/", `${scheme}://localhost:${port}`);
        if (reqUrl.pathname !== expectedPath) {
          res.writeHead(404, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Not found");
          return;
        }

        const errorParam = reqUrl.searchParams.get("error");
        const errorDesc = reqUrl.searchParams.get("error_description");
        const state = reqUrl.searchParams.get("state") ?? "";
        const code = reqUrl.searchParams.get("code") ?? "";

        const pending = this.pending.get(state);
        if (!pending) {
          res.writeHead(400, CALLBACK_SECURITY_HEADERS);
          res.end(
            `<h2>Invalid or expired authorization state</h2><p>Please restart bank connection from bilan.</p>`
          );
          return;
        }

        if (errorParam || !code) {
          this.pending.delete(state);
          const errMsg = errorDesc || errorParam || "Missing authorization code";
          pending.onError?.(new Error(`Bank rejected authorization: ${errMsg}`));
          res.writeHead(400, CALLBACK_SECURITY_HEADERS);
          res.end(`<h2>Authorization failed</h2><p>${escapeHtml(errMsg)}</p>`);
          this.scheduleCloseIfIdle();
          return;
        }

        const result = await this.completeWithCallback(reqUrl.toString());

        res.writeHead(200, CALLBACK_SECURITY_HEADERS);
        res.end(
          `<!doctype html><html><body style="font-family:-apple-system,system-ui,sans-serif;background:#F4F4F5;color:#0A0A0A;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px">
            <div style="background:#FFFFFF;border:1px solid #E4E4E7;border-radius:14px;padding:28px;max-width:440px;width:100%;box-shadow:0 8px 24px -12px rgba(10,10,10,.08)">
              <h2 style="margin:0 0 8px;font-size:18px;letter-spacing:-0.02em">${escapeHtml(result.bankName)} connected</h2>
              <p style="margin:0;color:#52525B;font-size:14px">${result.accountsSynced} account(s) synced · ${result.transactionsAdded} transactions imported. You can close this tab.</p>
            </div>
          </body></html>`
        );
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        res.writeHead(500, CALLBACK_SECURITY_HEADERS);
        res.end(`<h2>Error completing bank connection</h2><pre>${escapeHtml(msg)}</pre>`);
      }
    };

    let candidate: http.Server | https.Server;
    if (useHttps) {
      if (!this.homeDir) {
        throw new Error("homeDir is required to generate localhost TLS cert.");
      }
      const tls = ensureLocalhostTlsCert(this.homeDir);
      candidate = https.createServer({ key: tls.key, cert: tls.cert }, handler);
    } else {
      candidate = http.createServer(handler);
    }

    // Assign `this.server` ONLY after listen succeeds so EADDRINUSE never leaves a dead handle
    await new Promise<void>((resolve, reject) => {
      candidate.once("error", (err) => {
        try {
          candidate.close();
        } catch {
          // ignore
        }
        reject(err);
      });
      candidate.listen(port, "127.0.0.1", () => {
        this.server = candidate;
        resolve();
      });
    });
  }

  private resetIdleTimer(ms: number): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.close();
    }, ms);
    this.idleTimer.unref();
  }

  private scheduleCloseIfIdle(): void {
    if (this.pending.size === 0) {
      setTimeout(() => {
        if (this.pending.size === 0) this.close();
      }, 1500).unref();
    }
  }

  close(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.server) {
      const srv = this.server;
      this.server = null;
      if (typeof (srv as http.Server).closeAllConnections === "function") {
        (srv as http.Server).closeAllConnections();
      }
      srv.close();
    }
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
