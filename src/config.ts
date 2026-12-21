import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function findProjectRoot(startDir: string): string {
  let current = startDir;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(current, "package.json"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(startDir, "..");
}

export const PROJECT_ROOT = findProjectRoot(__dirname);
import { DEFAULT_RELAY_URL } from "./wizard/relay.js";
export const DEFAULT_REDIRECT_URI = "https://razvangirgiz.github.io/bilan/callback.html";
export const LOCAL_HTTPS_REDIRECT_URI = "https://localhost:8787/callback";

/**
 * Determines where `.env`, `secrets/`, and `data/bilan.db` live:
 * 1. Explicit `BILAN_HOME` (or legacy `BANK_MCP_HOME`) env var if set
 * 2. `PROJECT_ROOT` if a local `.env` or `data/bilan.db` already exists (local clone mode)
 * 3. `~/.bilan` (portable zero-friction mode for `npx bilan-mcp` / global installs)
 */
export function resolveHomeDir(explicitHome?: string): string {
  if (explicitHome) return path.resolve(explicitHome);
  const envHome = process.env.BILAN_HOME?.trim() || process.env.BANK_MCP_HOME?.trim();
  if (envHome) {
    return path.resolve(envHome);
  }
  if (
    fs.existsSync(path.join(PROJECT_ROOT, ".env")) ||
    fs.existsSync(path.join(PROJECT_ROOT, "data", "bilan.db"))
  ) {
    return PROJECT_ROOT;
  }
  return path.join(os.homedir(), ".bilan");
}

/**
 * Silent .env parser (never writes to stdout so MCP stdio transport stays pure).
 */
export function parseDotEnv(envPath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return result;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function enableBankingTimeoutMs(input?: string | number): number {
  const ms = Number(input);
  return Number.isInteger(ms) && ms > 0 && ms <= 300_000 ? ms : 60_000;
}

export interface AppConfig {
  homeDir: string;
  baseCurrency: string;
  dbPath: string;
  enableBanking: {
    appId: string;
    privateKeyPath: string;
    redirectUri: string;
    apiBaseUrl: string;
    timeoutMs?: number;
    configured: boolean;
  };
  /** Base URL of the bilan relay; empty turns it off. See src/wizard/relay.ts. */
  relayUrl: string;
  minSyncIntervalMinutes: number;
}

export function loadConfig(
  overrides: Partial<AppConfig> = {},
  options: { preferFileOverEnv?: boolean } = {}
): AppConfig {
  const homeDir = resolveHomeDir(overrides.homeDir);
  const fileEnv = parseDotEnv(path.join(homeDir, ".env"));

  const getVar = (key: string): string | undefined => {
    if (options.preferFileOverEnv) {
      return fileEnv[key] ?? process.env[key];
    }
    return process.env[key] ?? fileEnv[key];
  };

  const rawDbPath = overrides.dbPath ?? getVar("DB_PATH") ?? "./data/bilan.db";
  const dbPath =
    rawDbPath === ":memory:"
      ? ":memory:"
      : path.isAbsolute(rawDbPath)
        ? rawDbPath
        : path.resolve(homeDir, rawDbPath);

  const appId = getVar("ENABLE_BANKING_APP_ID")?.trim() ?? "";
  const rawKeyPath =
    getVar("ENABLE_BANKING_PRIVATE_KEY_PATH")?.trim() ??
    "./secrets/enable-banking.pem";
  const privateKeyPath = path.isAbsolute(rawKeyPath)
    ? rawKeyPath
    : path.resolve(homeDir, rawKeyPath);
  const redirectUri =
    getVar("ENABLE_BANKING_REDIRECT_URI")?.trim() ||
    DEFAULT_REDIRECT_URI;

  const configured = Boolean(appId && fs.existsSync(privateKeyPath));

  return {
    homeDir,
    baseCurrency: (
      overrides.baseCurrency ??
      getVar("BASE_CURRENCY") ??
      "RON"
    ).toUpperCase(),
    dbPath,
    enableBanking: overrides.enableBanking ?? {
      appId,
      privateKeyPath,
      redirectUri,
      timeoutMs: enableBankingTimeoutMs(getVar("BILAN_ENABLE_BANKING_TIMEOUT_MS")),
      apiBaseUrl:
        getVar("ENABLE_BANKING_API_URL")?.trim() ||
        "https://api.enablebanking.com",
      configured,
    },
    relayUrl: (overrides.relayUrl ?? getVar("BILAN_RELAY_URL") ?? DEFAULT_RELAY_URL).trim(),
    minSyncIntervalMinutes: (() => {
      if (overrides.minSyncIntervalMinutes !== undefined) {
        return Math.max(0, overrides.minSyncIntervalMinutes);
      }
      const rawMin = getVar("MIN_SYNC_INTERVAL_MINUTES");
      if (rawMin === undefined || rawMin.trim() === "") return 60;
      const parsed = Number.parseInt(rawMin, 10);
      return Number.isFinite(parsed) ? Math.max(0, parsed) : 60;
    })(),
  };
}
