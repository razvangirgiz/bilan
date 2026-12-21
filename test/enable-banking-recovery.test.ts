import assert from "node:assert/strict";
import { it } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadConfig } from "../src/config.js";
import { BankDatabase, type ConnectionRow } from "../src/db/database.js";
import { SyncService } from "../src/engine/sync.js";
import { addWish } from "../src/engine/wishlist.js";
import { listUnmarkedTransfers } from "../src/engine/marking.js";
import { FxRateService } from "../src/fx/rates.js";
import { EnableBankingProvider } from "../src/providers/enable-banking.js";
import { addDaysLocal } from "../src/utils/dates.js";

function bank(timeoutMs?: number) {
  const cfg = {
    appId: "test",
    privateKeyPath: "unused",
    redirectUri: "http://localhost",
    apiBaseUrl: "https://bank.invalid",
    timeoutMs,
  };
  const provider = new EnableBankingProvider(cfg);
  provider.createJwt = () => "synthetic";
  return provider;
}

it("reads a bounded per-attempt timeout and falls back safely on invalid config", () => {
  const homeDir = mkdtempSync(join(tmpdir(), "bilan-config-"));
  try {
    for (const [raw, want] of [
      ["75000", 75000],
      ["0", 60000],
      ["oops", 60000],
      ["10000000000", 60000],
    ]) {
      writeFileSync(join(homeDir, ".env"), "BILAN_ENABLE_BANKING_TIMEOUT_MS=" + raw);
      const cfg = loadConfig({ homeDir }, { preferFileOverEnv: true });
      assert.equal(cfg.enableBanking.timeoutMs, want);
    }
  } finally {
    rmSync(homeDir, { recursive: true, force: true });
  }
});

it("retries a GET with a fresh signal on timeout and a gateway error, then succeeds", async (t) => {
  const provider = bank(75);
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    signals.push(init.signal!);
    if (signals.length === 1) throw new DOMException("timeout", "TimeoutError");
    if (signals.length === 2) return new Response("", { status: 502 });
    return Response.json({ session_id: "ok" });
  });
  assert.equal((await provider.getSession("synthetic")).session_id, "ok");
  assert.equal(new Set(signals).size, 3);
  assert.ok(signals[0].aborted);
});

it("bounds retries, avoids replaying consent requests and omits account identifiers from errors", async (t) => {
  const provider = bank();
  let status = 504,
    calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response("sensitive-response", { status });
  });
  await assert.rejects(
    provider.getSession("sensitive-id"),
    (e) => String(e).includes("504") && !String(e).includes("sensitive")
  );
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(provider.exchangeCode("fixture"), /504/);
  assert.equal(calls, 1);
  for (status of [400, 401, 403, 429]) {
    calls = 0;
    await assert.rejects(provider.getSession("fixture"), new RegExp(String(status)));
    assert.equal(calls, 1);
  }
});

function setup() {
  const db = new BankDatabase(":memory:");
  const provider = bank();
  const sync = new SyncService(
    db,
    new FxRateService(db, false),
    loadConfig({ dbPath: ":memory:", baseCurrency: "RON", minSyncIntervalMinutes: 0 }),
    [provider]
  );
  const conn = sync.saveEnableBankingConnection({
    sessionId: "fixture",
    bankName: "Test",
    country: "RO",
    validUntil: new Date(Date.now() + 864000000).toISOString(),
    rawAccounts: [],
  });
  const getConn = () => db.get<ConnectionRow>("SELECT * FROM connections WHERE id=?", [conn.id])!;
  const date = addDaysLocal(-2);
  const tx = (id: string) => ({
    transaction_id: id,
    booking_date: date,
    transaction_amount: { amount: "10", currency: "RON" },
    credit_debit_indicator: "DBIT",
    creditor_name: "Spotify",
    status: "BOOK",
  });
  const accounts = [
    { uid: "a", currency: "RON" },
    { uid: "b", currency: "RON" },
  ];
  const balances = [{ balance_type: "CLBD", balance_amount: { amount: "100", currency: "RON" } }];
  return { db, provider, sync, conn, getConn, date, tx, accounts, balances };
}

it("keeps complete pages and the next account, avoids pending cleanup, and resumes without duplicates", async () => {
  const { db, provider, sync, conn, getConn, date, tx, accounts, balances } = setup();
  let fail = true;
  const seen: string[] = [];
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/")) return { accounts };
      if (path.endsWith("/balances")) return { balances };
      seen.push(path);
      if (path.includes("/b/")) return { transactions: [tx("second")] };
      if (path.includes("continuation_key=")) {
        if (fail) throw new DOMException("timeout", "TimeoutError");
        return { transactions: [tx("later")] };
      }
      return { transactions: [tx("first")], continuation_key: "next" };
    },
  });
  db.run(
    `INSERT INTO accounts(id,connection_id,external_id,bank_name,alias,currency,created_at,updated_at)
    VALUES('enable_banking:a',?,'a','Test','A','RON','','')`,
    [conn.id]
  );
  db.run(
    `INSERT INTO transactions(id,account_id,booking_date,amount,currency,status,created_at,updated_at)
    VALUES('pending','enable_banking:a',?,-20,'RON','pending','','')`,
    [date]
  );
  addWish(db,{name:"Bicycle",price:50,currency:"RON"});
  const [result] = await sync.syncAll({ force: true });
  assert.equal(db.get<{status:string}>("SELECT status FROM wish_items")!.status, "saving");
  assert.equal(result.status, "error");
  assert.equal(result.transactionsAdded, 2);
  assert.equal(result.accountsSynced, 1);
  assert.match(result.message!, /partial/i);
  assert.equal(getConn().last_synced_at, null);
  assert.ok(db.get("SELECT id FROM transactions WHERE id='pending'"));
  assert.equal(db.all("SELECT id FROM transactions WHERE category='Subscriptions & Software'").length, 2);
  assert.equal(db.all("SELECT * FROM sync_locks").length, 0);
  const run = db.get<{ transactions_added: number; accounts_synced: number }>("SELECT * FROM sync_runs")!;
  assert.equal(run.transactions_added, 2);
  assert.equal(run.accounts_synced, 1);
  assert.equal(db.all("SELECT * FROM forecast_snapshots").length,0);
  assert.equal(seen.length, 3);
  fail = false;
  const healed = await sync.syncConnection(conn.id, { force: true });
  assert.equal(healed.status, "success");
  assert.equal(healed.transactionsAdded, 1);
  assert.equal(healed.accountsSynced, 2);
  assert.equal(db.all("SELECT * FROM forecast_snapshots").length,1);
  assert.equal(db.get<{status:string}>("SELECT status FROM wish_items")!.status, "affordable");
  assert.ok(getConn().last_synced_at);
  assert.equal(getConn().last_error, null);
  assert.equal(db.all("SELECT id FROM transactions").length, 3);
  assert.ok(!db.get("SELECT id FROM transactions WHERE id='pending'"));
  assert.equal(db.all("PRAGMA foreign_key_check").length, 0);
  db.close();
});

it("continues after exhausted balance timeouts without replacing a known balance or advancing the sync date", async () => {
  const { db, provider, sync, conn, getConn, tx, accounts, balances } = setup();
  let slow = false;
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/")) return { accounts };
      if (path.endsWith("/balances")) {
        if (slow && path.includes("/a/")) throw new DOMException("timeout", "TimeoutError");
        return { balances };
      }
      return { transactions: slow ? [tx(path.includes("/a/") ? "a" : "b")] : [] };
    },
  });
  assert.equal((await sync.syncConnection(conn.id, { force: true })).status, "success");
  const prior = getConn().last_synced_at;
  slow = true;
  const result = await sync.syncConnection(conn.id, { force: true });
  assert.equal(result.status, "error");
  assert.match(result.message!, /balance/i);
  assert.equal(result.transactionsAdded, 2);
  assert.equal(getConn().last_synced_at, prior);
  assert.equal(
    db.get<{ balance: number }>("SELECT balance FROM accounts WHERE external_id='a'")!.balance,
    100
  );
  db.close();
});

it("keeps a current unsplit overview read-only while still repairing missing split amounts", async () => {
  const { db, sync, conn } = setup();
  db.run(
    `INSERT INTO accounts(id,connection_id,external_id,bank_name,alias,currency,created_at,updated_at)
     VALUES('a',?,'a','Bank','Main','RON','','')`,
    [conn.id]
  );
  db.db.exec(`
    INSERT INTO transactions(id,account_id,booking_date,amount,currency,amount_base,base_currency,created_at,updated_at)
    VALUES('paid','a','2026-01-03',-37,'RON',-37,'RON','','');
    PRAGMA query_only=ON;
  `);
  assert.deepEqual(await sync.recalculateBaseAmounts("RON"), { updated: 0, missingFx: 0 });
  db.db.exec(`
    PRAGMA query_only=OFF;
    INSERT INTO transaction_splits(transaction_id,category,amount,created_at,updated_at)
    VALUES('paid','Food',-12,'',''),('paid','Other',-25,'','');
  `);
  await sync.recalculateBaseAmounts("RON");
  assert.equal(db.get<{ n: number }>("SELECT SUM(amount_base) AS n FROM transaction_splits")?.n, -37);
  db.close();
});

it("skips unchanged transaction, split and counterparty writes and counts only real changes", async () => {
  const { db, provider, sync, conn, accounts, balances, tx, date } = setup();
  let pending = true;
  let memo: string | undefined = "Card payment";
  let agent = "BRDEROBU";
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/")) return { accounts: accounts.slice(0, 1) };
      if (path.endsWith("/balances")) return { balances };
      return {
        transactions: [
          { ...tx("paid"), remittance_information: memo, creditor_agent: { bic_fi: agent } },
          { ...tx("hold"), status: pending ? "PDNG" : "BOOK", value_date: pending ? null : date },
        ],
      };
    },
  });
  const run = async () => {
    const r = await sync.syncConnection(conn.id, { force: true });
    assert.equal(r.status, "success", r.message);
    const stored = db.get<{ transactions_updated: number }>(
      "SELECT transactions_updated FROM sync_runs ORDER BY id DESC LIMIT 1"
    )!;
    assert.equal(stored.transactions_updated, r.transactionsUpdated);
    return [r.transactionsAdded, r.transactionsUpdated];
  };
  assert.deepEqual(await run(), [2, 0]);
  db.db.exec(`
    UPDATE transactions SET user_locked=1,category='Personal',is_person_transfer=1,categorized_by='manual',
      updated_at='original',notes='keep' WHERE external_id='paid';
    INSERT INTO transaction_splits(transaction_id,category,amount,amount_base,created_at,updated_at)
      SELECT id,'Personal',amount,amount_base,'','original' FROM transactions WHERE external_id='paid';
    CREATE TEMP TABLE writes (kind TEXT);
    CREATE TEMP TRIGGER changed_tx AFTER UPDATE ON transactions BEGIN INSERT INTO writes VALUES('tx'); END;
    CREATE TEMP TRIGGER changed_parties AFTER INSERT ON transfer_parties BEGIN INSERT INTO writes VALUES('party'); END;
    CREATE TEMP TRIGGER changed_split AFTER UPDATE ON transaction_splits BEGIN INSERT INTO writes VALUES('split'); END;
  `);
  assert.deepEqual(await run(), [0, 0]);
  assert.equal(db.all("SELECT * FROM writes").length, 0);
  memo = undefined;
  assert.deepEqual(await run(), [0, 0]);
  pending = false;
  assert.deepEqual(await run(), [0, 1]);
  assert.equal(
    db.get<{ status: string }>("SELECT status FROM transactions WHERE external_id='hold'")!.status,
    "booked"
  );
  assert.equal(
    db.get<{ updated_at: string }>("SELECT updated_at FROM transactions WHERE external_id='paid'")!
      .updated_at,
    "original"
  );
  memo = "New bank details";
  assert.deepEqual(await run(), [0, 1]);
  assert.deepEqual(await run(), [0, 0]);
  const saved = db.get<{
    description: string;
    notes: string;
    is_person_transfer: number;
    category: string;
  }>("SELECT description,notes,is_person_transfer,category FROM transactions WHERE external_id='paid'")!;
  assert.deepEqual(
    [saved.description, saved.notes, saved.is_person_transfer, saved.category],
    [memo, "keep", 1, "Personal"]
  );
  assert.equal(db.all("SELECT * FROM writes WHERE kind='tx'").length, 2);
  agent = "INGBROBU";
  await run();
  assert.equal(db.get<{ conflict: number }>("SELECT conflict FROM transfer_parties")!.conflict, 1);
  db.close();
});

it("does not mistake a repeated continuation key for complete bank history", async () => {
  const { db, provider, sync, conn, getConn, accounts, balances, tx } = setup();
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/")) return { accounts: accounts.slice(0, 1) };
      if (path.endsWith("/balances")) return { balances };
      return { transactions: [tx("same")], continuation_key: "repeated" };
    },
  });
  const result = await sync.syncConnection(conn.id, { force: true });
  assert.equal(result.status, "error");
  assert.equal(result.transactionsAdded, 1);
  assert.equal(getConn().last_synced_at, null);
  db.close();
});

it("ignores replayed pages without bank IDs but preserves identical payments on valid pages", async () => {
  const { db, provider, sync, conn, accounts, balances, tx } = setup();
  let repeating = true;
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/")) return { accounts: accounts.slice(0, 1) };
      if (path.endsWith("/balances")) return { balances };
      const done = !repeating && path.includes("continuation_key=");
      return { transactions: [tx("")], continuation_key: done ? null : "next" };
    },
  });
  const partial = await sync.syncConnection(conn.id, { force: true });
  assert.equal(partial.status, "error");
  assert.equal(partial.transactionsAdded, 1);
  repeating = false;
  const full = await sync.syncConnection(conn.id, { force: true });
  assert.equal(full.status, "success");
  assert.equal(full.transactionsAdded, 1);
  assert.equal(db.all("SELECT id FROM transactions").length, 2);
  db.close();
});

it("returns payments to the personal transfer queue when a resync breaks a cross-bank pair", async () => {
  const { db, provider, sync, accounts, balances, tx } = setup();
  sync.saveEnableBankingConnection({
    sessionId: "second",
    bankName: "Second",
    country: "RO",
    validUntil: null,
    rawAccounts: [],
  });
  let amount = "10";
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/"))
        return { accounts: [{ ...accounts[Number(path.endsWith("second"))], cash_account_type: "CACC" }] };
      if (path.endsWith("/balances")) return { balances };
      if (path.includes("/a/"))
        return {
          transactions: [
            { ...tx("sent"), creditor_name: "John-Doe Smith", remittance_information: "Sent from Revolut" },
          ],
        };
      return {
        transactions: [
          {
            ...tx("received"),
            credit_debit_indicator: "CRDT",
            debtor_name: "John Doe Smith",
            transaction_amount: { amount, currency: "RON" },
            remittance_information: "Faster Payment",
          },
        ],
      };
    },
  });
  const first = await sync.syncAll({ force: true });
  assert.ok(first.every((r) => r.status === "success"));
  assert.equal(db.all("SELECT id FROM transactions WHERE is_internal_transfer=1").length, 2);
  assert.equal(listUnmarkedTransfers(db, {}).totalUnmarked, 0);
  const repeated = await sync.syncAll({ force: true });
  assert.ok(repeated.every((r) => r.status === "success" && r.transactionsUpdated === 0));
  amount = "15";
  const corrected = await sync.syncAll({ force: true });
  assert.ok(corrected.every((r) => r.status === "success"));
  assert.equal(db.all("SELECT id FROM transactions WHERE is_internal_transfer=1").length, 0);
  assert.equal(listUnmarkedTransfers(db, {}).totalUnmarked, 2);
  db.close();
});

it("does not infer cancellations from a partial bank when another bank succeeds", async () => {
  const { db, provider, sync, accounts, balances, conn, tx } = setup();
  sync.saveEnableBankingConnection({
    sessionId: "second",
    bankName: "Second",
    country: "RO",
    validUntil: null,
    rawAccounts: [],
  });
  db.run(
    `INSERT INTO accounts(id,connection_id,external_id,bank_name,alias,currency,created_at,updated_at)
    VALUES('enable_banking:a',?,'a','Test','A','RON','','')`,
    [conn.id]
  );
  db.run(
    `INSERT INTO subscriptions(id,account_id,merchant_clean,merchant_key,amount_native,currency,
    cadence,status,source,last_charge_date,next_expected_date,created_at,updated_at)
    VALUES('plan','enable_banking:a','Spotify','spotify',10,'RON','monthly','active','manual',?,?,'','')`,
    [addDaysLocal(-40), addDaysLocal(-10)]
  );
  const plan = () => db.get<{ status: string }>("SELECT status FROM subscriptions WHERE id='plan'")!.status;
  let slow = true;
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/"))
        return { accounts: [path.endsWith("second") ? accounts[1] : accounts[0]] };
      if (path.endsWith("/balances")) return { balances };
      if (path.includes("/b/"))
        return { transactions: [{ ...tx("purchase"), creditor_name: "Starbucks" }] };
      if (slow) throw new DOMException("timeout", "TimeoutError");
      return { transactions: [] };
    },
  });
  const results = await sync.syncAll({ force: true });
  assert.ok(results.some((r) => r.partial) && results.some((r) => r.status === "success"));
  assert.equal(
    db.get<{ category: string }>("SELECT category FROM transactions WHERE external_id='purchase'")
      ?.category,
    "Dining & Coffee"
  );
  assert.equal(plan(), "active");
  slow = false;
  assert.ok((await sync.syncAll({ force: true })).every((r) => r.status === "success"));
  assert.equal(plan(), "possibly_cancelled");
  db.close();
});

it("does not commit delayed data or overwrite a newer sync after the lock has changed owners", async () => {
  const { db, provider, sync, conn, getConn, accounts, balances, tx } = setup();
  Object.assign(provider, {
    request: async (_method: string, path: string) => {
      if (path.startsWith("/sessions/")) return { accounts };
      if (path.endsWith("/balances")) return { balances };
      db.run("UPDATE sync_locks SET owner='newer' WHERE connection_id=?", [conn.id]);
      db.run("UPDATE connections SET status='active',last_error=NULL WHERE id=?", [conn.id]);
      return { transactions: [tx("late")] };
    },
  });
  const result = await sync.syncConnection(conn.id, { force: true });
  assert.equal(result.status, "error");
  assert.equal(db.all("SELECT id FROM transactions").length, 0);
  assert.ok(db.get("SELECT * FROM sync_locks WHERE owner='newer'"));
  assert.equal(getConn().status, "active");
  assert.equal(getConn().last_error, null);
  db.close();
});

it("recognizes a live long-running lease when another reader opens the database", () => {
  const dir = mkdtempSync(join(tmpdir(), "bilan-slow-"));
  const file = join(dir, "test.db");
  try {
    const db = new BankDatabase(file);
    const old = new Date(Date.now() - 40 * 60_000).toISOString();
    db.run("INSERT INTO sync_locks VALUES('live','owner',?,?)", [
      old,
      new Date(Date.now() + 60_000).toISOString(),
    ]);
    for (const id of ["live", "dead"])
      db.run("INSERT INTO sync_runs(connection_id,started_at,status) VALUES(?,?,'running')", [id, old]);
    const reader = new BankDatabase(file);
    assert.ok(reader.get("SELECT 1 FROM sync_runs WHERE connection_id='dead' AND status='error'"));
    assert.ok(reader.get("SELECT 1 FROM sync_runs WHERE connection_id='live' AND status='running'"));
    reader.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("stops on 429 after page one, without dropping the page, retrying or contacting later accounts", async (t) => {
  const { db, sync, conn, accounts, balances, tx } = setup();
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/sessions/")) return Response.json({ accounts });
    if (url.endsWith("/balances")) return Response.json({ balances });
    requests++;
    if (requests === 1)
      return Response.json({ transactions: [tx("first")], continuation_key: "sensitive-key" });
    return new Response("sensitive-response", { status: 429 });
  });
  const result = await sync.syncConnection(conn.id, { force: true });
  assert.equal(result.status, "error");
  assert.equal(result.transactionsAdded, 1);
  assert.equal(requests, 2);
  assert.match(result.message!, /429/);
  assert.ok(!JSON.stringify(result).includes("sensitive"));
  assert.equal(db.all("SELECT * FROM sync_locks").length, 0);
  db.close();
});

it("preserves old pending rows outside the shorter period accepted by the bank", async (t) => {
  const { db, sync, conn, accounts, balances } = setup();
  let count = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/sessions/")) return Response.json({ accounts: accounts.slice(0, 1) });
    if (url.endsWith("/balances")) return Response.json({ balances });
    count++;
    if (count === 1) return new Response("WRONG_TRANSACTIONS_PERIOD", { status: 400 });
    assert.ok(url.includes("date_from=" + addDaysLocal(-89)));
    return Response.json({ transactions: [] });
  });
  db.run(
    `INSERT INTO accounts(id,connection_id,external_id,bank_name,alias,currency,created_at,updated_at)
    VALUES('enable_banking:a',?,'a','Test','A','RON','','')`,
    [conn.id]
  );
  db.run(
    `INSERT INTO transactions(id,account_id,booking_date,amount,currency,status,created_at,updated_at)
    VALUES('earlier','enable_banking:a',?,-10,'RON','pending','','')`,
    [addDaysLocal(-110)]
  );
  const result = await sync.syncConnection(conn.id, { force: true, daysBack: 180 });
  assert.equal(result.status, "success");
  assert.equal(count, 2);
  assert.ok(db.get("SELECT 1 FROM transactions WHERE id='earlier'"));
  db.close();
});

it("does not leave a lock behind if recording the run fails", async () => {
  const { db, sync, conn } = setup();
  db.db.exec(
    "CREATE TRIGGER no_run BEFORE INSERT ON sync_runs BEGIN SELECT RAISE(ABORT,'write failed'); END;"
  );
  await assert.rejects(sync.syncConnection(conn.id, { force: true }), /write failed/);
  assert.equal(db.all("SELECT * FROM sync_locks").length, 0);
  db.close();
});

it("records only complete, current balances and keeps a successful bank sync if storing the projection fails", async t=>{
  const {db,sync,provider,conn,accounts,balances,tx}=setup();
  t.after(()=>db.close());
  let all=true;
  Object.assign(provider,{
    request:async(_method:string,path:string)=>{
      if(path.startsWith("/sessions/"))return {accounts:all?accounts:accounts.slice(0,1)};
      if(path.endsWith("/balances"))return {balances};
      return {transactions:[tx(path.includes("/a/")?"debit-a":"debit-b")]};
    }
  });
  const snapshots=()=>db.all("SELECT * FROM forecast_snapshots");
  const warnings:string[]=[];
  t.mock.method(console,"warn",(s:string)=>{warnings.push(s);});
  db.run("CREATE TRIGGER stop_sample BEFORE INSERT ON forecast_snapshots BEGIN SELECT RAISE(ABORT,'no space'); END");
  assert.equal((await sync.syncAll({force:true}))[0].status,"success");
  assert.equal(warnings.filter(s=>s.includes("forecast")).length,1);
  assert.equal(snapshots().length,0);
  assert.equal(db.all("SELECT id FROM transactions").length,2);
  assert.equal(db.get<{status:string}>("SELECT status FROM sync_runs ORDER BY id DESC LIMIT 1")!.status,"success");
  db.run("DROP TRIGGER stop_sample");
  all=false;
  db.run("UPDATE accounts SET balance_updated_at='2025-01-01T10:00:00Z' WHERE external_id='b'");
  assert.equal((await sync.syncConnection(conn.id,{force:true})).status,"success");
  assert.equal(snapshots().length,0);
  all=true;
  assert.equal((await sync.syncAll({force:true}))[0].status,"success");
  assert.equal(snapshots().length,1);
  assert.equal((await sync.syncAll({force:true}))[0].status,"success");
  assert.equal(snapshots().length,1);
  assert.equal(db.all("SELECT id FROM transactions").length,2);
});
