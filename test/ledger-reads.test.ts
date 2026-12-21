import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { BankDatabase } from "../src/db/database.js";
import { queryTransactions } from "../src/engine/analytics.js";
import { FxRateService } from "../src/fx/rates.js";

function ledger(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bilan-read-"));
  const file = join(dir, "test.db");
  const db = new BankDatabase(file);
  db.db.exec(`
    INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at)
      VALUES('c','mock','Bank','RO','','');
    INSERT INTO accounts(id,connection_id,external_id,bank_name,alias,currency,created_at,updated_at)
      VALUES('a','c','a','Demo','Main','RON','','');
    INSERT INTO transactions(id,account_id,amount,amount_base,currency,booking_date,merchant_key,notes,user_locked,created_at,updated_at)
      VALUES('one','a',-70,-70,'RON','2026-04-04','preserve','parent',1,'',''),
            ('two','a',5,5,'RON','2026-04-04','store',NULL,0,'','');
    INSERT INTO transaction_splits(transaction_id,amount,amount_base,category,note,created_at,updated_at)
      VALUES('one',-50,-50,' Office ','pens','',''),('one',-20,NULL,'Shopping',NULL,'','');
    INSERT INTO fx_rates(rate_date,from_currency,to_currency,rate,source,fetched_at)
      VALUES('2026-04-04','EUR','RON',5,'bnr','2026-04-04');
  `);
  db.close();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return file;
}

it("upgrades the v9 read model without touching ledger rows or replaying merchant backfills", t => {
  const file = ledger(t);
  const old = new BankDatabase(file);
  const before = old.all("SELECT * FROM transactions ORDER BY id");
  const splits = old.all("SELECT * FROM transaction_splits ORDER BY id");
  old.db.exec(`
    DROP INDEX idx_fx_freshness;
    DROP VIEW v_transaction_lines;
    CREATE VIEW v_transaction_lines AS SELECT id FROM transactions;
    PRAGMA user_version=9;
  `);
  old.close();
  const db = new BankDatabase(file);
  t.after(() => db.close());
  assert.equal(db.get<{user_version: number}>("PRAGMA user_version")?.user_version, 10);
  assert.deepEqual(db.all("SELECT * FROM transactions ORDER BY id"), before);
  assert.deepEqual(db.all("SELECT * FROM transaction_splits ORDER BY id"), splits);
  const rows = db.all<{ category: string; amount_base: number | null; notes: string | null }>(
    "SELECT category, amount_base, notes FROM v_transaction_lines WHERE transaction_id='one' ORDER BY split_id"
  );
  assert.deepEqual(rows.map(r => [r.category, r.amount_base, r.notes]), [["Office", -50, "pens"], ["Shopping", null, "parent"]]);
  assert.ok(db.get("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_fx_freshness'"));
  assert.deepEqual(db.all("PRAGMA foreign_key_check"), []);
  assert.equal(db.get<{ integrity_check: string }>("PRAGMA integrity_check")?.integrity_check, "ok");
});

it("keeps reports consistent during a concurrent commit and discards results on exit and on failure", t => {
  const file = ledger(t);
  const db = new BankDatabase(file);
  const writer = new BankDatabase(file);
  t.after(() => { writer.close(); db.close(); });
  const fx = new FxRateService(db, false);
  const rate = () => fx.getRate("EUR", "RON", "2026-04-04").rate;
  const page = () => queryTransactions(db, { limit: 1 });
  db.readSnapshot(() => {
    assert.equal(rate(), 5);
    assert.equal(page().totalMatches, 2);
    writer.transaction(() => {
      writer.run("UPDATE fx_rates SET rate=6");
      writer.run("UPDATE accounts SET hidden=1");
    });
    assert.equal(rate(), 5);
    assert.equal(page().totalMatches, 2);
  });
  assert.equal(page().totalMatches, 0);
  assert.equal(rate(), 6);
  assert.throws(() => db.readSnapshot(() => {
    assert.equal(rate(), 6);
    throw new Error("stop");
  }), /stop/);
  writer.run("UPDATE fx_rates SET rate=7");
  assert.equal(db.readSnapshot(rate), 7);
  db.transaction(() => {
    db.run("UPDATE accounts SET hidden=0");
    assert.equal(page().totalMatches, 2);
  });
  const after = page();
  assert.equal(after.nextOffset, 1);
  assert.equal(after.missingFxCount, 1);
  assert.equal(after.sumMatchingBase, -45);
  assert.equal(queryTransactions(db, { transactionId: "two" }).transactions[0].id, "two");
  assert.deepEqual(queryTransactions(db, { transactionId: "absent" }).transactions, []);
});
