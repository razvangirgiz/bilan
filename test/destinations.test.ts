import assert from "node:assert/strict";
import { it } from "node:test";
import { BankDatabase } from "../src/db/database.js";
import { partyFromBank } from "../src/providers/party.js";
import { manageDestinations, saveParty } from "../src/engine/destinations.js";
import { detectInternalTransfers } from "../src/engine/transfers.js";
import { queryTransactions } from "../src/engine/analytics.js";
import { EnableBankingProvider } from "../src/providers/enable-banking.js";
import { SyncService } from "../src/engine/sync.js";
import { FxRateService } from "../src/fx/rates.js";
import { loadConfig } from "../src/config.js";

function fake(code: string, suffix="1234") {
  const bban = code+"000000000000"+suffix;
  let rem=0;
  for (const c of bban+"RO00") {
    const n=parseInt(c,36);
    rem=(rem*(n>9?100:10)+n)%97;
  }
  return "RO"+String(98-rem).padStart(2,"0")+bban;
}
const iban=fake("BRDE");
const brd=partyFromBank(iban)!;
function setup(){
  const db=new BankDatabase(":memory:");
  db.db.exec(`INSERT INTO entities(id,name,kind,created_at,updated_at) VALUES('biz','Business','business','','');
    INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at)
      VALUES('c','enable_banking','Revolut','RO','','');
    INSERT INTO accounts(id,connection_id,entity_id,external_id,bank_name,alias,currency,created_at,updated_at)
      VALUES('a','c','personal','a','Revolut','a','RON','',''),
            ('b','c','biz','b','Revolut','b','RON','',''),
            ('d','c','personal','d','Other','d','RON','','');`);
  function tx(id:string, account="a",amount=-16) {
    db.run(`INSERT INTO transactions(id,account_id,booking_date,amount,currency,amount_base,merchant_name,created_at,updated_at)
      VALUES(?,?,'2026-11-12',?,'RON',?,'Same Name','','')`,[id,account,amount,amount]);
  }
  const internal=(id:string)=>db.get<{flag:number}>("SELECT is_internal_transfer flag FROM transactions WHERE id=?",[id])!.flag;
  return {db,tx,internal};
}
const remember = {action:"remember",confirmed:true,transactionId:"x",label:"My BRD"} as const;

it("validates IBAN and separates bank identity from account identity",()=>{
  assert.equal(brd.bank,"BRD");
  assert.equal(partyFromBank(iban.toLowerCase().replace("brde"," brde "))?.fingerprint,brd.fingerprint);
  assert.equal(partyFromBank(iban.slice(0,-1)+"5"),undefined);
  assert.equal(partyFromBank(null,"BRDEROBUXXX")?.bank,"BRD");
  assert.equal(partyFromBank(null,"BRDEROBU")?.fingerprint,null);
  assert.equal(partyFromBank(iban,"INGBROBU")?.conflict,true);
  assert.ok(!JSON.stringify(brd).includes(iban));
});

it("remembers a verified destination only in the same profile and undoes only its own flags",()=>{
  const {db,tx,internal}=setup();
  for(const id of ["x","z","locked","pending","split","categorized","other","biz"]) {
    tx(id,id==="biz"?"b":"a");
    saveParty(db,id,id==="other"?partyFromBank(fake("BRDE","9999")):brd);
  }
  db.db.exec(`UPDATE transactions SET user_locked=1 WHERE id='locked';
    UPDATE transactions SET status='pending' WHERE id='pending';
    UPDATE transactions SET category='Travel',categorized_by='manual' WHERE id='categorized';
    INSERT INTO transaction_splits(transaction_id,category,amount,amount_base,created_at,updated_at) VALUES('split','Shopping',-16,-16,'','');`);
  assert.throws(()=>manageDestinations(db,"biz",remember));
  assert.throws(()=>manageDestinations(db,"personal",{...remember,confirmed:false}));
  assert.throws(()=>manageDestinations(db,"personal",{...remember,label:iban}));
  assert.deepEqual(manageDestinations(db,"personal",remember),{marked:2,cleared:0});
  assert.equal(internal("x"),1);
  assert.equal(internal("z"),1);
  for(const id of ["locked","pending","split","categorized","other","biz"]) assert.equal(internal(id),0);
  tx("future"); saveParty(db,"future",brd); detectInternalTransfers(db);
  assert.equal(internal("future"),1);
  const report=queryTransactions(db,{entity:"personal",search:"My BRD",bankName:"Revolut"});
  assert.equal(report.totalMatches,7);
  assert.equal(report.outflowBase,64);
  assert.ok(!JSON.stringify(report).includes(brd.fingerprint!));
  const registrationId=db.get<{id:string}>("SELECT id FROM own_destinations")!.id;
  assert.throws(()=>manageDestinations(db,"biz",{action:"forget",registrationId,confirmed:true}));
  manageDestinations(db,"personal",{action:"forget",registrationId,confirmed:true});
  assert.equal(internal("x"),0);
  db.close();
});

it("a name or a BIC cannot teach ownership; a one-off confirmation affects only one payment",()=>{
  const {db,tx,internal}=setup();
  tx("x"); tx("y"); tx("z","d",16);
  saveParty(db,"x",partyFromBank(null,"BRDEROBU"));
  saveParty(db,"y",partyFromBank(null,"BRDEROBU"));
  detectInternalTransfers(db);
  assert.equal(internal("x"),0);
  assert.equal(internal("y"),0);
  assert.throws(()=>manageDestinations(db,"personal",remember));
  manageDestinations(db,"personal",{...remember,action:"confirm_once"});
  assert.equal(internal("x"),1);
  assert.equal(internal("y"),0);
  manageDestinations(db,"personal",{...remember,action:"forget_once"});
  assert.equal(internal("x"),0);
  db.close();
});

it("never learns from a conflicting repeat import or a hidden account",()=>{
  const {db,tx,internal}=setup();
  tx("x");saveParty(db,"x",brd);
  db.run("INSERT INTO connected_iban VALUES('d',?)",[brd.fingerprint]);
  db.run("UPDATE accounts SET hidden=1 WHERE id='d'");
  detectInternalTransfers(db);
  assert.equal(internal("x"),0);
  db.run("UPDATE accounts SET hidden=0 WHERE id='d'");
  detectInternalTransfers(db);
  assert.equal(internal("x"),1);
  saveParty(db,"x",partyFromBank(fake("INGB")));detectInternalTransfers(db);
  assert.equal(internal("x"),0);
  assert.throws(()=>manageDestinations(db,"personal",remember));
  db.close();
});

it("imports debit creditor and credit debtor, re-syncs idempotently and never persists raw IBAN",async()=>{
  const db=new BankDatabase(":memory:");
  const provider=new EnableBankingProvider({appId:"test",privateKeyPath:"/nonexistent",redirectUri:"http://localhost",apiBaseUrl:"https://example.invalid"});
  provider.fetchAccounts=async()=>[{externalId:"abc",bankName:"Revolut",defaultAlias:"Revo",accountType:"checking",currency:"RON",balance:1,availableBalance:1,ibanLast4:null}];
  const date=new Date().toISOString().slice(0,10);
  Object.assign(provider,{request:async()=>({transactions:["DBIT","CRDT"].map((sign,i)=>({
    transaction_id:"tx"+i,transaction_amount:{amount:"16.00",currency:"RON"},credit_debit_indicator:sign,
    booking_date:date,creditor_account:{iban},debtor_account:{iban:fake("INGB")},status:"BOOK"
  }))})});
  const sync=new SyncService(db,new FxRateService(db,false),loadConfig({dbPath:":memory:",baseCurrency:"RON",minSyncIntervalMinutes:0}),[provider]);
  const conn=sync.saveEnableBankingConnection({sessionId:"mock",bankName:"Revolut",country:"RO",
    validUntil:new Date(Date.now()+86400000*10).toISOString(),rawAccounts:[]});
  for(let i=0;i<2;i++) {
    const result=await sync.syncConnection(conn.id,{force:true,daysBack:30});
    assert.notEqual(result.status,"error",JSON.stringify(result));
  }
  const report=queryTransactions(db,{search:"BRD",direction:"debit"});
  assert.equal(report.totalMatches,1);
  assert.equal(report.outflowBase,16);
  assert.equal(queryTransactions(db,{direction:"credit",search:"ING"}).totalMatches,1);
  assert.equal(queryTransactions(db,{}).totalMatches,2);
  assert.ok(!JSON.stringify(db.all("SELECT * FROM transfer_parties")).includes(iban));
  db.close();
});

it("cannot carry a remembered account across entities or override a manual decision",()=>{
  const {db,tx,internal}=setup();
  tx("x"); saveParty(db,"x",brd);
  manageDestinations(db,"personal",remember);
  db.run("UPDATE accounts SET entity_id='biz' WHERE id='a'");
  detectInternalTransfers(db);
  assert.equal(internal("x"),0);
  assert.equal(queryTransactions(db,{entity:"biz",search:"My BRD"}).totalMatches,0);
  db.run("UPDATE transactions SET user_locked=1,category='Rent',categorized_by='manual'");
  db.run("UPDATE accounts SET entity_id='personal' WHERE id='a'");
  detectInternalTransfers(db);
  assert.equal(internal("x"),0);
  db.close();
});

it("supports a one-off confirmation when neither BIC nor IBAN is available",()=>{
  const {db,tx,internal}=setup();
  tx("x"); tx("y");
  assert.throws(()=>manageDestinations(db,"personal",remember));
  manageDestinations(db,"personal",{...remember,action:"confirm_once"});
  assert.equal(queryTransactions(db,{search:"BRD"}).totalMatches,1);
  assert.equal(internal("x"),1);
  assert.equal(internal("y"),0);
  db.close();
});

it("pairs a single-sided IBAN only with the right connected account, not the closest amount",()=>{
  const {db,tx,internal}=setup();
  db.run("UPDATE accounts SET entity_id='personal' WHERE id='b'");
  db.run("INSERT INTO connected_iban VALUES('d',?)",[brd.fingerprint]);
  tx("x"); saveParty(db,"x",brd);
  tx("unrelated","b",16);
  detectInternalTransfers(db);
  assert.equal(internal("unrelated"),0);
  assert.equal(internal("x"),1);
  tx("right","d",16);
  assert.equal(detectInternalTransfers(db).pairsMatched,1);
  assert.equal(internal("right"),1);
  assert.equal(internal("unrelated"),0);
  assert.equal(queryTransactions(db,{entity:"personal"}).inflowBase,16);
  assert.equal(detectInternalTransfers(db).pairsMatched,0);
  db.close();
});

// Regression cases for corrections and ambiguous ownership, all synthetic.
function pairFixture() {
  const f = setup();
  f.tx("x");
  f.tx("y", "d", 16);
  f.db.run("INSERT INTO connected_iban VALUES('d', ?)", [brd.fingerprint]);
  saveParty(f.db, "x", brd);
  assert.equal(detectInternalTransfers(f.db).pairsMatched, 1);
  return f;
}

it("revokes both automatic legs when a later import contradicts a confirmed IBAN", () => {
  const { db, internal } = pairFixture();
  saveParty(db, "x", partyFromBank(fake("INGB")));
  detectInternalTransfers(db);
  detectInternalTransfers(db);
  assert.equal(internal("x"), 0);
  assert.equal(internal("y"), 0);
  assert.equal(db.all("SELECT id FROM transactions WHERE transfer_pair_id IS NOT NULL").length, 0);
  const report = queryTransactions(db, { entity: "personal" });
  assert.equal(report.outflowBase, 16);
  assert.equal(report.inflowBase, 16);
  assert.equal(report.transactions.find(t => t.id === "x")?.counterparty?.conflict, true);
  db.close();
});

it("releases a false credit when the bank corrects the amount but retains independent ownership", () => {
  const { db, internal } = pairFixture();
  db.run("UPDATE transactions SET amount=68, amount_base=68 WHERE id='y'");
  detectInternalTransfers(db);
  assert.equal(internal("x"), 1);
  assert.equal(internal("y"), 0);
  assert.equal(queryTransactions(db, {}).inflowBase, 68);
  db.close();
});

it("does not consume either of two indistinguishable credits; a reciprocal ID breaks the tie", () => {
  const { db, tx, internal } = setup();
  tx("x"); tx("y", "d", 16); tx("z", "d", 16);
  db.run("INSERT INTO connected_iban VALUES('d', ?)", [brd.fingerprint]);
  db.run("INSERT INTO connected_iban VALUES('a', ?)", [partyFromBank(fake("INGB"))!.fingerprint]);
  saveParty(db, "x", brd);
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  assert.deepEqual(["x","y","z"].map(internal), [1,0,0]);
  saveParty(db, "z", partyFromBank(fake("INGB")));
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.deepEqual(["x","y","z"].map(internal), [1,0,1]);
  db.close();
});

it("does not guess between two competing debits for the same credit", () => {
  const { db, tx, internal } = setup();
  tx("x"); tx("second"); tx("y", "d", 16);
  db.run("INSERT INTO connected_iban VALUES('d', ?)", [brd.fingerprint]);
  saveParty(db, "x", brd); saveParty(db, "second", brd);
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  assert.equal(internal("y"), 0);
  db.close();
});

it("does not treat a matching name, amount and date alone as proof of ownership", () => {
  const { db, tx } = setup();
  tx("x"); tx("y", "d", 16);
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.close();
});

it("does not keep a personal shortcut when the destination becomes a company account", () => {
  const { db, tx, internal } = setup();
  tx("x"); saveParty(db, "x", brd);
  manageDestinations(db, "personal", remember);
  assert.equal(internal("x"), 1);
  db.run("INSERT INTO connected_iban VALUES('b', ?)", [brd.fingerprint]);
  detectInternalTransfers(db);
  assert.equal(internal("x"), 0);
  assert.equal(queryTransactions(db, {entity:"personal", search:"My BRD"}).totalMatches, 0);
  assert.throws(() => manageDestinations(db, "personal", remember));
  assert.throws(() => manageDestinations(db, "personal", {...remember, action:"confirm_once"}));
  db.close();
});

it("keeps a locked manual category intact when its auto-paired partner changes", () => {
  const { db, internal } = pairFixture();
  db.run("UPDATE transactions SET user_locked=1, category='Manual', categorized_by='manual' WHERE id='y'");
  saveParty(db, "x", partyFromBank(fake("INGB")));
  detectInternalTransfers(db);
  assert.equal(internal("x"), 0);
  assert.equal(internal("y"), 1);
  const manual = db.get<{category:string; transfer_pair_id:string|null}>("SELECT * FROM transactions WHERE id='y'")!;
  assert.equal(manual.category, "Manual");
  assert.equal(manual.transfer_pair_id, null);
  db.close();
});

it("rejects a stale confirmation of a transaction that was manually reclassified", () => {
  const { db, tx } = setup();
  tx("x"); saveParty(db, "x", brd);
  db.run("UPDATE transactions SET user_locked=1, category='Rent', categorized_by='manual' WHERE id='x'");
  assert.throws(() => manageDestinations(db, "personal", remember));
  assert.equal(db.all("SELECT * FROM own_destinations").length, 0);
  db.close();
});

it("keeps the original account proof when authorization returns an IBAN only once", async () => {
  const db = new BankDatabase(":memory:");
  const eb = new EnableBankingProvider({ appId:"test", privateKeyPath:"/nonexistent",
    redirectUri:"http://localhost", apiBaseUrl:"https://example.invalid" });
  Object.assign(eb, { request: async (method:string, path:string) => {
    if (method === "POST") return { session_id:"one", aspsp:{ name:"Bank", country:"RO" },
      accounts:[{uid:"a",account_id:{iban},currency:"RON"}] };
    if (path.includes("/balances")) return {balances:[]};
    return { accounts:["a"] };
  } });
  const session = await eb.exchangeCode("fixture");
  const sync = new SyncService(db, new FxRateService(db,false), loadConfig({dbPath:":memory:"}), [eb]);
  const conn = sync.saveEnableBankingConnection({...session,rawAccounts:session.accounts});
  assert.ok(!conn.metadata_json!.includes(iban));
  const result = await eb.fetchAccounts(conn);
  assert.equal(result[0].ibanFingerprint, brd.fingerprint);
  db.close();
});

it("never merges independent accounts on bank, currency and last four, even on reconnect", async () => {
  const db = new BankDatabase(":memory:");
  const config = loadConfig({dbPath:":memory:",baseCurrency:"RON",minSyncIntervalMinutes:0});
  let id = "first";
  const provider = {
    name:"enable_banking",
    async fetchAccounts() {
      return [{externalId:id, ibanLast4:"1234", bankName:"Bank", defaultAlias:id, currency:"RON",
        ibanFingerprint: id === "second" ? partyFromBank(fake("INGB"))!.fingerprint : brd.fingerprint,
        accountType:"checking" as const, balance:0, availableBalance:0}];
    },
    async fetchTransactions() { return []; }
  };
  const sync = new SyncService(db, new FxRateService(db,false), config, [provider]);
  for (const uid of ["first","second","first-reconnected"]) {
    id = uid;
    const c = sync.saveEnableBankingConnection({sessionId:id, bankName:"Bank", country:"RO",
      validUntil:new Date(Date.now()+86400000).toISOString(),rawAccounts:[]});
    const result = await sync.syncConnection(c.id,{force:true,daysBack:30});
    assert.notEqual(result.status,"error", JSON.stringify(result));
  }
  assert.equal(db.all("SELECT id FROM accounts").length,2);
  assert.equal(db.get<{external_id:string}>("SELECT external_id FROM accounts WHERE id='enable_banking:first'")?.external_id,"first-reconnected");
  db.close();
});

it("withdraws a one-sided inference when the connected destination disappears", () => {
  const { db, tx, internal } = setup();
  db.run("INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at) VALUES('gone','enable_banking','Test','RO','','')");
  db.run("UPDATE accounts SET connection_id='gone' WHERE id='d'");
  db.run("INSERT INTO connected_iban VALUES('d', ?)", [brd.fingerprint]);
  tx("x"); saveParty(db, "x", brd);
  detectInternalTransfers(db);
  assert.equal(internal("x"), 1);
  const sync = new SyncService(db, new FxRateService(db,false), loadConfig({dbPath:":memory:"}), []);
  sync.deleteConnection("gone");
  assert.equal(internal("x"), 0);
  assert.equal(queryTransactions(db, {search:"BRD"}).outflowBase, 16);
  db.close();
});

it("re-evaluates an existing pair after hiding and restoring its destination", () => {
  const { db, internal } = pairFixture();
  db.run("UPDATE accounts SET hidden=1 WHERE id='d'");
  detectInternalTransfers(db);
  assert.equal(internal("x"), 0);
  assert.equal(queryTransactions(db, {}).outflowBase, 16);
  db.run("UPDATE accounts SET hidden=0 WHERE id='d'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.equal(queryTransactions(db, {}).outflowBase, 0);
  db.close();
});

it("reconsiders a previous match when a second equally plausible credit arrives later", () => {
  const { db, tx, internal } = pairFixture();
  tx("z", "d", 16);
  detectInternalTransfers(db);
  assert.deepEqual(["x","y","z"].map(internal), [1,0,0]);
  assert.equal(queryTransactions(db, {}).inflowBase, 32);
  db.close();
});

it("keeps locked data and upgrades the previous identity view without losing registrations", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const name = join(mkdtempSync(join(tmpdir(),"bilan-test-legacy-")), "test.db");
  let db = new BankDatabase(name);
  db.db.exec(`
    INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at)
      VALUES('legacy','enable_banking','Legacy','RO','','');
    INSERT INTO accounts(id,connection_id,entity_id,external_id,bank_name,alias,currency,created_at,updated_at)
      VALUES('bank','legacy','personal','a','Bank','A','RON','','');
    INSERT INTO transactions(id,account_id,booking_date,amount,currency,amount_base,category,notes,user_locked,categorized_by,created_at,updated_at)
      VALUES('kept','bank','2026-11-12',-12,'RON',-12,'Rent','keep',1,'manual','',''),
            ('x','bank','2026-11-12',-16,'RON',-16,NULL,NULL,0,NULL,'','');
    DROP VIEW transfer_identity;
    DROP TABLE transfer_parties;
    DROP TABLE single_destinations;
    DROP TABLE own_destinations;
    DROP TABLE connected_iban;
    PRAGMA user_version=4;
  `);
  assert.equal(queryTransactions(db, {search:"keep"}).totalMatches, 1);
  db.close();
  db = new BankDatabase(name);
  saveParty(db,"x",brd);
  manageDestinations(db,"personal",remember);
  db.db.exec("DROP VIEW transfer_identity; CREATE VIEW transfer_identity AS SELECT tx FROM transfer_parties; PRAGMA user_version=5;");
  db.close();
  db = new BankDatabase(name);
  detectInternalTransfers(db);
  const rows = queryTransactions(db, {});
  assert.equal(rows.totalMatches, 2);
  assert.equal(rows.outflowBase, 12);
  const kept = rows.transactions.find(t => t.id==="kept")!;
  assert.equal(kept.notes, "keep");
  assert.equal(kept.category, "Rent");
  assert.equal(kept.userLocked, true);
  assert.equal(rows.transactions.find(t=>t.id==="x")?.counterparty?.ownAccount,"My BRD");
  assert.equal(db.db.prepare("PRAGMA integrity_check").get()?.integrity_check,"ok");
  assert.equal(db.all("PRAGMA foreign_key_check").length, 0);
  db.close();
});
