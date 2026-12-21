import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../src/config.js";
import { BankDatabase } from "../src/db/database.js";
import { queryTransactions } from "../src/engine/analytics.js";
import { createAgentToken } from "../src/engine/tokens.js";
import { createBankMcpContext, createBankMcpServer, type McpAccessPolicy } from "../src/server.js";

function fixture(t: TestContext) {
  const db = new BankDatabase(":memory:");
  t.after(() => db.close());
  db.db.exec(`
    INSERT INTO entities(id,name,kind,created_at,updated_at) VALUES ('co','Other Company','business','','');
    INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at) VALUES
      ('one','mock','Demo','RO','',''), ('two','mock','Other Bank','RO','',''), ('h','mock','Hidden Bank','RO','','');
    INSERT INTO accounts(id,connection_id,entity_id,external_id,bank_name,alias,currency,hidden,created_at,updated_at) VALUES
      ('a','one','personal','a','Demo','Main','RON',0,'',''),
      ('b','two','co','b','Other Bank','Other Account','RON',0,'',''),
      ('z','h','personal','z','Hidden Bank','Hidden Account','RON',1,'','');
    INSERT INTO transactions(id,account_id,amount,amount_base,currency,booking_date,merchant_name,notes,created_at,updated_at) VALUES
      ('split','a',-100,-100,'RON','2026-06-11','Store','parent note','',''),
      ('second','a',-20,-20,'RON','2026-06-10','Cafe',NULL,'',''),
      ('first','a',-20,-20,'RON','2026-06-10','Cafe',NULL,'',''),
      ('other','b',-60,-60,'RON','2026-06-10','Other Shop',NULL,'',''),
      ('hidden','z',-90,-90,'RON','2026-06-10','Hidden Shop',NULL,'','');
    INSERT INTO transaction_splits(transaction_id,amount,amount_base,category,note,created_at,updated_at) VALUES
      ('split',-70,-70,'Office','pens','',''),('split',-30,-30,'Groceries','fruit','','');
    INSERT INTO sync_runs(connection_id,started_at,status) VALUES ('one','','ok');
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<16)
      INSERT INTO sync_runs(connection_id,started_at,status,error_message) SELECT 'h','','error','Hidden run' FROM n;
  `);
  const config = loadConfig({ dbPath: ":memory:", baseCurrency: "RON" });
  const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });
  t.after(() => ctx.authServer.close());
  async function connect(policy?: McpAccessPolicy) {
    const server = createBankMcpServer(ctx, policy);
    const client = new Client({ name: "test-agent", version: "1" });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    await client.connect(c);
    t.after(async () => { await client.close(); await server.close(); });
    async function call(name: string, args: Record<string, unknown> = {}, expectError = false) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(!!result.isError, expectError, name + " " + JSON.stringify(args));
      return JSON.parse((result.content as { text: string }[])[0].text);
    }
    return { client, call };
  }
  return { db, connect };
}

it("matches whole payment amounts, split category totals and notes consistently", t => {
  const { db } = fixture(t);
  for (const [filters, total, spent] of [
    [{ minAmountBase: 90 }, 1, 100],
    [{ minAmountBase: 90, category: "Office" }, 1, 70],
    [{ maxAmountBase: 75, category: "Office" }, 0, 0],
    [{ search: "parent note" }, 1, 100],
    [{ search: "fruit" }, 1, 30],
    [{ search: "fruit", category: "Office" }, 0, 0],
  ] as const) {
    const res = queryTransactions(db, { ...filters, entity: "personal" });
    assert.equal(res.totalMatches, total, JSON.stringify(filters));
    assert.equal(res.returned, total, JSON.stringify(filters));
    assert.equal(res.outflowBase, spent);
    assert.equal(res.sumMatchingBase, spent ? -spent : 0);
  }
});

it("supports totals, short pages with a stable tie break, and lookup by ID without hidden data", async t => {
  const { connect } = fixture(t);
  const { call } = await connect({ transport: "http", scope: "read_only", entityScope: "personal" });
  const totals = await call("transactions", { detail: "summary" });
  assert.equal(totals.totalMatches, 3);
  assert.equal(totals.outflowBase, 140);
  assert.equal(totals.baseCurrency, "RON");
  assert.equal(totals.transactions, undefined);
  const page = await call("transactions", { detail: "compact", limit: 2 });
  assert.equal(page.totalMatches, totals.totalMatches);
  assert.deepEqual(page.transactions.map((r: { id: string }) => r.id), ["split", "first"]);
  assert.equal(page.transactions[0].notes, undefined);
  assert.match(page.securityNotice, /untrusted/);
  assert.equal(page.nextOffset, 2);
  assert.equal(page.hasMore, true);
  const end = await call("transactions", { limit: 2, offset: page.nextOffset });
  assert.equal(end.transactions[0].id, "second");
  assert.equal(end.hasMore, false);
  assert.equal(end.nextOffset, null);
  const empty = await call("transactions", { offset: 100 });
  assert.equal(empty.totalMatches, 3);
  assert.equal(empty.nextOffset, null);
  assert.deepEqual(empty.transactions, []);
  const single = await call("transactions", { transactionId: "split" });
  assert.equal(single.totalMatches, 1);
  assert.equal(single.transactions[0].notes, "parent note");
  assert.equal(single.transactions[0].splits.length, 2);
  for (const transactionId of ["hidden", "other", "missing"]) {
    const result = await call("transactions", { transactionId, entity: "co" });
    assert.equal(result.totalMatches, 0);
    assert.deepEqual(result.transactions, []);
  }
  const queue = await call("list_uncategorized", { limit: 1 });
  const next = await call("list_uncategorized", { offset: queue.nextOffset, limit: 1 });
  assert.equal(next.transactions[0].id, "second");
  assert.equal(next.nextOffset, null);
});

it("reports invalid filters and nested input before executing a handler, and records failures", async t => {
  const { db, connect } = fixture(t);
  const { token } = createAgentToken(db, { name: "agent", scope: "read_write" });
  const { call } = await connect({ transport: "http", scope: "read_write", tokenId: token.id });
  for (const [tool, args] of [
    ["transactions", { from: "2026-05-01" }],
    ["transactions", { dateTo: "2026-02-29" }],
    ["transactions", { minAmountBase: 4, maxAmountBase: 2 }],
    ["transactions", { minAmountBase: -1 }],
    ["transactions", { search: "   " }],
    ["transactions", { offset: -1 }],
    ["cashflow", { dateFrom: "2026-06-02", dateTo: "2026-06-01" }],
    ["sync_status", { refresh: true }],
    ["manage_rules", { action: "create", rule: { name: "test", matchMerchat: "Shop", setCategory: "Shopping" } }],
  ] as const) {
    const res = await call(tool, args, true);
    assert.equal(res.error.code, "INVALID_ARGUMENTS");
    assert.ok(res.error.message);
    assert.ok(res.error.hint);
  }
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM rules")?.n, 0);
  const failed = await call("can_afford", { amount: 1, currency: "1?!" }, true);
  assert.ok(failed.error.code);
  await call("transactions", { limit: 1 });
  const log = db.all<{ status: string }>("SELECT status FROM agent_audit_log ORDER BY id");
  assert.deepEqual(log.map(r => r.status), [...Array(10).fill("error"), "ok"]);
});

it("filters recent runs to visible connections before taking the latest 15", async t => {
  const { connect } = fixture(t);
  for (const entityScope of ["personal", null]) {
    const { call } = await connect({ transport: "http", scope: "read_only", entityScope });
    const status = await call("sync_status");
    assert.equal(status.recentSyncRuns.length, 1);
    assert.equal(status.recentSyncRuns[0].connection_id, "one");
    assert.doesNotMatch(JSON.stringify(status), /Hidden|redirectUri/);
  }
});


it("isolates catalogs, informs agents of defaults and never changes the ledger in essentials", async t => {
  const { db, connect } = fixture(t);
  const local = await connect();
  const small = await connect({ transport: "stdio", scope: "full", profile: "essentials" });
  const reader = await connect({ transport: "sse", scope: "read_only", entityScope: "id:co" });
  const [full, essentials, ro] = await Promise.all([local, small, reader].map(session => session.client.listTools()));
  assert.ok(full.tools.length >= 55);
  assert.equal(essentials.tools.length, 12);
  assert.ok(Buffer.byteLength(JSON.stringify(essentials)) < 12_000);
  assert.ok(full.tools.some(tool => tool.name === "import_statement"));
  assert.equal(full.tools.find(t => t.name === "weekly_briefing")?.annotations?.readOnlyHint, false);
  assert.equal(ro.tools.find(tool => tool.name === "import_statement"), undefined);
  for (const list of [essentials, ro]) {
    assert.ok(list.tools.every(tool => tool.annotations?.readOnlyHint === true));
    assert.ok(list.tools.every(tool => tool.inputSchema.additionalProperties === false));
  }
  assert.match(small.client.getInstructions()!, /short/i);
  assert.doesNotMatch(small.client.getInstructions()!, /Other Company|Hidden Shop/);
  const changes = () => db.get<{ n: number }>("SELECT total_changes() n")!.n;
  const before = changes();
  const defaultPage = await small.call("transactions");
  assert.equal(defaultPage.detail, "compact");
  const short = await small.call("overview");
  assert.ok(short.byEntity.some((e: { entity: string }) => e.entity === "id:personal"));
  assert.ok(short.today.match(/^\d{4}-\d{2}-\d{2}$/));
  assert.equal(short.accounts, undefined);
  const one = await small.call("transactions", { transactionId: "split" });
  assert.equal(one.detail, "full");
  assert.equal(one.transactions[0].notes, "parent note");
  assert.equal((await small.call("transactions", { accountId: "z" })).totalMatches, 0);
  assert.equal((await small.call("list_accounts", { includeHidden: true })).accounts.length, 2);
  assert.equal((await small.call("sync_status")).recentSyncRuns, undefined);
  assert.equal((await small.call("sync_status", { detail: "full" })).redirectUri, undefined);
  await small.call("weekly_briefing");
  for (const name of ["sync_now", "tag_transactions", "start_bank_connect", "manage_rules"]) {
    assert.equal((await small.call(name, {}, true)).error.code, "TOOL_UNAVAILABLE");
  }
  const [business, combined] = await Promise.all([reader.call("transactions"), local.call("transactions")]);
  assert.equal(business.totalMatches, 1);
  assert.equal(business.transactions[0].id, "other");
  assert.equal(combined.totalMatches, 4);
  assert.equal(combined.detail, "full");
  const resource = await reader.client.readResource({ uri: "bilan://context" });
  assert.doesNotMatch(JSON.stringify(resource), /Hidden Bank|Main/);
  assert.equal(changes(), before);
  assert.deepEqual(await local.client.listTools(), full);
  assert.equal((await small.call("transactions", { detail: "summary" })).outflowBase, 200);
  db.run("UPDATE transactions SET amount=-45,amount_base=-45 WHERE id='first'");
  assert.equal((await small.call("transactions", { detail: "summary" })).outflowBase, 225);
});

it("keeps summaries consistent with full reports and historical end dates", async t => {
  const { db, connect } = fixture(t);
  const { call } = await connect({ transport: "http", scope: "read_only", entityScope: "personal" });
  const filter = { months: 2, dateTo: "2026-06-30" };
  const flow = await call("cashflow", filter);
  const quick = await call("cashflow", { ...filter, detail: "summary" });
  assert.deepEqual(quick.period, { dateFrom: "2026-05-01", dateTo: "2026-06-30" });
  assert.equal(quick.totals.expensesBase, 140);
  assert.deepEqual(quick.totals, flow.totals);
  assert.deepEqual(quick.monthly, flow.monthly);
  assert.equal(quick.moneyFlow, undefined);
  assert.ok(flow.moneyFlow);
  const full = await call("cashflow_forecast", { days: 7, detail: "events" });
  const forecast = await call("cashflow_forecast", { days: 7, detail: "summary" });
  assert.equal(forecast.byEntity[0].days, undefined);
  for (const k of ["status","issues","minimumBalanceBase","firstBelowReserve","firstAccountShortfall","closingBalanceBase"]) {
    assert.deepEqual(forecast.byEntity[0][k], full.byEntity[0][k]);
  }
  const snapshot = await call("overview", { detail: "summary" });
  assert.equal(snapshot.byEntity.length, 1);
  assert.equal(snapshot.byEntity[0].id, "personal");
  db.run("UPDATE transactions SET amount_base=NULL WHERE id='first'");
  const noFx = await call("transactions", { detail: "summary" });
  assert.equal(noFx.missingFxCount, 1);
  assert.equal(noFx.totalMatches, 3);
  assert.equal(noFx.outflowBase, 120);
});

it("fails an entire invalid edit before updating any rows and surfaces fresh results after a valid edit", async t => {
  const { db, connect } = fixture(t);
  const { call } = await connect();
  const edit = { transactionId: "first", category: "Dining" };
  const bad = await call("tag_transactions", { updates: [edit, { transactionId: "second", categroy: "Office" }] }, true);
  assert.equal(bad.error.code, "INVALID_ARGUMENTS");
  assert.match(bad.error.message, /updates\.1/);
  assert.equal(db.get<{ category: string | null }>("SELECT category FROM transactions WHERE id='first'")!.category, null);
  const before = await call("list_uncategorized", { detail: "summary" });
  await call("tag_transactions", { updates: [edit] });
  const after = await call("list_uncategorized", { detail: "summary" });
  assert.equal(after.totalMatches, before.totalMatches - 1);
  const found = await call("transactions", { transactionId: "first" });
  assert.equal(found.transactions[0].category, "Dining");
});


it("looks up one refund without losing earlier competing credits or borrowing another workspace's debit", async t => {
  const { db, connect } = fixture(t);
  db.db.exec(`
    INSERT INTO transactions(id,account_id,amount,amount_base,currency,booking_date,merchant_key,created_at,updated_at)
      VALUES('purchase','a',-70,-70,'RON','2026-03-30','shop','',''),
            ('refund','a',70,70,'RON','2026-04-01','shop','',''),
            ('other-credit','a',70,70,'RON','2026-04-02','shop','',''),
            ('other-purchase','b',-70,-70,'RON','2026-03-31','shop','','');
  `);
  const { call } = await connect({ transport: "http", scope: "read_only", entityScope: "personal" });
  const result = await call("transactions", { dateFrom: "2026-04-01", dateTo: "2026-04-02" });
  assert.equal(result.uncategorizedCount, 1);
  assert.equal((await call("transactions", { transactionId: "refund" })).uncategorizedCount, 0);
  assert.equal((await call("transactions", { transactionId: "other-credit" })).uncategorizedCount, 1);
  const queue = await call("list_uncategorized");
  assert.ok(queue.transactions.some((r: { id: string }) => r.id === "other-credit"));
  assert.ok(!queue.transactions.some((r: { id: string }) => r.id === "refund"));
});

it("breaks ties by name before cutting off the top 15 merchants", async t => {
  const { db, connect } = fixture(t);
  const names = Array.from({ length: 17 }, (_, i) => "Store " + String.fromCharCode(65 + i));
  for (const name of [...names].reverse()) {
    db.run(
      `INSERT INTO transactions(id,account_id,amount,amount_base,currency,booking_date,merchant_name,created_at,updated_at)
       VALUES (?,'a',-50,-50,'RON','2026-07-01',?,'','')`, [name, name]
    );
  }
  const { call } = await connect({ transport: "http", scope: "read_only" });
  const result = await call("cashflow", { dateFrom: "2026-07-01", dateTo: "2026-07-01" });
  assert.equal(result.totals.expensesBase, 850);
  assert.deepEqual(result.topMerchants.map((m: { merchant: string }) => m.merchant), names.slice(0, 15));
});
