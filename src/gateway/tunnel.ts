import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";

export type TunnelState = "stopped" | "starting" | "running" | "error";

export interface TunnelStatus {
  state: TunnelState;
  mode: "quick" | "named" | null;
  publicUrl: string | null;
  mcpUrl: string | null;
  sseUrl: string | null;
  cloudflaredInstalled: boolean;
  cloudflaredPath: string | null;
  startedAt: string | null;
  lastError: string | null;
}

const TRY_CLOUDFLARE_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const QUICK_TUNNEL_STARTUP_TIMEOUT_MS = 22_000;

export function detectCloudflaredBinary(): string | null {
  const knownPaths = [
    "/opt/homebrew/bin/cloudflared",
    "/usr/local/bin/cloudflared",
    "/usr/bin/cloudflared",
  ];
  for (const candidate of knownPaths) {
    try {
      if (fs.existsSync(candidate)) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {
      // Try next path
    }
  }
  try {
    const resolved = execFileSync("which", ["cloudflared"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (resolved && fs.existsSync(resolved)) {
      return resolved;
    }
  } catch {
    // Not in PATH
  }
  return null;
}

/**
 * Manages a Cloudflare Tunnel (`cloudflared`) pointing strictly at the isolated
 * loopback MCP HTTP Gateway (`http://127.0.0.1:<port>`), NEVER the Setup Wizard.
 *
 * Supports:
 * - Zero-config Quick Tunnels (`https://<random>.trycloudflare.com`)
 * - Optional Named Tunnels when `CLOUDFLARE_TUNNEL_TOKEN` is supplied via env
 */
export class CloudflareTunnelManager {
  private child: ChildProcess | null = null;
  private state: TunnelState = "stopped";
  private mode: "quick" | "named" | null = null;
  private publicUrl: string | null = null;
  private startedAt: string | null = null;
  private lastError: string | null = null;
  private stopping = false;
  private readonly onProcessExit: () => void;

  constructor() {
    this.onProcessExit = () => {
      if (this.child && !this.child.killed) {
        try {
          this.child.kill("SIGTERM");
        } catch {
          // Ignore exit cleanup errors
        }
      }
    };
  }

  getStatus(): TunnelStatus {
    const bin = detectCloudflaredBinary();
    const base = this.publicUrl ? this.publicUrl.replace(/\/+$/, "") : null;
    return {
      state: this.state,
      mode: this.mode,
      publicUrl: base,
      mcpUrl: base ? `${base}/mcp` : null,
      sseUrl: base ? `${base}/sse` : null,
      cloudflaredInstalled: bin !== null,
      cloudflaredPath: bin,
      startedAt: this.startedAt,
      lastError: this.lastError,
    };
  }

  async start(
    targetPort: number,
    options?: {
      namedToken?: string;
      namedPublicUrl?: string;
    }
  ): Promise<TunnelStatus> {
    if (this.state === "running" && this.child && !this.child.killed) {
      return this.getStatus();
    }
    if (this.child) {
      await this.stop();
    }

    const bin = detectCloudflaredBinary();
    if (!bin) {
      this.state = "error";
      this.lastError =
        "cloudflared is not installed. Install with: brew install cloudflared";
      throw new Error(this.lastError);
    }

    this.stopping = false;
    this.state = "starting";
    this.publicUrl = null;
    this.lastError = null;
    this.startedAt = null;

    const namedToken = options?.namedToken?.trim();
    const useNamed = Boolean(namedToken);
    this.mode = useNamed ? "named" : "quick";

    const args = useNamed
      ? ["tunnel", "--no-autoupdate", "run"]
      : [
          "tunnel",
          "--no-autoupdate",
          "--protocol",
          "http2",
          "--url",
          `http://127.0.0.1:${targetPort}`,
        ];

    const env: NodeJS.ProcessEnv = { ...process.env };
    if (useNamed && namedToken) {
      // Pass token via env instead of CLI args so it stays hidden from `ps`
      env.TUNNEL_TOKEN = namedToken;
    }

    const child = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    this.child = child;
    process.once("exit", this.onProcessExit);

    const startupPromise = new Promise<TunnelStatus>((resolve, reject) => {
      let settled = false;
      let tailLogs = "";

      const finishResolve = (url: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.state = "running";
        this.publicUrl = url;
        this.startedAt = new Date().toISOString();
        this.lastError = null;
        resolve(this.getStatus());
      };

      const finishReject = (message: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.state = "error";
        this.lastError = message;
        this.publicUrl = null;
        void this.stop();
        reject(new Error(message));
      };

      const onOutput = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        tailLogs = `${tailLogs}${text}`.slice(-2500);

        if (!useNamed) {
          const match = TRY_CLOUDFLARE_RE.exec(text);
          if (match?.[0]) {
            finishResolve(match[0]);
          }
        } else if (/Registered tunnel connection/i.test(text)) {
          const cleanNamedUrl =
            options?.namedPublicUrl?.trim().replace(/\/+$/, "") || null;
          finishResolve(cleanNamedUrl);
        }
      };

      child.stdout?.on("data", onOutput);
      child.stderr?.on("data", onOutput);

      child.once("error", (err) => {
        finishReject(`Failed to launch cloudflared: ${err.message}`);
      });

      child.once("exit", (code, signal) => {
        process.removeListener("exit", this.onProcessExit);
        if (this.child === child) {
          this.child = null;
        }
        if (this.stopping) {
          this.state = "stopped";
          this.publicUrl = null;
          this.startedAt = null;
          this.mode = null;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(this.getStatus());
          }
          return;
        }
        const reason = `cloudflared exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "none"}).`;
        if (!settled) {
          const hint = tailLogs.trim().split("\n").slice(-2).join(" ");
          finishReject(hint ? `${reason} ${hint}` : reason);
        } else {
          this.state = "error";
          this.lastError = reason;
          this.publicUrl = null;
        }
      });

      const timer = setTimeout(() => {
        finishReject(
          "Timed out waiting for Cloudflare Tunnel URL (22s). Check your internet connection and try again."
        );
      }, QUICK_TUNNEL_STARTUP_TIMEOUT_MS);
      timer.unref?.();
    });

    return startupPromise;
  }

  async stop(): Promise<TunnelStatus> {
    this.stopping = true;
    process.removeListener("exit", this.onProcessExit);
    const child = this.child;
    this.child = null;

    if (child && !child.killed) {
      await new Promise<void>((resolve) => {
        const forceKill = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore
          }
          resolve();
        }, 3000);
        forceKill.unref?.();

        child.once("exit", () => {
          clearTimeout(forceKill);
          resolve();
        });

        try {
          child.kill("SIGTERM");
        } catch {
          clearTimeout(forceKill);
          resolve();
        }
      });
    }

    this.state = "stopped";
    this.mode = null;
    this.publicUrl = null;
    this.startedAt = null;
    this.stopping = false;
    return this.getStatus();
  }
}
