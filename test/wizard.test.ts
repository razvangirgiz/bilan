import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_REDIRECT_URI, loadConfig } from "../src/config.js";
import { BankDatabase } from "../src/db/database.js";
import { getCashflowReport, getMoneyFlowReport, getOverview } from "../src/engine/analytics.js";
import {
  assignAccountEntity,
  createEntity,
  deleteEntity,
  listEntities,
} from "../src/engine/entities.js";
import { detectInternalTransfers } from "../src/engine/transfers.js";
import { FxRateService } from "../src/fx/rates.js";
import {
  computeNextRunIso,
  disableAutoSync,
  enableAutoSync,
  getAutoSyncStatus,
  renderLaunchAgentPlist,
} from "../src/setup/autosync.js";
import {
  detectMcpClients,
  installMcpClient,
  resolveServerLaunchSpec,
  uninstallMcpClient,
} from "../src/setup/clients.js";
import {
  extractAppIdFromFilename,
  savePrivateKeyPem,
} from "../src/setup/env-writer.js";
import { ensureLocalhostTlsCert } from "../src/setup/local-tls.js";
import { SetupWizardServer } from "../src/wizard/server.js";

/** Test fixture only: the product no longer exposes a way to load demo accounts. */
async function seedFixture(wizard: SetupWizardServer): Promise<void> {
  const internals = wizard as unknown as {
    ctx: { syncService: { seedDemoData(): Promise<unknown> } };
  };
  await internals.ctx.syncService.seedDemoData();
}

describe("PEM Key Validation & UUID Extraction", () => {
  it("extracts Application ID from filename, validates RSA PEM, and rejects invalid keys", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bank-mcp-pem-"));
    try {
      assert.equal(
        extractAppIdFromFilename("A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D.pem"),
        "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"
      );

      assert.throws(
        () => savePrivateKeyPem(tmpDir, "not a key", "bad.pem"),
        /PEM private key/
      );

      const { privateKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
        publicKeyEncoding: { type: "spki", format: "pem" },
      });

      const saved = savePrivateKeyPem(
        tmpDir,
        privateKey,
        "11111111-2222-3333-4444-555555555555.pem"
      );
      assert.equal(saved.extractedAppId, "11111111-2222-3333-4444-555555555555");
      assert.equal(fs.existsSync(saved.keyPath), true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("AI MCP Client Auto-Installer", () => {
  it("preserves existing servers, creates a backup, and cleanly uninstalls", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "bank-mcp-home-"));
    try {
      const agyDir = path.join(fakeHome, ".gemini", "config");
      fs.mkdirSync(agyDir, { recursive: true });
      const agyCfg = path.join(agyDir, "mcp_config.json");
      fs.writeFileSync(
        agyCfg,
        JSON.stringify({ mcpServers: { existing: { url: "http://127.0.0.1:9999/mcp" } } }),
        "utf8"
      );

      const before = detectMcpClients({ userHome: fakeHome, platform: "darwin" });
      const agyBefore = before.find((c) => c.id === "antigravity");
      assert.equal(agyBefore?.detected, true);
      assert.equal(agyBefore?.installed, false);

      const installed = installMcpClient("antigravity", {
        userHome: fakeHome,
        platform: "darwin",
        homeDir: path.join(fakeHome, ".bilan"),
      });
      assert.ok(installed.backupPath && fs.existsSync(installed.backupPath));

      const parsed = JSON.parse(fs.readFileSync(agyCfg, "utf8"));
      assert.ok(parsed.mcpServers.existing, "Must preserve existing MCP servers");
      assert.ok(parsed.mcpServers.bilan, "Must add 'bilan' MCP server");
      assert.equal(
        parsed.mcpServers.bilan.env?.BILAN_HOME,
        path.join(fakeHome, ".bilan")
      );

      const removed = uninstallMcpClient("antigravity", {
        userHome: fakeHome,
        platform: "darwin",
      });
      assert.equal(removed.removed, true);
      const afterRemove = JSON.parse(fs.readFileSync(agyCfg, "utf8"));
      assert.equal(afterRemove.mcpServers.bilan, undefined);
      assert.ok(afterRemove.mcpServers.existing);
    } finally {
      fs.rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it("installs and cleanly uninstalls across Codex TOML, OpenCode, VS Code, and Claude Code formats", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-multi-clients-"));
    const bilanHome = path.join(fakeHome, ".bilan");
    try {
      // 1. Codex TOML (preserves existing sections & comments)
      const codexDir = path.join(fakeHome, ".codex");
      fs.mkdirSync(codexDir, { recursive: true });
      const codexToml = path.join(codexDir, "config.toml");
      fs.writeFileSync(
        codexToml,
        '# Existing config\nmodel = "o3"\n\n[mcp_servers.other]\ncommand = "echo"\n',
        "utf8"
      );

      installMcpClient("codex", { userHome: fakeHome, platform: "darwin", homeDir: bilanHome });
      const afterCodex = fs.readFileSync(codexToml, "utf8");
      assert.ok(afterCodex.includes("[mcp_servers.other]"));
      assert.ok(afterCodex.includes("[mcp_servers.bilan]"));
      assert.ok(afterCodex.includes("[mcp_servers.bilan.env]"));
      assert.equal(
        detectMcpClients({ userHome: fakeHome, platform: "darwin" }).find((c) => c.id === "codex")?.installed,
        true
      );

      const codexUn = uninstallMcpClient("codex", { userHome: fakeHome, platform: "darwin" });
      assert.equal(codexUn.removed, true);
      const afterCodexRm = fs.readFileSync(codexToml, "utf8");
      assert.ok(afterCodexRm.includes("[mcp_servers.other]"));
      assert.equal(afterCodexRm.includes("[mcp_servers.bilan]"), false);

      // 2. OpenCode JSON (mcp key with local array command + environment)
      installMcpClient("opencode", { userHome: fakeHome, platform: "darwin", homeDir: bilanHome });
      const ocJson = JSON.parse(
        fs.readFileSync(path.join(fakeHome, ".config", "opencode", "opencode.json"), "utf8")
      );
      assert.equal(ocJson.mcp.bilan.type, "local");
      assert.equal(Array.isArray(ocJson.mcp.bilan.command), true);
      assert.equal(ocJson.mcp.bilan.environment.BILAN_HOME, bilanHome);
      assert.equal(uninstallMcpClient("opencode", { userHome: fakeHome, platform: "darwin" }).removed, true);

      // 3. VS Code JSON (servers key with type: stdio)
      installMcpClient("vscode", { userHome: fakeHome, platform: "darwin", homeDir: bilanHome });
      const vscJson = JSON.parse(
        fs.readFileSync(
          path.join(fakeHome, "Library", "Application Support", "Code", "User", "mcp.json"),
          "utf8"
        )
      );
      assert.equal(vscJson.servers.bilan.type, "stdio");
      assert.equal(uninstallMcpClient("vscode", { userHome: fakeHome, platform: "darwin" }).removed, true);

      // 4. Claude Code (~/.claude.json)
      installMcpClient("claude-code", { userHome: fakeHome, platform: "darwin", homeDir: bilanHome });
      const ccJson = JSON.parse(fs.readFileSync(path.join(fakeHome, ".claude.json"), "utf8"));
      assert.ok(ccJson.mcpServers.bilan);
      assert.equal(uninstallMcpClient("claude-code", { userHome: fakeHome, platform: "darwin" }).removed, true);
    } finally {
      fs.rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});

describe("Local Web Setup Wizard Server", () => {
  it("enforces CSRF, serves wizard UI, handles PEM upload, demo cleanup, and CSV import", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bank-mcp-wiz-"));
    const wizard = new SetupWizardServer({
      dbPath: "./data/bilan.db",
      port: 0,
      homeDir: tmpHome,
      allowNetworkFx: false,
      enableHttpsCallback: false,
    });
    const { url } = await wizard.start();

    try {
      // 1. Serves HTML wizard page with security headers
      const pageRes = await fetch(`${url}/`);
      assert.equal(pageRes.status, 200);
      assert.equal(pageRes.headers.get("x-frame-options"), "DENY");
      const html = await pageRes.text();
      assert.ok(html.includes("bilan"));

      // 2. Rejects mutating requests without CSRF token
      const unauthRes = await fetch(`${url}/api/demo/clear`, { method: "POST" });
      assert.equal(unauthRes.status, 403);

      const authHeaders = {
        "Content-Type": "application/json",
        "X-Bilan-Token": wizard.token,
      };

      // 3. Upload a valid test RSA PEM key via API
      const { privateKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
        publicKeyEncoding: { type: "spki", format: "pem" },
      });
      const pemRes = await fetch(`${url}/api/setup/pem`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          filename: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.pem",
          pemContent: privateKey,
          baseCurrency: "RON",
        }),
      });
      assert.equal(pemRes.status, 200);
      const pemData = (await pemRes.json()) as {
        appId: string;
        extractedFromFilename: boolean;
      };
      assert.equal(pemData.appId, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
      assert.equal(pemData.extractedFromFilename, true);

      // 4. Seed demo data + import CSV + clear demo (CSV must remain)
      // Loading demo data is no longer reachable from the product: the endpoint is gone
      const seedRes = await fetch(`${url}/api/demo/seed`, {
        method: "POST",
        headers: authHeaders,
      });
      assert.equal(seedRes.status, 404);
      await seedFixture(wizard);

      const csvRes = await fetch(`${url}/api/import-csv`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          bankName: "Monzo",
          accountAlias: "Monzo GBP CSV",
          currency: "GBP",
          currentBalance: 420.5,
          csvContent: "Date,Name,Description,Amount,Currency\n2026-12-01,Tesco,Groceries,-32.10,GBP\n",
        }),
      });
      assert.equal(csvRes.status, 200);
      const csvData = (await csvRes.json()) as { added: number };
      assert.equal(csvData.added, 1);

      const clearRes = await fetch(`${url}/api/demo/clear`, {
        method: "POST",
        headers: authHeaders,
      });
      assert.equal(clearRes.status, 200);

      const statusRes = await fetch(`${url}/api/status`, {
        headers: { "X-Bilan-Token": wizard.token },
      });
      assert.equal(statusRes.status, 200);
      const status = (await statusRes.json()) as {
        connections: Array<{ provider: string; bankName: string }>;
        overview: { accounts: Array<{ alias: string }> };
      };
      assert.equal(status.connections.length, 1);
      assert.equal(status.connections[0].provider, "csv");
      assert.equal(status.overview.accounts[0].alias, "Monzo GBP CSV");

      // 5. Bank logo endpoint refuses non-Enable-Banking URLs (SSRF-safe fallback SVG)
      const logoRes = await fetch(
        `${url}/api/bank-logo?name=TestBank&url=${encodeURIComponent("http://169.254.169.254/latest/meta-data")}`
      );
      assert.equal(logoRes.status, 200);
      assert.ok((logoRes.headers.get("content-type") || "").includes("image/svg+xml"));
      const logoBody = await logoRes.text();
      assert.ok(logoBody.includes("<svg"));
    } finally {
      await wizard.stop();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("generates and caches a valid localhost TLS certificate for automatic HTTPS callbacks", () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-tls-"));
    try {
      const first = ensureLocalhostTlsCert(tmpHome);
      assert.ok(first.key.includes("PRIVATE KEY"));
      assert.ok(first.cert.includes("BEGIN CERTIFICATE"));
      const second = ensureLocalhostTlsCert(tmpHome);
      assert.equal(second.cert, first.cert);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("supports Personal + multiple Business entities, scoped analytics, cross-entity transfer separation, and wizard API", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-entities-"));
    const wizard = new SetupWizardServer({
      dbPath: "./data/bilan.db",
      port: 0,
      homeDir: tmpHome,
      allowNetworkFx: false,
      enableHttpsCallback: false,
    });
    const { url } = await wizard.start();

    try {
      const authHeaders = {
        "Content-Type": "application/json",
        "X-Bilan-Token": wizard.token,
      };

      // Seed demo accounts (all start in Personal)
      await seedFixture(wizard);

      const initialStatus = (await (
        await fetch(`${url}/api/status`, { headers: { "X-Bilan-Token": wizard.token } })
      ).json()) as {
        overview: { accounts: Array<{ id: string; entityId: string }> };
      };
      assert.ok(initialStatus.overview.accounts.length >= 3);
      const acc1 = initialStatus.overview.accounts[0];
      const acc2 = initialStatus.overview.accounts[1];

      // Create UK and Romania businesses with country, currency, AI context notes, and immediate account linking
      const biz1Res = await fetch(`${url}/api/entities`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          name: "Acme UK Ltd",
          kind: "business",
          country: "UK",
          currency: "GBP",
          taxId: "12345678",
          notes: "UK consulting Ltd, GBP invoicing, UK corp tax",
          color: "#0F8A5F",
          accountIds: [acc1.id],
        }),
      });
      assert.equal(biz1Res.status, 200);
      const { entity: acmeUk } = (await biz1Res.json()) as {
        entity: { id: string; name: string; country: string; accountCount: number; notes: string };
      };
      assert.equal(acmeUk.country, "GB");
      assert.equal(acmeUk.accountCount, 1);
      assert.ok(acmeUk.notes.includes("UK consulting"));

      const biz2Res = await fetch(`${url}/api/entities`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          name: "Studio RO SRL",
          kind: "business",
          country: "RO",
          currency: "RON",
          taxId: "RO111111",
          notes: "Firma RO microintreprindere",
          color: "#7C3AED",
          accountIds: [acc2.id],
        }),
      });
      assert.equal(biz2Res.status, 200);
      const { entity: studioRo } = (await biz2Res.json()) as {
        entity: { id: string; name: string; country: string; accountCount: number };
      };
      assert.equal(studioRo.country, "RO");
      assert.equal(studioRo.accountCount, 1);

      const allStatus = (await (
        await fetch(`${url}/api/status`, { headers: { "X-Bilan-Token": wizard.token } })
      ).json()) as {
        entities: Array<{ id: string; name: string }>;
        agentContext: { guidance: string };
        overview: { accounts: Array<{ id: string; entityId: string }>; netWorthBase: number };
      };
      assert.equal(allStatus.entities.length, 3); // Personal + Acme UK Ltd + Studio RO SRL
      assert.ok(allStatus.agentContext.guidance.includes("Acme UK Ltd"));
      assert.ok(allStatus.agentContext.guidance.includes("country=GB"));
      assert.ok(allStatus.agentContext.guidance.includes("UK consulting Ltd"));

      // Verify country-based scope resolution ('UK' -> GB, 'Romania' -> RO)
      const ukStatus = (await (
        await fetch(`${url}/api/status?entity=UK`, { headers: { "X-Bilan-Token": wizard.token } })
      ).json()) as { overview: { accounts: Array<{ id: string }> } };
      assert.equal(ukStatus.overview.accounts.length, 1);
      assert.equal(ukStatus.overview.accounts[0].id, acc1.id);

      const roStatus = (await (
        await fetch(`${url}/api/status?entity=Romania`, { headers: { "X-Bilan-Token": wizard.token } })
      ).json()) as { overview: { accounts: Array<{ id: string }> } };
      assert.equal(roStatus.overview.accounts.length, 1);
      assert.equal(roStatus.overview.accounts[0].id, acc2.id);

      const allBizStatus = (await (
        await fetch(`${url}/api/status?entity=business`, { headers: { "X-Bilan-Token": wizard.token } })
      ).json()) as { overview: { accounts: Array<{ id: string }> } };
      assert.equal(allBizStatus.overview.accounts.length, 2);

      const personalStatus = (await (
        await fetch(`${url}/api/status?entity=personal`, { headers: { "X-Bilan-Token": wizard.token } })
      ).json()) as { overview: { accounts: Array<{ id: string }> } };
      assert.equal(
        personalStatus.overview.accounts.length,
        allStatus.overview.accounts.length - 2
      );

      // Update Acme UK Ltd accounts & notes via /api/entities/update (unlinking acc1 moves it back to Personal)
      const updRes = await fetch(`${url}/api/entities/update`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          id: acmeUk.id,
          notes: "Updated UK Ltd context",
          accountIds: [acc1.id],
        }),
      });
      assert.equal(updRes.status, 200);

      // Deleting Acme UK Ltd safely moves its account back to Personal
      const delRes = await fetch(`${url}/api/entities/delete`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ id: acmeUk.id }),
      });
      assert.equal(delRes.status, 200);
      const delBody = (await delRes.json()) as { reassignedAccounts: number };
      assert.equal(delBody.reassignedAccounts, 1);
    } finally {
      await wizard.stop();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("migrates legacy DBs without entities and keeps cross-entity transfers out of auto internal-transfer pairing", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-legacy-db-"));
    const dbFile = path.join(tmpDir, "legacy.db");
    try {
      // Simulate pre-entity DB schema
      const raw = new DatabaseSync(dbFile);
      raw.exec(`
        CREATE TABLE connections (
          id TEXT PRIMARY KEY, provider TEXT NOT NULL, bank_name TEXT NOT NULL,
          country TEXT NOT NULL, session_id TEXT, status TEXT NOT NULL DEFAULT 'active',
          consent_valid_until TEXT, last_synced_at TEXT, last_error TEXT, metadata_json TEXT,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE accounts (
          id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, external_id TEXT NOT NULL,
          bank_name TEXT NOT NULL, alias TEXT NOT NULL, account_type TEXT NOT NULL DEFAULT 'checking',
          iban_last4 TEXT, currency TEXT NOT NULL, balance REAL NOT NULL DEFAULT 0,
          available_balance REAL, balance_updated_at TEXT, include_in_net_worth INTEGER NOT NULL DEFAULT 1,
          hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO connections VALUES ('c1','csv','BT','RO',NULL,'active',NULL,NULL,NULL,NULL,'2026-01-01','2026-01-01');
        INSERT INTO accounts VALUES ('a_pers','c1','e1','BT','Personal RON','checking','1111','RON',10000,10000,'2026-01-01',1,0,'2026-01-01','2026-01-01');
        INSERT INTO accounts VALUES ('a_biz','c1','e2','BT','Company RON','checking','2222','RON',50000,50000,'2026-01-01',1,0,'2026-01-01','2026-01-01');
      `);
      raw.close();

      // Open via BankDatabase -> automatic safe migration
      const db = new BankDatabase(dbFile);
      try {
        assert.equal(listEntities(db).length, 1);
        const biz = createEntity(db, { name: "Alpha SRL", kind: "business" });
        assignAccountEntity(db, "a_biz", biz.id);

        // Insert a matching 5000 RON payout from Alpha SRL -> Personal on the same day
        const now = db.nowIso();
        db.run(
          `INSERT INTO transactions (id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate, merchant_name, description, created_at, updated_at)
           VALUES ('tx_out','a_biz','2026-12-01',-5000,'RON',-5000,'RON',1,'Owner Dividend','Transfer Alpha SRL',?,?)`,
          [now, now]
        );
        db.run(
          `INSERT INTO transactions (id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate, merchant_name, description, created_at, updated_at)
           VALUES ('tx_in','a_pers','2026-12-01',5000,'RON',5000,'RON',1,'Alpha SRL','Transfer dividend',?,?)`,
          [now, now]
        );

        // Cross-entity movement MUST NOT be paired as an internal transfer
        const paired = detectInternalTransfers(db);
        assert.equal(paired.pairsMatched, 0);

        const fx = new FxRateService(db, false);
        const persOv = getOverview(db, fx, "RON", { entity: "personal" });
        const bizOv = getOverview(db, fx, "RON", { entity: "Alpha SRL" });
        assert.equal(persOv.netWorthBase, 10000);
        assert.equal(bizOv.netWorthBase, 50000);

        const persCf = getCashflowReport(db, "RON", { dateFrom: "2026-12-01", dateTo: "2026-12-31", entity: "personal" });
        const bizCf = getCashflowReport(db, "RON", { dateFrom: "2026-12-01", dateTo: "2026-12-31", entity: "Alpha SRL" });
        assert.equal(persCf.totals.incomeBase, 5000);
        assert.equal(bizCf.totals.expensesBase, 5000);

        // Clean delete restores accounts to personal
        deleteEntity(db, biz.id);
        assert.equal(getOverview(db, fx, "RON", { entity: "personal" }).netWorthBase, 60000);
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Background Auto-Sync Scheduler (macOS LaunchAgent)", () => {
  it("generates valid plist, toggles enable/preset/disable cleanly, and computes next run", () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-autosync-"));
    const bilanHome = path.join(tmpHome, ".bilan");
    try {
      const opts = {
        homeDir: bilanHome,
        userHome: tmpHome,
        platform: "darwin" as NodeJS.Platform,
        skipLaunchctl: true,
        now: new Date(2026, 11, 4, 10, 30, 0),
      };

      const initial = getAutoSyncStatus(opts);
      assert.equal(initial.supported, true);
      assert.equal(initial.enabled, false);
      assert.equal(initial.nextRunAt, null);

      const enabled2x = enableAutoSync("2x", opts);
      assert.equal(enabled2x.enabled, true);
      assert.equal(enabled2x.preset, "2x");
      assert.deepEqual(enabled2x.times, ["08:00", "20:00"]);
      assert.equal(fs.existsSync(enabled2x.plistPath), true);

      // Next run from 10:30 local time must be 20:00 same day
      assert.ok(enabled2x.nextRunAt);
      const nextDate = new Date(enabled2x.nextRunAt!);
      assert.equal(nextDate.getHours(), 20);
      assert.equal(nextDate.getMinutes(), 0);

      const plistXml = renderLaunchAgentPlist({ preset: "3x", homeDir: bilanHome });
      assert.ok(plistXml.includes("<string>dev.bilan.autosync</string>"));
      assert.ok(plistXml.includes("<string>sync</string>"));
      assert.ok(plistXml.includes("<integer>14</integer>"));

      const switched4x = enableAutoSync("4x", opts);
      assert.equal(switched4x.preset, "4x");
      assert.equal(switched4x.times.length, 4);

      const disabled = disableAutoSync(opts);
      assert.equal(disabled.enabled, false);
      assert.equal(fs.existsSync(disabled.plistPath), false);

      // After last slot of the day (23:00), next run rolls over to next morning
      const rolled = computeNextRunIso(
        [{ hour: 8, minute: 0 }],
        new Date(2026, 11, 4, 23, 0, 0)
      );
      assert.ok(rolled);
      assert.equal(new Date(rolled!).getDate(), 5);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});

describe("Transactions, Reports, Budgets, Auto-Sync & Export APIs", () => {
  it("supports filtering, inline categorization with auto-rules, reports, budgets, autosync API, and safe CSV/Markdown exports", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-tx-rep-"));
    const wizard = new SetupWizardServer({
      dbPath: "./data/bilan.db",
      port: 0,
      homeDir: tmpHome,
      allowNetworkFx: false,
      enableHttpsCallback: false,
      autosyncUserHome: tmpHome,
      skipLaunchctl: true,
    });
    const { url } = await wizard.start();

    try {
      const authHeaders = {
        "Content-Type": "application/json",
        "X-Bilan-Token": wizard.token,
      };

      // Verify inline JS in rendered HTML compiles cleanly with zero syntax errors and matching CSP nonce
      const pageRes = await fetch(`${url}/`);
      const cspHeader = pageRes.headers.get("content-security-policy") || "";
      const cspNonceMatch = cspHeader.match(/script-src 'nonce-([^']+)'/);
      assert.ok(cspNonceMatch && cspNonceMatch[1], "Response must set CSP script-src nonce");
      const pageHtml = await pageRes.text();
      assert.ok(pageHtml.includes(`nonce="${cspNonceMatch[1]}"`), "Inline <script> must carry exact CSP nonce");
      const scriptMatch = pageHtml.match(/<script\b[^>]*>([\s\S]*?)<\/script>/);
      assert.ok(scriptMatch && scriptMatch[1], "Rendered HTML must include inline script");
      new Function(scriptMatch[1]);

      // Seed demo data + add a UK business entity with a CSV formula-injection test row
      await seedFixture(wizard);

      const ukEntRes = await fetch(`${url}/api/entities`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          name: "Acme UK Ltd",
          kind: "business",
          country: "GB",
          currency: "GBP",
          taxId: "UK-998877",
          notes: "UK consulting Ltd",
        }),
      });
      assert.equal(ukEntRes.status, 200);
      const { entity: ukEnt } = (await ukEntRes.json()) as { entity: { id: string } };

      const csvRes = await fetch(`${url}/api/import-csv`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          bankName: "Monzo",
          accountAlias: "Acme UK GBP",
          currency: "GBP",
          entityId: ukEnt.id,
          currentBalance: 4200,
          csvContent: [
            "Date,Name,Description,Amount,Currency",
            "2026-12-02,CloudWidget Inc,=CMD|' /C calc'!A0,-120.00,GBP",
            "2026-12-03,CloudWidget Inc,Monthly seats,-120.00,GBP",
            "2026-12-01,UK Client Retainer,Invoice 2026-12,3500.00,GBP",
          ].join("\n"),
        }),
      });
      assert.equal(csvRes.status, 200);

      const getHeaders = { "X-Bilan-Token": wizard.token };

      // 1. Query transactions scoped to UK entity (uncategorized rows)
      const txRes = await fetch(`${url}/api/transactions?entity=UK&onlyUncategorized=true`, {
        headers: getHeaders,
      });
      assert.equal(txRes.status, 200);
      const txBody = (await txRes.json()) as {
        totalMatches: number;
        inflowBase: number;
        outflowBase: number;
        transactions: Array<{ id: string; merchant: string | null }>;
        categories: string[];
      };
      assert.equal(txBody.totalMatches, 2);
      assert.ok(txBody.categories.includes("Groceries"));
      const targetTx = txBody.transactions.find((t) => t.merchant === "CloudWidget Inc");
      assert.ok(targetTx);

      const destinationUrl = url + "/api/transactions/destination";
      const chosen = txBody.transactions.find(t => t.id === targetTx!.id) as { id:string; entityId?:string };
      const body = { entity:chosen.entityId, transactionId:chosen.id, label:"BRD", confirmed:true };
      const review = (action:string, confirmed=true) => fetch(destinationUrl,{
        method:"POST", headers:authHeaders, body:JSON.stringify({...body,action,confirmed}),
      });
      assert.equal((await review("confirm_once",false)).status,400);
      assert.equal((await review("remember")).status,400);
      assert.equal((await review("confirm_once")).status,200);
      const confirmed = await fetch(url+"/api/transactions?entity=UK&search=BRD",{headers:getHeaders});
      const matched = await confirmed.json() as {totalMatches:number; transactions:{isInternalTransfer:boolean}[]};
      assert.equal(matched.totalMatches,1);
      assert.equal(matched.transactions[0].isInternalTransfer,true);
      assert.equal((await review("forget_once")).status,200);

      // 2. Categorize one CloudWidget row WITH auto-rule -> second row must also get categorized automatically!
      const updRes = await fetch(`${url}/api/transactions/update`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          transactionId: targetTx!.id,
          category: "SaaS & Cloud",
          tags: ["deductible", "uk-ops"],
          notes: "Annual team license",
          createRule: { matchMerchant: "CloudWidget Inc" },
        }),
      });
      assert.equal(updRes.status, 200);
      const updBody = (await updRes.json()) as {
        updated: number;
        ruleCreated: { id: number; name: string } | null;
        rulesMatched: number;
      };
      assert.equal(updBody.updated, 1);
      assert.ok(updBody.ruleCreated);
      assert.ok(updBody.rulesMatched >= 1);

      const afterUncat = (await (
        await fetch(`${url}/api/transactions?entity=UK&onlyUncategorized=true`, { headers: getHeaders })
      ).json()) as { totalMatches: number };
      assert.equal(afterUncat.totalMatches, 0);

      // 3. Reports API (overall + entity breakdown + budgets + recurring)
      const repRes = await fetch(`${url}/api/reports?months=3`, { headers: getHeaders });
      assert.equal(repRes.status, 200);
      const repBody = (await repRes.json()) as {
        cashflow: { totals: { incomeBase: number; expensesBase: number }; monthly: unknown[] };
        entityBreakdown: Array<{ id: string; name: string; transactionCount: number }>;
        budgets: Array<{ id: number; name: string }>;
        recurring: { recurringCount: number };
      };
      assert.ok(repBody.cashflow.totals.incomeBase > 0);
      assert.ok(repBody.cashflow.monthly.length >= 1);
      assert.ok(repBody.entityBreakdown.some((e) => e.id === ukEnt.id && e.transactionCount === 3));

      // 4. Create and delete a custom entity-scoped budget
      const newBudgetRes = await fetch(`${url}/api/budgets`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          name: "UK Cloud Budget",
          targetType: "category",
          targetValue: "SaaS & Cloud",
          monthlyLimit: 500,
          currency: "GBP",
          entityId: ukEnt.id,
        }),
      });
      assert.equal(newBudgetRes.status, 200);
      const { budget } = (await newBudgetRes.json()) as { budget: { id: number } };
      const delBudgetRes = await fetch(`${url}/api/budgets/delete`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ id: budget.id }),
      });
      assert.equal(delBudgetRes.status, 200);

      // 5. Export CSV (must include UTF-8 BOM + neutralize spreadsheet formula injection!)
      const csvExpRes = await fetch(`${url}/api/export?format=csv&kind=transactions&entity=UK`, {
        headers: getHeaders,
      });
      assert.equal(csvExpRes.status, 200);
      assert.ok(csvExpRes.headers.get("content-disposition")?.includes(".csv"));
      const csvBuf = Buffer.from(await csvExpRes.arrayBuffer());
      assert.equal(csvBuf[0], 0xef);
      assert.equal(csvBuf[1], 0xbb);
      assert.equal(csvBuf[2], 0xbf);
      const csvText = csvBuf.subarray(3).toString("utf8");
      assert.ok(csvText.startsWith("Date,Entity,"));
      assert.ok(csvText.includes("CloudWidget Inc"));
      assert.ok(csvText.includes("'=CMD"), "Formula injection cell must be prefixed with apostrophe");

      // 6. Export Markdown report
      const mdExpRes = await fetch(`${url}/api/export?format=markdown&kind=report&entity=UK&months=3`, {
        headers: getHeaders,
      });
      assert.equal(mdExpRes.status, 200);
      assert.ok(mdExpRes.headers.get("content-disposition")?.includes(".md"));
      const mdText = await mdExpRes.text();
      assert.ok(mdText.includes("# bilan Financial Report: Acme UK Ltd"));
      assert.ok(mdText.includes("UK-998877"));
      assert.ok(mdText.includes("## Spending by Category"));

      // 7. Auto-sync API (CSRF protected + toggle on/off)
      assert.equal(
        (await fetch(`${url}/api/autosync`, { method: "POST", body: JSON.stringify({ enabled: true }) })).status,
        403
      );
      if (process.platform === "darwin") {
        const asOn = await fetch(`${url}/api/autosync`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ enabled: true, preset: "3x" }),
        });
        assert.equal(asOn.status, 200);
        const asOnBody = (await asOn.json()) as { enabled: boolean; preset: string };
        assert.equal(asOnBody.enabled, true);
        assert.equal(asOnBody.preset, "3x");

        const asOff = await fetch(`${url}/api/autosync`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ enabled: false }),
        });
        assert.equal(asOff.status, 200);
        assert.equal(((await asOff.json()) as { enabled: boolean }).enabled, false);
      }
    } finally {
      await wizard.stop();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});

describe("First-Run Zero-Friction Defaults & npx Launcher", () => {
  it("defaults redirectUri to public GitHub Pages callback and avoids baking ephemeral _npx paths", () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-first-run-"));
    const prevRedirect = process.env.ENABLE_BANKING_REDIRECT_URI;
    try {
      delete process.env.ENABLE_BANKING_REDIRECT_URI;
      const cfg = loadConfig({ homeDir: tmpHome }, { preferFileOverEnv: true });
      assert.equal(cfg.enableBanking.redirectUri, DEFAULT_REDIRECT_URI);
      assert.equal(
        cfg.enableBanking.redirectUri,
        "https://razvangirgiz.github.io/bilan/callback.html"
      );

      // Ephemeral npx cache path must resolve to durable `npx -y bilan-mcp` + BILAN_HOME + PATH
      const npxSpec = resolveServerLaunchSpec(
        tmpHome,
        "/Users/demo/.npm/_npx/deadbeef1234/node_modules/bilan-mcp"
      );
      assert.ok(npxSpec.command.endsWith("npx") || npxSpec.command.endsWith("npx.cmd"));
      assert.deepEqual(npxSpec.args, ["-y", "bilan-mcp"]);
      assert.equal(npxSpec.env?.BILAN_HOME, path.resolve(tmpHome));
      assert.ok(npxSpec.env?.PATH && npxSpec.env.PATH.includes(path.dirname(process.execPath)));

      // Permanent local clone or global install uses direct node + dist/src/index.js
      const localSpec = resolveServerLaunchSpec(tmpHome, "/Users/demo/code/bilan");
      assert.equal(localSpec.command, process.execPath);
      assert.equal(localSpec.args[0], "/Users/demo/code/bilan/dist/src/index.js");
      assert.equal(localSpec.env?.BILAN_HOME, path.resolve(tmpHome));
    } finally {
      if (prevRedirect !== undefined) {
        process.env.ENABLE_BANKING_REDIRECT_URI = prevRedirect;
      }
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});

describe("Account Roles, Money Flow Corridors & Trends", () => {
  it("supports role/hub/notes/hidden updates, prevents double-counting across FX & pockets, and computes MoM trends", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-flow-"));
    const wizard = new SetupWizardServer({
      dbPath: "./data/bilan.db",
      homeDir: tmpHome,
      port: 0,
      allowNetworkFx: false,
      enableHttpsCallback: false,
      skipLaunchctl: true,
    });
    const started = await wizard.start();
    const csrf = wizard.token;

    try {
      // Seed realistic Revolut multi-currency + pockets + BT setup directly in SQLite
      const db = new BankDatabase(path.join(tmpHome, "data", "bilan.db"));
      const now = db.nowIso();
      db.run(
        `INSERT INTO connections (id, provider, bank_name, country, status, created_at, updated_at)
         VALUES ('conn:rev', 'enable_banking', 'Revolut', 'RO', 'active', ?, ?)`,
        [now, now]
      );
      db.run(
        `INSERT INTO connections (id, provider, bank_name, country, status, created_at, updated_at)
         VALUES ('conn:bt', 'enable_banking', 'Banca Transilvania', 'RO', 'active', ?, ?)`,
        [now, now]
      );

      // FX rate for GBP -> RON
      db.run(
        `INSERT OR REPLACE INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
         VALUES ('2026-12-01', 'GBP', 'RON', 6.0, 'test', ?)`,
        [now]
      );

      // Accounts: primary RON hub, GBP sub-account, Loan pocket, Savings vault, empty EUR slot, BT checking
      db.run(
        `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, created_at, updated_at)
         VALUES
           ('acc:rev-ron', 'conn:rev', 'personal', '1', 'Revolut', 'Revolut RON (5427)', 'checking', 'RON', 1000, ?, ?),
           ('acc:rev-gbp', 'conn:rev', 'personal', '2', 'Revolut', 'Revolut GBP (5427)', 'checking', 'GBP', 100, ?, ?),
           ('acc:rev-loan', 'conn:rev', 'personal', '3', 'Revolut', 'Revolut Imprumut banca', 'savings', 'RON', 200, ?, ?),
           ('acc:rev-save', 'conn:rev', 'personal', '4', 'Revolut', 'Revolut Economii', 'savings', 'RON', 600, ?, ?),
           ('acc:rev-eur-empty', 'conn:rev', 'personal', '5', 'Revolut', 'Revolut EUR (3236)', 'checking', 'EUR', 0, ?, ?),
           ('acc:bt-ron', 'conn:bt', 'personal', '6', 'Banca Transilvania', 'BT RON', 'checking', 'RON', 500, ?, ?)`,
        [now, now, now, now, now, now, now, now, now, now, now, now]
      );

      // Transactions across Nov & Dec 2026:
      // Nov: +5000 external salary into Rev RON, -1000 Groceries, -600 moved to Economii (internal!)
      // Dec: +300 GBP external freelance into Rev GBP (1800 RON),
      //      FX exchange -200 GBP (-1200 RON) -> +1200 RON into Rev RON (internal FX!),
      //      Pocket funding -800 RON -> +800 RON into Loan pocket (internal!),
      //      Pocket return -200 RON -> +200 RON back to Rev RON (internal!),
      //      Direct real loan payment -460 RON out of Loan pocket (external!),
      //      Groceries -1500 RON on Rev RON (external!)
      db.run(
        `INSERT INTO transactions (id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate, merchant_name, description, category, created_at, updated_at)
         VALUES
           ('tx:nov-sal', 'acc:rev-ron', '2026-11-05', 5000, 'RON', 5000, 'RON', 1, 'Employer', 'Salary', 'Income', ?, ?),
           ('tx:nov-groc', 'acc:rev-ron', '2026-11-10', -1000, 'RON', -1000, 'RON', 1, 'Mega Image', 'Groceries', 'Groceries', ?, ?),
           ('tx:nov-save-out', 'acc:rev-ron', '2026-11-12', -600, 'RON', -600, 'RON', 1, 'Vault', 'To Revolut Economii', NULL, ?, ?),
           ('tx:nov-save-in', 'acc:rev-save', '2026-11-12', 600, 'RON', 600, 'RON', 1, 'Vault', 'From Revolut RON', NULL, ?, ?),

           ('tx:dec-gbp-in', 'acc:rev-gbp', '2026-12-01', 300, 'GBP', 1800, 'RON', 6, 'Client UK', 'Invoice', 'Income', ?, ?),
           ('tx:dec-fx-out', 'acc:rev-gbp', '2026-12-02', -200, 'GBP', -1200, 'RON', 6, 'Revolut Exchange', 'Exchanged to RON', NULL, ?, ?),
           ('tx:dec-fx-in', 'acc:rev-ron', '2026-12-02', 1200, 'RON', 1200, 'RON', 1, 'Revolut Exchange', 'Exchanged from GBP', NULL, ?, ?),
           ('tx:dec-loan-out', 'acc:rev-ron', '2026-12-03', -800, 'RON', -800, 'RON', 1, 'Pocket', 'To Imprumut banca', NULL, ?, ?),
           ('tx:dec-loan-in', 'acc:rev-loan', '2026-12-03', 800, 'RON', 800, 'RON', 1, 'Pocket', 'From Revolut RON', NULL, ?, ?),
           ('tx:dec-loan-ret-out', 'acc:rev-loan', '2026-12-04', -200, 'RON', -200, 'RON', 1, 'Pocket', 'Return to Revolut RON', NULL, ?, ?),
           ('tx:dec-loan-ret-in', 'acc:rev-ron', '2026-12-04', 200, 'RON', 200, 'RON', 1, 'Pocket', 'From Imprumut banca', NULL, ?, ?),
           ('tx:dec-loan-pay', 'acc:rev-loan', '2026-12-05', -460, 'RON', -460, 'RON', 1, 'Bank Loan', 'Monthly installment', 'Housing', ?, ?),
           ('tx:dec-groc', 'acc:rev-ron', '2026-12-06', -1500, 'RON', -1500, 'RON', 1, 'Kaufland', 'Groceries', 'Groceries', ?, ?)`,
        Array(26).fill(now)
      );

      const detected = detectInternalTransfers(db);
      assert.equal(detected.pairsMatched, 4);
      db.close();

      // Update account roles, primary hub, notes, and hidden via /api/accounts/update
      const updHub = await fetch(`${started.url}/api/accounts/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bilan-Token": csrf },
        body: JSON.stringify({
          accountId: "acc:rev-ron",
          alias: "Revolut Principal RON",
          accountType: "checking",
          isPrimary: true,
          notes: "Cont principal flux zilnic",
        }),
      });
      assert.equal(updHub.status, 200);

      const updPocket = await fetch(`${started.url}/api/accounts/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bilan-Token": csrf },
        body: JSON.stringify({
          accountId: "acc:rev-loan",
          accountType: "pocket",
          notes: "Buzunar rata imprumut banca",
        }),
      });
      assert.equal(updPocket.status, 200);

      // Hide unused empty EUR account
      const hideRes = await fetch(`${started.url}/api/accounts/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bilan-Token": csrf },
        body: JSON.stringify({
          accountId: "acc:rev-eur-empty",
          hidden: true,
        }),
      });
      assert.equal(hideRes.status, 200);

      // Reject invalid accountType cleanly
      const badType = await fetch(`${started.url}/api/accounts/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bilan-Token": csrf },
        body: JSON.stringify({ accountId: "acc:rev-ron", accountType: "invalid_role" }),
      });
      assert.equal(badType.status, 400);

      // Verify /api/status overview has byRole, byBank, hiddenAccounts, and exact net worth math
      const stRes = await fetch(`${started.url}/api/status`, {
        headers: { "X-Bilan-Token": csrf },
      });
      assert.equal(stRes.status, 200);
      const st = (await stRes.json()) as {
        overview: {
          netWorthBase: number;
          byRole: Array<{ role: string; balanceBase: number; accountCount: number }>;
          byBank: Array<{ bankName: string; accountCount: number; balanceBase: number }>;
          accounts: Array<{ id: string; alias: string; accountType: string; isPrimary: boolean; notes: string | null }>;
          hiddenAccounts: Array<{ id: string }>;
        };
      };

      // Net worth = 1000 (Rev RON) + 600 (100 GBP * 6) + 200 (Loan pocket) + 600 (Economii) + 500 (BT) = 2900 RON
      assert.equal(st.overview.netWorthBase, 2900);
      const roleSum = st.overview.byRole.reduce((s, r) => s + r.balanceBase, 0);
      assert.equal(roleSum, 2900);
      assert.equal(st.overview.byBank.length, 2);
      assert.equal(st.overview.hiddenAccounts.length, 1);
      assert.equal(st.overview.hiddenAccounts[0].id, "acc:rev-eur-empty");
      const primaryHub = st.overview.accounts.find((a) => a.id === "acc:rev-ron");
      assert.equal(primaryHub?.isPrimary, true);
      assert.equal(primaryHub?.alias, "Revolut Principal RON");
      assert.equal(primaryHub?.notes, "Cont principal flux zilnic");

      // Verify /api/reports returns zero double-counting, exact corridors, buckets, and MoM trends
      const repRes = await fetch(
        `${started.url}/api/reports?dateFrom=2026-11-01&dateTo=2026-12-31`,
        { headers: { "X-Bilan-Token": csrf } }
      );
      assert.equal(repRes.status, 200);
      const rep = (await repRes.json()) as {
        cashflow: {
          totals: { incomeBase: number; expensesBase: number };
          trends: {
            hasComparison: boolean;
            latestMonth: string;
            previousMonth: string;
            expensesChangePct: number;
            topCategoryMovers: Array<{ category: string; deltaBase: number }>;
          };
        };
        moneyFlow: {
          deduplication: { pairedMovements: number; pairedVolumeBase: number };
          hubs: Array<{ id: string; isPrimary: boolean; externalInflowBase: number; externalOutflowBase: number }>;
          buckets: Array<{
            id: string;
            accountType: string;
            fundedFromHubBase: number;
            returnedToHubBase: number;
            spentDirectlyBase: number;
          }>;
          corridors: Array<{ fromAccountId: string; toAccountId: string; kind: string; amountBase: number }>;
        };
      };

      // Real external income = 5000 (Nov salary) + 1800 (Dec GBP invoice) = 6800 (NEVER inflated by 1200 FX or 800 pocket or 200 return!)
      assert.equal(rep.cashflow.totals.incomeBase, 6800);
      // Real external expenses = 1000 (Nov groceries) + 1500 (Dec groceries) + 460 (Dec loan pay) = 2960
      assert.equal(rep.cashflow.totals.expensesBase, 2960);

      // Trends compare Dec vs Nov: expenses went 1000 -> 1960 (+96%)
      assert.equal(rep.cashflow.trends.hasComparison, true);
      assert.equal(rep.cashflow.trends.latestMonth, "2026-12");
      assert.equal(rep.cashflow.trends.previousMonth, "2026-11");
      assert.equal(rep.cashflow.trends.expensesChangePct, 96);
      assert.ok(rep.cashflow.trends.topCategoryMovers.some((m) => m.category === "Groceries" && m.deltaBase === 500));

      // Deduplication proof: 4 pairs (600 + 1200 + 800 + 200 = 2800 RON excluded cleanly)
      assert.equal(rep.moneyFlow.deduplication.pairedMovements, 4);
      assert.equal(rep.moneyFlow.deduplication.pairedVolumeBase, 2800);

      // Corridors accurately classified
      assert.ok(rep.moneyFlow.corridors.some((c) => c.kind === "fx_exchange" && c.amountBase === 1200));
      assert.ok(rep.moneyFlow.corridors.some((c) => c.kind === "pocket_funding" && c.amountBase === 800));
      assert.ok(rep.moneyFlow.corridors.some((c) => c.kind === "pocket_return" && c.amountBase === 200));
      assert.ok(rep.moneyFlow.corridors.some((c) => c.kind === "savings_allocation" && c.amountBase === 600));

      // Loan pocket tracks funding (+800), return (-200), and direct loan payment (-460)
      const loanBucket = rep.moneyFlow.buckets.find((b) => b.id === "acc:rev-loan");
      assert.ok(loanBucket);
      assert.equal(loanBucket.accountType, "pocket");
      assert.equal(loanBucket.fundedFromHubBase, 800);
      assert.equal(loanBucket.returnedToHubBase, 200);
      assert.equal(loanBucket.spentDirectlyBase, 460);

      // Verify direct call to getMoneyFlowReport works identically
      const dbRead = new BankDatabase(path.join(tmpHome, "data", "bilan.db"));
      const fx = new FxRateService(dbRead);
      const directMf = getMoneyFlowReport(dbRead, fx, "RON", {
        dateFrom: "2026-11-01",
        dateTo: "2026-12-31",
      });
      assert.equal(directMf.corridors.length, 4);
      dbRead.close();
    } finally {
      await wizard.stop();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});
