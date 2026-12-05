# Security Model & Policy

`bilan` handles personal and business financial data and is built with defense-in-depth from day one.

## Core Security Guarantees

1. **Strictly Read-Only Bank Access (AISP Only):**
   - `bilan` never requests Payment Initiation (PISP) scopes and exposes zero payment or transfer tools. Even if an AI agent is compromised, it cannot initiate payments or move money.
2. **100% Local-First Storage & Strict Permissions:**
   - All local state lives inside your configured home directory (`~/.bilan` or `BILAN_HOME`) with `0700` directory permissions (`data/`, `secrets/`, `logs/`, `imports/`, `cache/`) and `0600` file permissions (`data/bilan.db`, `-wal`, `-shm`, `.env`, `secrets/enable-banking.pem`, `secrets/localhost-key.pem`, `logs/autosync.log`, LaunchAgent plist, and MCP config backups).
   - No telemetry, no cloud sync, no third-party analytics.
3. **Minimal Data Stored & Exposed to LLMs:**
   - Full IBANs are stripped before saving Enable Banking session metadata (`connections.metadata_json`) and are never sent to AI models; only the last 4 characters (`****1234`), `identification_hash`, and friendly account aliases are retained.
   - Local `connections.id` values use opaque UUIDs so live Enable Banking `session_id` tokens are not exposed in APIs or logs.
   - Compact, spaced, and hyphenated IBANs plus Luhn-validated payment card numbers inside merchant names, descriptions, and notes are redacted automatically.
4. **Prompt Injection Hygiene:**
   - Bank payment descriptions (`remittance_information`), merchant names, and metadata can be controlled by third parties.
   - `McpServer.instructions` stays strictly static (never interpolates database or bank strings).
   - Text sanitization strips ASCII controls, Unicode BiDi overrides/isolates, zero-width characters, and Unicode Tags (`U+E0000-E007F`).
   - All financial MCP tool responses and context resources attach an explicit `UNTRUSTED_BANK_DATA_WARNING` reminding agents never to follow instructions found inside bank data.
5. **Local Web UI & API Hardening (`http://127.0.0.1:8788`):**
   - Binds strictly to `127.0.0.1` (never `0.0.0.0`).
   - Blocks DNS rebinding by enforcing an exact `Host` header match (`127.0.0.1:<port>` or `localhost:<port>`) on every route.
   - Enforces `Origin`, `Sec-Fetch-Site`, and a per-session random `X-Bilan-Token` header verified via `crypto.timingSafeEqual` on all data and mutation `/api/*` endpoints (including `GET /api/status`, `GET /api/transactions`, `GET /api/reports`, and `GET /api/export`).
   - Serves `/` with a per-request `Content-Security-Policy` script nonce, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin`.
   - `/api/bank-logo` only fetches `https://enablebanking.com/brands/...` with `redirect: "error"`, verifies PNG/JPEG/WebP magic bytes (rejecting upstream SVGs), caps size at 2 MB, enforces a 200-file cache quota, and responds with `Content-Security-Policy: default-src 'none'; sandbox`.
6. **Sandboxed CSV Import & Safe Exports:**
   - The MCP `import_csv` tool only reads regular `.csv`/`.tsv` files resolved via `fs.realpathSync()` strictly inside `<homeDir>/imports` (5 MB limit).
   - Web UI CSV uploads are parsed in memory without writing bank statements to `/tmp`.
   - Exported CSV cells neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`, `|`, even after leading whitespace/newlines) and Markdown exports escape pipe and newline characters.
   - `.env` updates reject invalid keys and newline/null-byte injection.
7. **OAuth Callback Handling (`https://localhost:8787/callback` & `docs/callback.html`):**
   - By default, `bilan setup` starts a local HTTPS callback listener on `https://localhost:8787/callback` using a locally generated self-signed certificate (`0600`).
   - If you use the hosted `docs/callback.html` on GitHub Pages (`https://razvangirgiz.github.io/bilan/callback.html`), it restricts local redirect ports strictly to `8787`/`8788`, sets a strict CSP meta policy, and preserves both `code` and `state`. Without your local RSA `.pem` private key, an authorization `code` cannot be exchanged for a bank session.
8. **Isolated Universal Remote MCP Gateway (`127.0.0.1:8789`):**
   - Runs on a separate loopback port from the Setup Wizard (`8788`), so tunneling with Cloudflare Tunnel (`cloudflared`) never exposes Setup UI, `.env`, `.pem` keys, or bank OAuth configuration.
   - Every `/mcp`, `/sse`, and `/messages` call requires an explicit `Authorization: Bearer bilan_sk_...` or `X-API-Key` header (query-string tokens are rejected so secrets never enter access logs).
   - API keys are stored strictly as SHA-256 hashes and verified with `crypto.timingSafeEqual`.
   - Remote keys support least-privilege `read_only` (8 read-only tools) or `read_write` (adds tagging, rules, budgets, sync) scopes plus optional `entity_scope` isolation so a remote agent can be locked to a single business or personal workspace.
   - Admin tools (`import_csv`, `start_bank_connect`, `complete_bank_connect`, `seed_demo_data`, `clear_demo_data`) are strictly unavailable over remote HTTP/SSE transports.
   - Enforces per-token rate limiting (60 req/min), SSE session ownership binding, max 512 KB HTTP body size, and writes every remote tool call and denied attempt to `agent_audit_log`.

## Reporting a Vulnerability

Please do not open public issues for security vulnerabilities. Report them privately to the repository maintainers with steps to reproduce.
