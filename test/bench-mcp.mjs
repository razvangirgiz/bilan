// npm run bench:mcp -- 20000 25
// No real ledger or bank calls. Time the SDK client -> server -> client round trip.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BankDatabase } from "../dist/src/db/database.js";
import { loadConfig } from "../dist/src/config.js";
import { createBankMcpContext, createBankMcpServer } from "../dist/src/server.js";

const rows = Number(process.argv[2] ?? 1000);
const samples = Number(process.argv[3] ?? 25);
if (![rows, samples].every(n => Number.isSafeInteger(n) && n > 0) || rows > 1_000_000 || samples > 1000) {
  throw new Error("Usage: npm run bench:mcp -- [rows 1..1000000] [samples 1..1000]");
}
const homeDir = mkdtempSync(join(tmpdir(), "bilan-bench-"));
const dbPath = join(homeDir, "sample.db");
const db = new BankDatabase(dbPath);
const ctx = createBankMcpContext(loadConfig({ homeDir, dbPath, baseCurrency: "RON" }), db, { allowNetworkFx: false });
const metrics = [];

async function measure(profile, label, run) {
  const times = [];
  let result;
  for (let i = -2; i < samples; i++) {
    const start = performance.now();
    result = await run();
    if (i >= 0) times.push(performance.now() - start);
    if (result.isError) throw new Error("Failed benchmark " + label);
  }
  times.sort((a, b) => a - b);
  const percentile = p => Number(times[Math.ceil(p * samples) - 1].toFixed(3));
  metrics.push({
    profile, operation: label, medianMs: percentile(0.5), p95Ms: percentile(0.95),
    resultBytes: Buffer.byteLength(JSON.stringify(result)),
  });
}

async function bench(profile) {
  const server = createBankMcpServer(ctx, { transport: "stdio", scope: "full", profile });
  const client = new Client({ name: "bilan-bench", version: "1" });
  const [c, s] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(s);
    await client.connect(c);
    await measure(profile, "tools/list", () => client.listTools());
    const call = (name, args = {}, label = name) =>
      measure(profile, label, () => client.callTool({ name, arguments: args }));
    await call("overview");
    await call("list_accounts");
    await call("transactions");
    await call("transactions", { search: "Store 123", limit: 5 }, "search");
    await call("transactions", { transactionId: "tx-0000001" }, "payment by ID");
    await call("transactions", { direction: "debit", detail: "summary" }, "debit totals");
    await call("cashflow");
    await call("cashflow_forecast");
    await call("weekly_briefing");
  } finally {
    await client.close();
    await server.close();
  }
}

try {
  db.db.exec(`
    INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at)
      VALUES('c','mock','Demo','RO','','');
    INSERT INTO accounts(id,connection_id,external_id,bank_name,alias,currency,created_at,updated_at)
      VALUES('a','c','a','Demo','A','RON','',''), ('b','c','b','Demo','B','RON','','');
  `);
  db.run(`
    WITH RECURSIVE seq(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM seq WHERE x<?),
    sample AS (SELECT x, (x%50+1)*CASE WHEN x%61=0 THEN 1 ELSE -1 END AS amount FROM seq)
    INSERT INTO transactions(id, account_id, booking_date, amount, amount_base, currency,
      merchant_name, cleaned_merchant, merchant_key, category, created_at, updated_at)
    SELECT printf('tx-%07d',x), CASE WHEN x%2 THEN 'a' ELSE 'b' END,
      date('now','localtime','-'||(x%1100)||' days'), amount, amount, 'RON',
      'Store '||(x%600), 'Store '||(x%600), 'merchant-'||(x%600),
      CASE WHEN x%5=0 OR x%61=0 THEN NULL ELSE 'Shopping' END, '', '' FROM sample`,
    [rows]
  );
  for (const profile of ["full", "essentials"]) await bench(profile);
  console.log("In-memory MCP transport / synthetic ledger / Node " + process.versions.node,
    { rows, samples, warmups: 2 });
  console.table(metrics);
} finally {
  ctx.authServer.close();
  db.close();
  rmSync(homeDir, { recursive: true, force: true });
}
