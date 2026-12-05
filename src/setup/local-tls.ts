import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface LocalTlsCredentials {
  key: string;
  cert: string;
  keyPath: string;
  certPath: string;
}

function tightenPermissions(secretsDir: string, keyPath: string, certPath: string): void {
  try {
    fs.chmodSync(secretsDir, 0o700);
    if (fs.existsSync(keyPath)) fs.chmodSync(keyPath, 0o600);
    if (fs.existsSync(certPath)) fs.chmodSync(certPath, 0o644);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod (e.g. Windows)
  }
}

/**
 * Ensures a local self-signed TLS certificate exists for `localhost` / `127.0.0.1`
 * inside `<homeDir>/secrets/` so Enable Banking Production redirects to
 * `https://localhost:8787/callback` are captured automatically with zero copy-paste.
 */
export function ensureLocalhostTlsCert(homeDir: string): LocalTlsCredentials {
  const secretsDir = path.join(homeDir, "secrets");
  const keyPath = path.join(secretsDir, "localhost-key.pem");
  const certPath = path.join(secretsDir, "localhost-cert.pem");

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    tightenPermissions(secretsDir, keyPath, certPath);
    return {
      key: fs.readFileSync(keyPath, "utf8"),
      cert: fs.readFileSync(certPath, "utf8"),
      keyPath,
      certPath,
    };
  }

  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(secretsDir, 0o700);
  } catch {
    // Ignore on Windows
  }

  // Pre-create key file with owner-only 0600 permissions before openssl writes into it
  fs.writeFileSync(keyPath, "", { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch {
    // Ignore on Windows
  }

  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-sha256",
        "-days",
        "825",
        "-nodes",
        "-keyout",
        keyPath,
        "-out",
        certPath,
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
      ],
      { stdio: "pipe" }
    );
  } catch (err) {
    fs.rmSync(keyPath, { force: true });
    throw new Error(
      `Could not generate local HTTPS certificate via openssl: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  tightenPermissions(secretsDir, keyPath, certPath);

  return {
    key: fs.readFileSync(keyPath, "utf8"),
    cert: fs.readFileSync(certPath, "utf8"),
    keyPath,
    certPath,
  };
}
