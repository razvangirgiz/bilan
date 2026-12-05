import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_REDIRECT_URI, parseDotEnv } from "../config.js";

const UUID_IN_FILENAME =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

const ENV_KEY_RE = /^[A-Z0-9_]+$/;
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;
const APP_ID_RE = /^[A-Za-z0-9._-]{4,128}$/;

export function assertValidCurrencyCode(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (!CURRENCY_CODE_RE.test(clean)) {
    throw new Error(`Invalid currency code '${raw}'. Expected a 3-letter ISO code (e.g. RON, EUR, GBP).`);
  }
  return clean;
}

export function assertValidAppId(raw: string): string {
  const clean = raw.trim();
  if (clean === "") return "";
  if (/[\r\n\0]/.test(clean) || !APP_ID_RE.test(clean)) {
    throw new Error("Invalid Enable Banking Application ID format.");
  }
  return clean;
}

export function assertValidRedirectUri(raw: string): string {
  const clean = raw.trim();
  if (/[\r\n\0]/.test(clean)) {
    throw new Error("Invalid redirect URI.");
  }
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error("Redirect URI must be a valid URL.");
  }
  const isLocal =
    parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error(
      "Redirect URI must use https:// (or http://localhost / http://127.0.0.1)."
    );
  }
  return parsed.toString();
}

/**
 * Extracts Enable Banking's Application ID (UUID) from a downloaded `.pem` filename
 * such as `a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d.pem`.
 */
export function extractAppIdFromFilename(filename: string): string | null {
  const match = path.basename(filename).match(UUID_IN_FILENAME);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Validates that a PEM buffer is a real RSA private key and stores it securely
 * with owner-only permissions (`0700` directory, `0600` key file).
 */
export function savePrivateKeyPem(
  homeDir: string,
  pemContent: string,
  originalFilename?: string
): { keyPath: string; extractedAppId: string | null } {
  const trimmed = pemContent.trim();
  if (!trimmed.includes("BEGIN") || !trimmed.includes("PRIVATE KEY")) {
    throw new Error(
      "The uploaded file does not look like a PEM private key. Upload the .pem file downloaded from Enable Banking."
    );
  }

  // Cryptographically validate the private key with Node's crypto before saving
  try {
    const keyObj = crypto.createPrivateKey(trimmed);
    if (keyObj.asymmetricKeyType !== "rsa") {
      throw new Error(
        `Expected an RSA private key, received ${keyObj.asymmetricKeyType ?? "unknown"}.`
      );
    }
  } catch (err) {
    throw new Error(
      `Invalid RSA private key: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const secretsDir = path.join(homeDir, "secrets");
  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(secretsDir, 0o700);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod (e.g. Windows)
  }

  const keyPath = path.join(secretsDir, "enable-banking.pem");
  fs.writeFileSync(keyPath, `${trimmed}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch {
    // Ignore on Windows
  }

  return {
    keyPath,
    extractedAppId: originalFilename
      ? extractAppIdFromFilename(originalFilename)
      : null,
  };
}

/**
 * Updates or creates `<homeDir>/.env` cleanly with 0600 permissions while preserving
 * unrelated settings. Strictly rejects newline/NUL injection in keys or values.
 */
export function updateEnvFile(
  homeDir: string,
  updates: Record<string, string | undefined>
): string {
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const envPath = path.join(homeDir, ".env");
  const current = parseDotEnv(envPath);

  const merged: Record<string, string> = {
    BASE_CURRENCY: "RON",
    DB_PATH: "./data/bilan.db",
    ENABLE_BANKING_PRIVATE_KEY_PATH: "./secrets/enable-banking.pem",
    ENABLE_BANKING_REDIRECT_URI: DEFAULT_REDIRECT_URI,
    MIN_SYNC_INTERVAL_MINUTES: "60",
    ...current,
  };
  // Retired setting: older installs still carry it in ~/.bilan/.env
  delete merged.AUTO_SEED_DEMO;

  for (const [key, value] of Object.entries(updates)) {
    if (value !== undefined) {
      if (!ENV_KEY_RE.test(key)) {
        throw new Error(`Invalid .env key '${key}'.`);
      }
      if (/[\r\n\0]/.test(value)) {
        throw new Error(`Invalid control characters in .env value for '${key}'.`);
      }
      merged[key] = value;
    }
  }

  const orderedKeys = [
    "BASE_CURRENCY",
    "DB_PATH",
    "ENABLE_BANKING_APP_ID",
    "ENABLE_BANKING_PRIVATE_KEY_PATH",
    "ENABLE_BANKING_REDIRECT_URI",
    "MIN_SYNC_INTERVAL_MINUTES",
  ];
  const extraKeys = Object.keys(merged).filter((k) => !orderedKeys.includes(k));

  const lines: string[] = [];
  for (const key of [...orderedKeys, ...extraKeys]) {
    const val = merged[key];
    if (val !== undefined && ENV_KEY_RE.test(key) && !/[\r\n\0]/.test(val)) {
      lines.push(`${key}=${val}`);
    }
  }

  fs.writeFileSync(envPath, `${lines.join("\n")}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(envPath, 0o600);
  } catch {
    // Ignore on Windows
  }
  return envPath;
}
