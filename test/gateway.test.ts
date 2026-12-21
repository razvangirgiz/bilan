import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../src/config.js";
import { BankDatabase } from "../src/db/database.js";
import { assignAccountEntity, createEntity } from "../src/engine/entities.js";
import {
  createAgentToken,
  listAgentAuditLog,
  listAgentTokens,
  revokeAgentToken,
} from "../src/engine/tokens.js";
import { McpHttpGateway } from "../src/gateway/mcp-http.js";
import { createBankMcpContext } from "../src/server.js";
import { SetupWizardServer } from "../src/wizard/server.js";

async function createStreamableClient(
  mcpUrl: string,
  bearerToken: string
): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });
  const client = new Client({ name: "bilan-test-agent", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

describe("Universal Remote MCP HTTP/SSE Gateway & Scoped API Keys", () => {
  it("enforces Bearer auth, rejects query tokens & revoked keys, scopes tools & entities over Streamable HTTP, and prevents SSE session hijacking", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-gw-test-"));
    const dbPath = path.join(tmpDir, "data", "bilan.db");
    const config = loadConfig({ homeDir: tmpDir, dbPath, baseCurrency: "RON" });
    const db = new BankDatabase(dbPath);
    const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });
    const gateway = new McpHttpGateway({
      getContext: () => ctx,
      port: 0,
    });

    try {
      await ctx.syncService.seedDemoData();
      const ukEntity = createEntity(db, {
        name: "Acme UK Ltd",
        kind: "business",
        country: "GB",
        currency: "GBP",
      });

      const allAccounts = db.all<{ id: string; bank_name: string; currency: string }>(
        `SELECT a.id, c.bank_name, a.currency
         FROM accounts a
         JOIN connections c ON c.id = a.connection_id`
      );
      assert.ok(allAccounts.length >= 3);
      const ukAcc =
        allAccounts.find((a) => a.currency === "GBP") ?? allAccounts[0];
      const personalAcc = allAccounts.find((a) => a.id !== ukAcc.id)!;
      assignAccountEntity(db, ukAcc.id, ukEntity.id);

      const personalTx = db.get<{ id: string }>(
        `SELECT id FROM transactions WHERE account_id = ? LIMIT 1`,
        [personalAcc.id]
      )!;
      const ukTx = db.get<{ id: string }>(
        `SELECT id FROM transactions WHERE account_id = ? LIMIT 1`,
        [ukAcc.id]
      )!;
      assert.ok(personalTx?.id && ukTx?.id);

      const status = await gateway.start();
      assert.equal(status.running, true);
      assert.ok(status.port > 0);

      // 1. Health endpoint exposes zero financial data
      const healthRes = await fetch(`http://127.0.0.1:${status.port}/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as { ok: boolean; service: string };
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.service, "bilan-mcp");

      // 2. Unauthenticated & query-param tokens rejected with 401
      const noAuth = await fetch(status.localMcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      assert.equal(noAuth.status, 401);
      assert.ok(noAuth.headers.get("www-authenticate")?.includes("Bearer"));

      const roKey = createAgentToken(db, {
        name: "Hark",
        scope: "read_only",
        entityScope: null,
      });
      assert.ok(roKey.plaintext.startsWith("bilan_sk_"));

      const queryAuth = await fetch(
        `${status.localMcpUrl}?token=${encodeURIComponent(roKey.plaintext)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }
      );
      assert.equal(queryAuth.status, 401);

      const badAuth = await fetch(status.localMcpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer bilan_sk_invalid_secret_value_000000000000",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      assert.equal(badAuth.status, 401);

      const sseNoAuth = await fetch(status.localSseUrl);
      assert.equal(sseNoAuth.status, 401);

      // 3. Read-only all-entities agent via real StreamableHTTPClientTransport
      const roClient = await createStreamableClient(status.localMcpUrl, roKey.plaintext);
      try {
        const { tools } = await roClient.listTools();
        const names = new Set(tools.map((t) => t.name));
        assert.ok(names.size >= 10);
        for (const t of tools) {
          assert.equal(t.annotations?.readOnlyHint, true, `Read-only token exposed non-readonly tool: ${t.name}`);
        }
        assert.ok(names.has("overview"));
        assert.ok(names.has("transactions"));
        assert.ok(names.has("sync_status"));
        assert.ok(names.has("unmarked_transfers"));
        assert.ok(names.has("list_alerts"));
        assert.equal(names.has("tag_transactions"), false);
        assert.equal(names.has("mark_transaction"), false);
        assert.equal(names.has("acknowledge_alert"), false);
        assert.equal(names.has("manage_budgets"), false);
        assert.equal(names.has("import_csv"), false);
        assert.equal(names.has("start_bank_connect"), false);
        assert.equal(names.has("seed_demo_data"), false);

        const ovRes = await roClient.callTool({ name: "overview", arguments: {} });
        const ovText = (ovRes.content as Array<{ text: string }>)[0].text;
        const ovJson = JSON.parse(ovText) as {
          accounts: Array<{ id: string }>;
          securityNotice: string;
        };
        assert.equal(ovJson.accounts.length, allAccounts.length);
        assert.ok(ovJson.securityNotice.toLowerCase().includes("untrusted"));

        const syncRes = await roClient.callTool({ name: "sync_status", arguments: {} });
        const syncJson = JSON.parse(
          (syncRes.content as Array<{ text: string }>)[0].text
        ) as Record<string, unknown>;
        assert.equal("redirectUri" in syncJson, false);
      } finally {
        await roClient.close();
      }

      // 4. Entity-locked read-only key (Acme UK Ltd) — zero cross-entity leakage
      const ukRoKey = createAgentToken(db, {
        name: "UK Auditor",
        scope: "read_only",
        entityScope: ukEntity.id,
      });
      const ukClient = await createStreamableClient(
        status.localMcpUrl,
        ukRoKey.plaintext
      );
      try {
        // Attempt to bypass lock by passing entity="all" and entity="personal"
        const ovRes = await ukClient.callTool({
          name: "overview",
          arguments: { entity: "all" },
        });
        const ovJson = JSON.parse(
          (ovRes.content as Array<{ text: string }>)[0].text
        ) as {
          accounts: Array<{ id: string; entityId: string }>;
          byEntity: Array<{ id: string }>;
        };
        assert.equal(ovJson.accounts.length, 1);
        assert.equal(ovJson.accounts[0].id, ukAcc.id);
        assert.equal(ovJson.accounts[0].entityId, ukEntity.id);
        assert.equal(ovJson.byEntity.length, 1);
        assert.equal(ovJson.byEntity[0].id, ukEntity.id);

        const txRes = await ukClient.callTool({
          name: "transactions",
          arguments: { entity: "personal", limit: 100 },
        });
        const txJson = JSON.parse(
          (txRes.content as Array<{ text: string }>)[0].text
        ) as { transactions: Array<{ accountId: string }> };
        assert.ok(txJson.transactions.length > 0);
        assert.ok(txJson.transactions.every((t) => t.accountId === ukAcc.id));
      } finally {
        await ukClient.close();
      }

      // 5. Read-write key (Grokbot) gets write tools, still NEVER admin tools; entity-locked RW cannot tag cross-entity tx
      const rwKey = createAgentToken(db, {
        name: "Grokbot",
        scope: "read_write",
        entityScope: ukEntity.id,
      });
      const rwClient = await createStreamableClient(status.localMcpUrl, rwKey.plaintext);
      try {
        const { tools } = await rwClient.listTools();
        const names = new Set(tools.map((t) => t.name));
        assert.ok(names.has("tag_transactions"));
        assert.ok(names.has("manage_rules"));
        assert.ok(names.has("manage_budgets"));
        assert.ok(names.has("sync_now"));
        // Locked to single entity -> cannot manage global entities/accounts
        assert.equal(names.has("manage_entities"), false);
        assert.equal(names.has("update_account"), false);
        // Never available over HTTP
        assert.equal(names.has("import_csv"), false);
        assert.equal(names.has("start_bank_connect"), false);
        assert.equal(names.has("clear_demo_data"), false);

        // Cross-entity tag attempt is blocked by entity scope lock
        const blockedTag = await rwClient.callTool({
          name: "tag_transactions",
          arguments: {
            updates: [{ transactionId: personalTx.id, category: "Hacked" }],
          },
        });
        assert.equal(blockedTag.isError, true);
        const blockedText = (blockedTag.content as Array<{ text: string }>)[0].text;
        assert.ok(blockedText.toLowerCase().includes("scope") || blockedText.toLowerCase().includes("outside"));

        // Same-entity tag succeeds
        const allowedTag = await rwClient.callTool({
          name: "tag_transactions",
          arguments: {
            updates: [{ transactionId: ukTx.id, category: "UK Operations" }],
          },
        });
        assert.notEqual(allowedTag.isError, true);
      } finally {
        await rwClient.close();
      }

      // 6. SSE session ownership check: Token B cannot POST into Token A's SSE session
      const sseSessionId = await new Promise<string>((resolve, reject) => {
        const req = http.get(
          status.localSseUrl,
          { headers: { Authorization: `Bearer ${roKey.plaintext}` } },
          (res) => {
            assert.equal(res.statusCode, 200);
            let buf = "";
            res.on("data", (chunk: Buffer) => {
              buf += chunk.toString("utf8");
              const m = /sessionId=([a-zA-Z0-9-]+)/.exec(buf);
              if (m?.[1]) {
                resolve(m[1]);
                // Keep socket open slightly until hijack test finishes
                setTimeout(() => req.destroy(), 400);
              }
            });
          }
        );
        req.on("error", reject);
      });

      const hijackRes = await fetch(
        `http://127.0.0.1:${status.port}/messages?sessionId=${encodeURIComponent(sseSessionId)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ukRoKey.plaintext}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }
      );
      assert.equal(hijackRes.status, 403);

      // 7. Revoking a key immediately invalidates it
      assert.equal(revokeAgentToken(db, roKey.token.id), true);
      const afterRevoke = await fetch(status.localMcpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${roKey.plaintext}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      assert.equal(afterRevoke.status, 401);

      // 8. Audit log & usage counts recorded
      const logs = listAgentAuditLog(db, 50);
      assert.ok(logs.some((l) => l.tokenName === "Hark" && l.method === "tool:overview" && l.status === "ok"));
      assert.ok(logs.some((l) => l.status === "denied"));
      const tokens = listAgentTokens(db);
      const harkRow = tokens.find((t) => t.id === roKey.token.id)!;
      assert.ok(harkRow.requestCount >= 1);
      assert.equal(harkRow.active, false);
    } finally {
      await gateway.stop();
      ctx.authServer.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exposes CSRF-protected /api/gateway* management routes on SetupWizardServer", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-gw-wiz-"));
    const wizard = new SetupWizardServer({
      dbPath: "./data/bilan.db",
      port: 0,
      gatewayPort: 0,
      homeDir: tmpDir,
      allowNetworkFx: false,
      enableHttpsCallback: false,
      skipLaunchctl: true,
    });

    try {
      const started = await wizard.start();
      assert.ok(started.gatewayUrl);
      assert.ok(wizard.gatewayPort > 0);

      // Missing CSRF token -> 403
      const unauth = await fetch(`${started.url}/api/gateway`);
      assert.equal(unauth.status, 403);

      const headers = {
        "X-Bilan-Token": wizard.token,
        "Content-Type": "application/json",
      };

      const gwStatus = (await (
        await fetch(`${started.url}/api/gateway`, { headers })
      ).json()) as { running: boolean; port: number; tokens: unknown[] };
      assert.equal(gwStatus.running, true);
      assert.equal(gwStatus.port, wizard.gatewayPort);
      assert.equal(gwStatus.tokens.length, 0);

      // Mint key via Web API
      const minted = (await (
        await fetch(`${started.url}/api/gateway/tokens`, {
          method: "POST",
          headers,
          body: JSON.stringify({ name: "ChatGPT", scope: "read_only" }),
        })
      ).json()) as {
        token: { id: string; name: string };
        plaintext: string;
        gateway: { activeTokenCount: number };
      };
      assert.equal(minted.token.name, "ChatGPT");
      assert.ok(minted.plaintext.startsWith("bilan_sk_"));
      assert.equal(minted.gateway.activeTokenCount, 1);

      // Verify live MCP call succeeds using minted key
      const client = await createStreamableClient(started.gatewayUrl!, minted.plaintext);
      try {
        const res = await client.callTool({ name: "overview", arguments: {} });
        assert.notEqual(res.isError, true);
      } finally {
        await client.close();
      }

      // Revoke via Web API
      const rev = (await (
        await fetch(`${started.url}/api/gateway/tokens/revoke`, {
          method: "POST",
          headers,
          body: JSON.stringify({ id: minted.token.id }),
        })
      ).json()) as { revoked: boolean; gateway: { activeTokenCount: number } };
      assert.equal(rev.revoked, true);
      assert.equal(rev.gateway.activeTokenCount, 0);

      // Toggle gateway off & back on
      const offRes = (await (
        await fetch(`${started.url}/api/gateway/toggle`, {
          method: "POST",
          headers,
          body: JSON.stringify({ enabled: false }),
        })
      ).json()) as { running: boolean };
      assert.equal(offRes.running, false);

      const onRes = (await (
        await fetch(`${started.url}/api/gateway/toggle`, {
          method: "POST",
          headers,
          body: JSON.stringify({ enabled: true }),
        })
      ).json()) as { running: boolean };
      assert.equal(onRes.running, true);
    } finally {
      await wizard.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
