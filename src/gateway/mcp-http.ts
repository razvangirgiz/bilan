import http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  recordAgentAudit,
  verifyAgentToken,
  type VerifiedAgentToken,
} from "../engine/tokens.js";
import { createBankMcpServer, type BankMcpContext } from "../server.js";

export interface McpHttpGatewayOptions {
  getContext: () => BankMcpContext;
  port?: number;
  host?: string;
  rateLimitPerMinute?: number;
}

export interface McpGatewayStatus {
  running: boolean;
  host: string;
  port: number;
  localMcpUrl: string;
  localSseUrl: string;
  activeSseSessions: number;
}

interface SseSessionEntry {
  transport: SSEServerTransport;
  server: McpServer;
  tokenId: string;
  tokenName: string;
  keepAlive: ReturnType<typeof setInterval>;
}

const DEFAULT_GATEWAY_PORT = 8789;
const MAX_SSE_SESSIONS = 25;
const MAX_HTTP_BODY_BYTES = 512 * 1024;
const SSE_KEEPALIVE_MS = 25_000;
const MAX_FAILED_AUTH_PER_MINUTE = 30;

/**
 * Isolated loopback HTTP MCP Gateway supporting both:
 * - Streamable HTTP (`/mcp`) — standard remote MCP transport for Hark, Grokbot,
 *   ChatGPT, Claude web, Cursor, Windsurf, VS Code, n8n, LangChain, custom apps
 * - Legacy SSE (`/sse` + `/messages`) — fallback for older MCP SSE clients
 *
 * Runs strictly on a separate port (`127.0.0.1:8789`) from the Setup Wizard (`8788`),
 * so tunneling this port NEVER exposes `.env`, `.pem` keys, bank OAuth setup, or raw DB admin.
 * Every `/mcp`, `/sse`, and `/messages` request requires a valid `bilan_sk_...` Bearer / X-API-Key token.
 */
export class McpHttpGateway {
  private readonly getContext: () => BankMcpContext;
  private readonly host: string;
  private configuredPort: number;
  private boundPort: number;
  private readonly rateLimitPerMinute: number;
  private server: http.Server | null = null;
  private readonly sseSessions = new Map<string, SseSessionEntry>();
  private readonly rateBuckets = new Map<string, number[]>();

  constructor(options: McpHttpGatewayOptions) {
    this.getContext = options.getContext;
    this.host = options.host ?? "127.0.0.1";
    const envPort = Number.parseInt(process.env.MCP_HTTP_PORT ?? "", 10);
    const fallbackPort =
      Number.isFinite(envPort) && envPort >= 0 ? envPort : DEFAULT_GATEWAY_PORT;
    this.configuredPort =
      options.port !== undefined ? options.port : fallbackPort;
    this.boundPort = this.configuredPort;
    this.rateLimitPerMinute = Math.max(1, options.rateLimitPerMinute ?? 60);
  }

  isRunning(): boolean {
    return this.server !== null && this.server.listening;
  }

  getStatus(): McpGatewayStatus {
    const port = this.boundPort || this.configuredPort;
    return {
      running: this.isRunning(),
      host: this.host,
      port,
      localMcpUrl: `http://${this.host}:${port}/mcp`,
      localSseUrl: `http://${this.host}:${port}/sse`,
      activeSseSessions: this.sseSessions.size,
    };
  }

  async start(overridePort?: number): Promise<McpGatewayStatus> {
    if (this.isRunning()) {
      return this.getStatus();
    }
    if (overridePort !== undefined) {
      this.configuredPort = overridePort;
    }

    const server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch(() => {
        if (!res.headersSent) {
          this.sendJson(res, 500, {
            error: "Internal gateway error",
          }, req);
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.configuredPort, this.host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });

    const address = server.address();
    if (address && typeof address !== "string") {
      this.boundPort = address.port;
    }
    this.server = server;
    return this.getStatus();
  }

  async stop(): Promise<void> {
    for (const [sessionId, entry] of this.sseSessions.entries()) {
      clearInterval(entry.keepAlive);
      this.sseSessions.delete(sessionId);
      try {
        await entry.transport.close();
      } catch {
        // Ignore close errors during shutdown
      }
      try {
        await entry.server.close();
      } catch {
        // Ignore close errors during shutdown
      }
    }

    const srv = this.server;
    this.server = null;
    if (!srv) return;

    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      srv.closeAllConnections?.();
    });
  }

  private setCommonHeaders(
    res: http.ServerResponse,
    isSse = false,
    req?: http.IncomingMessage
  ): void {
    const origin = typeof req?.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (origin) {
      try {
        const parsed = new URL(origin);
        if (
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
        ) {
          res.setHeader("Access-Control-Allow-Origin", origin);
          res.setHeader("Vary", "Origin");
        }
      } catch {
        // Ignore malformed Origin header
      }
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, X-API-Key, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version"
    );
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
    res.setHeader("Access-Control-Max-Age", "86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!isSse) {
      res.setHeader("Cache-Control", "no-store");
    }
  }

  private sendJson(
    res: http.ServerResponse,
    status: number,
    payload: unknown,
    req?: http.IncomingMessage
  ): void {
    this.setCommonHeaders(res, false, req);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(payload));
  }

  private extractHeaderToken(req: http.IncomingMessage): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string") {
      const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      if (match?.[1]) {
        return match[1].trim();
      }
    }
    const apiKeyHeader = req.headers["x-api-key"];
    if (typeof apiKeyHeader === "string" && apiKeyHeader.trim()) {
      return apiKeyHeader.trim();
    }
    return null;
  }

  private checkRateLimit(bucketKey: string, maxPerMinute: number): boolean {
    const now = Date.now();
    const cutoff = now - 60_000;
    const prev = this.rateBuckets.get(bucketKey) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= maxPerMinute) {
      this.rateBuckets.set(bucketKey, recent);
      return false;
    }
    recent.push(now);
    this.rateBuckets.set(bucketKey, recent);
    // Periodically bound bucket map size
    if (this.rateBuckets.size > 500) {
      for (const [k, list] of this.rateBuckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.rateBuckets.delete(k);
        }
      }
    }
    return true;
  }

  private authenticate(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
    transportLabel: "http" | "sse"
  ): VerifiedAgentToken | null {
    const rawToken = this.extractHeaderToken(req);
    const ctx = this.getContext();
    const remoteIp = req.socket.remoteAddress ?? "local";

    const rejectRateLimitedAuth = (): null => {
      this.setCommonHeaders(res, false, req);
      res.setHeader("Retry-After", "60");
      res.writeHead(429, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: "Too many authentication failures. Retry in 60 seconds.",
        })
      );
      return null;
    };

    if (!rawToken) {
      if (!this.checkRateLimit(`authfail:${remoteIp}`, MAX_FAILED_AUTH_PER_MINUTE)) {
        return rejectRateLimitedAuth();
      }
      const usedQueryToken =
        url.searchParams.has("token") ||
        url.searchParams.has("api_key") ||
        url.searchParams.has("key");
      recordAgentAudit(ctx.db, {
        tokenId: null,
        tokenName: "unauthenticated",
        transport: transportLabel,
        method: `${req.method ?? "GET"} ${url.pathname}`,
        status: "denied",
      });
      this.setCommonHeaders(res, false, req);
      res.setHeader("WWW-Authenticate", 'Bearer realm="bilan-mcp"');
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: usedQueryToken
            ? "Unauthorized. Query-string tokens are disabled for security; pass 'Authorization: Bearer <token>' or 'X-API-Key'."
            : "Unauthorized. Provide a valid bilan API key in the 'Authorization: Bearer <token>' or 'X-API-Key' header.",
        })
      );
      return null;
    }

    const verified = verifyAgentToken(ctx.db, rawToken);
    if (!verified) {
      if (!this.checkRateLimit(`authfail:${remoteIp}`, MAX_FAILED_AUTH_PER_MINUTE)) {
        return rejectRateLimitedAuth();
      }
      recordAgentAudit(ctx.db, {
        tokenId: null,
        tokenName: "invalid_key",
        transport: transportLabel,
        method: `${req.method ?? "GET"} ${url.pathname}`,
        status: "denied",
      });
      this.setCommonHeaders(res, false, req);
      res.setHeader("WWW-Authenticate", 'Bearer realm="bilan-mcp", error="invalid_token"');
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: "Invalid or revoked bilan API key.",
        })
      );
      return null;
    }

    if (!this.checkRateLimit(`tok:${verified.id}`, this.rateLimitPerMinute)) {
      this.setCommonHeaders(res, false, req);
      res.setHeader("Retry-After", "60");
      res.writeHead(429, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: `Rate limit exceeded (${this.rateLimitPerMinute} requests/minute). Retry in 60 seconds.`,
        })
      );
      return null;
    }

    return verified;
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", `http://${this.host}:${this.boundPort || 8789}`);
    const pathname = url.pathname;

    if (method === "OPTIONS") {
      this.setCommonHeaders(res, false, req);
      res.writeHead(204);
      res.end();
      return;
    }

    if (method === "GET" && (pathname === "/health" || pathname === "/")) {
      this.sendJson(res, 200, {
        ok: true,
        service: "bilan-mcp",
        transports: {
          streamableHttp: "/mcp",
          sse: "/sse",
        },
        auth: "Authorization: Bearer bilan_sk_...",
      }, req);
      return;
    }

    // ─── Streamable HTTP MCP (/mcp) ───────────────────────────────────────────
    if (pathname === "/mcp") {
      const token = this.authenticate(req, res, url, "http");
      if (!token) return;

      if (method !== "POST") {
        this.setCommonHeaders(res, false, req);
        res.setHeader("Allow", "POST, OPTIONS");
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message:
                "Stateless Streamable HTTP endpoint accepts POST. For legacy SSE clients, connect to /sse.",
            },
            id: null,
          })
        );
        return;
      }

      const ctx = this.getContext();
      const mcpServer = createBankMcpServer(ctx, {
        transport: "http",
        scope: token.scope,
        entityScope: token.entityScope,
        tokenId: token.id,
        tokenName: token.name,
      });

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        maxRequestBodySize: MAX_HTTP_BODY_BYTES,
      });

      this.setCommonHeaders(res, false, req);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        void transport.close().catch(() => {});
        void mcpServer.close().catch(() => {});
      };
      res.once("close", cleanup);

      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res);
      } catch {
        cleanup();
        if (!res.headersSent) {
          this.sendJson(res, 500, {
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: "MCP transport error",
            },
            id: null,
          }, req);
        }
      }
      return;
    }

    // ─── Legacy SSE MCP (/sse + /messages) ────────────────────────────────────
    if (pathname === "/sse" && method === "GET") {
      const token = this.authenticate(req, res, url, "sse");
      if (!token) return;

      if (this.sseSessions.size >= MAX_SSE_SESSIONS) {
        this.sendJson(res, 503, {
          error: "Too many concurrent SSE sessions. Close idle connections and retry.",
        });
        return;
      }

      const ctx = this.getContext();
      const mcpServer = createBankMcpServer(ctx, {
        transport: "sse",
        scope: token.scope,
        entityScope: token.entityScope,
        tokenId: token.id,
        tokenName: token.name,
      });

      this.setCommonHeaders(res, true, req);
      const transport = new SSEServerTransport("/messages", res);
      const sessionId = transport.sessionId;

      const keepAlive = setInterval(() => {
        if (!res.writableEnded) {
          try {
            res.write(": keepalive\n\n");
          } catch {
            // Connection already closing
          }
        }
      }, SSE_KEEPALIVE_MS);
      keepAlive.unref?.();

      const entry: SseSessionEntry = {
        transport,
        server: mcpServer,
        tokenId: token.id,
        tokenName: token.name,
        keepAlive,
      };
      this.sseSessions.set(sessionId, entry);

      res.once("close", () => {
        clearInterval(keepAlive);
        this.sseSessions.delete(sessionId);
        void mcpServer.close().catch(() => {});
      });

      // Note: McpServer.connect() automatically invokes transport.start()
      await mcpServer.connect(transport);
      return;
    }

    if (pathname === "/messages" && method === "POST") {
      const token = this.authenticate(req, res, url, "sse");
      if (!token) return;

      const sessionId = url.searchParams.get("sessionId")?.trim();
      if (!sessionId) {
        this.sendJson(res, 400, { error: "Missing sessionId query parameter." });
        return;
      }

      const session = this.sseSessions.get(sessionId);
      if (!session) {
        this.sendJson(res, 404, { error: "Unknown or expired SSE sessionId." });
        return;
      }

      if (session.tokenId !== token.id) {
        const ctx = this.getContext();
        recordAgentAudit(ctx.db, {
          tokenId: token.id,
          tokenName: token.name,
          transport: "sse",
          method: "POST /messages (session_mismatch)",
          status: "denied",
        });
        this.sendJson(res, 403, {
          error: "Forbidden: SSE session belongs to a different API key.",
        });
        return;
      }

      this.setCommonHeaders(res, false, req);
      await session.transport.handlePostMessage(req, res);
      return;
    }

    this.sendJson(res, 404, {
      error: "Not found. Use /mcp (Streamable HTTP), /sse (SSE), or /health.",
    });
  }
}
