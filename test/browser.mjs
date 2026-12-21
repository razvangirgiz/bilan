// npm run test:ui uses the installed Chrome, or a Chromium binary from BILAN_CHROME.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";
import { SetupWizardServer } from "../dist/src/wizard/server.js";

let browser;
before(async () => {
  browser = process.env.BILAN_TEST_WEBKIT === "1" ? await webkit.launch() :
    await chromium.launch(process.env.BILAN_CHROME ?
      { executablePath: process.env.BILAN_CHROME } : { channel: "chrome" });
  // This child process only opens throwaway ledgers. No user keys or installed clients.
  process.env.ENABLE_BANKING_APP_ID = "";
  process.env.BASE_CURRENCY = "RON";
});
after(async () => { await browser?.close(); });

async function workspace(t, { empty = false, width = 1280 } = {}) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-browser-"));
  process.env.HOME = process.env.BILAN_HOME = homeDir;
  const server = new SetupWizardServer({
    homeDir, dbPath: "./data/bilan.db", port: 0, skipLaunchctl: true,
    enableGateway: false, allowNetworkFx: false, enableHttpsCallback: false,
  });
  const errors = [];
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
  t.after(async () => {
    await page.close();
    await server.stop();
    fs.rmSync(homeDir, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  if (!empty) {
    await server.ctx.syncService.seedDemoData();
    // The sample ledger contains foreign accounts. Give the forecast offline test rates.
    const now = new Date().toISOString();
    for (const [currency, rate] of [["EUR", 5.1], ["USD", 4.5], ["GBP", 5.8]]) {
      server.db.run(
        "INSERT OR REPLACE INTO fx_rates (rate_date,from_currency,to_currency,rate,source,fetched_at) VALUES (?,?,?,?,?,?)",
        [now.slice(0, 10), currency, "RON", rate, "bnr", now]
      );
    }
  }
  const { url } = await server.start();
  page.setDefaultTimeout(5000);
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const target = new URL(route.request().url());
    if (target.origin !== url || target.pathname === "/api/bank-logo") return route.abort();
    return route.continue();
  });
  await page.goto(url);
  await page.waitForSelector(empty ? "#onbImport" : "#homeActivity button");
  return { page, server };
}

const add = async (page, label) => {
  await page.click("#addBtn");
  await page.locator("#commandList").getByRole("button", { name: label }).click();
};
const jump = async (page, text) => {
  await page.keyboard.press("Control+k");
  await page.fill("#commandInput", text);
  await page.keyboard.press("Enter");
};
const fitsScreen = async page => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
};

it("imports only after confirmation, invalidates a changed preview and handles duplicate files", async t => {
  const { page, server } = await workspace(t, { empty: true, width: 390 });
  const file = {
    name: "test.csv", mimeType: "text/csv",
    buffer: Buffer.from("Date,Name,Amount,Currency\n2026-03-01,Cafe,-12.50,RON\n"),
  };
  await page.click("#onbImport");
  await page.waitForURL("**/#statements");
  assert.equal(await page.inputValue("#plStmtAccountSelect"), "new");
  await page.fill("#csvCurrency", "GBP");
  await page.click("#statementReset");
  assert.equal(await page.inputValue("#plStmtAccountSelect"), "new");
  assert.equal(await page.inputValue("#csvCurrency"), "RON");
  await page.fill("#csvBankName", "Example");
  await page.fill("#csvAccountAlias", "Current");
  await page.setInputFiles("#plStmtFileInput", file);
  await page.click("#plStmtUploadBtn");
  await page.getByText("Confirm import").waitFor();
  assert.equal(server.describeLedger().accounts, 0);
  await page.fill("#csvBalance", "200");
  assert.equal(await page.innerText("#plStmtUploadBtn"), "Preview statement");
  await page.click("#plStmtUploadBtn");
  await page.getByText("Confirm import").waitFor();
  assert.equal(server.describeLedger().transactions, 0);
  await page.click("#plStmtUploadBtn");
  await page.waitForSelector("#statementDone");
  assert.equal(server.describeLedger().transactions, 1);
  await fitsScreen(page);
  await page.click("#statementReset");
  await page.selectOption("#plStmtAccountSelect", { index: 1 });
  const account = await page.inputValue("#plStmtAccountSelect");
  assert.ok(account && account !== "new");
  await page.setInputFiles("#plStmtFileInput", file);
  await page.click("#plStmtUploadBtn");
  await page.getByText(/Already imported/).waitFor();
  await page.click("#statementDone");
  await page.waitForSelector("#txTbody [data-tx-row]");
  assert.equal(await page.inputValue("#txAccountFilter"), account);
  assert.equal(server.describeLedger().transactions, 1);
});

it("uses the keyboard to jump to pages and look up transactions without leaking the search to the URL", async t => {
  const { page } = await workspace(t);
  await jump(page, "ING");
  assert.equal(new URL(page.url()).hash, "#transactions");
  assert.equal(await page.inputValue("#txSearchInput"), "ING");
  await jump(page, "Budgets");
  await page.waitForURL("**/#reports/budgets");
  await page.goBack();
  await page.waitForSelector("#panel-transactions.active");
  assert.equal(await page.inputValue("#txSearchInput"), "ING");
  await page.click("#txResetFiltersBtn");
  await page.waitForSelector("tr[data-tx-row]");
  assert.equal(await page.inputValue("#txSearchInput"), "");
  await page.goBack();
  await page.waitForSelector("#homeGrid");
  await page.click("#concealBalance");
  await page.waitForSelector("#homeGrid.concealed");
  await page.click("#concealBalance");
  await page.locator("#homeActivity button").first().click();
  await page.waitForSelector("#txDrawer.open");
  assert.ok(await page.locator(".shell").evaluate(el => el.inert));
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("tr[data-tx-row]:focus").count());
  await page.keyboard.press("Enter");
  await page.fill("#txDrawerNotesInput", "Review note");
  await page.click("#txDrawerSaveNextBtn");
  await page.waitForFunction(() => document.querySelector("#txDrawerPos").textContent.startsWith("2 "));
  await page.click("#txDrawerPrevBtn");
  assert.equal(await page.inputValue("#txDrawerNotesInput"), "Review note");
  await page.keyboard.press("Escape");
  await page.click("#brandHomeLink");
  await page.locator("#homeAccounts button").first().click();
  assert.ok(await page.inputValue("#txAccountFilter"));
});

it("creates business workspaces and scopes new budgets to the selected workspace", async t => {
  const { page } = await workspace(t);
  await add(page, "New workspace");
  await page.fill("#newEntityName", "New studio");
  await page.click("#createEntitySubmitBtn");
  await page.waitForFunction(() => document.querySelector("#workspaceSelect").selectedOptions[0]?.text === "New studio");
  const studio = await page.inputValue("#workspaceSelect");
  await page.click("#brandHomeLink");
  await page.waitForSelector("#homeEmpty");
  await add(page, "Create a budget");
  await page.waitForSelector("#newBudgetName");
  assert.equal(await page.inputValue("#newBudgetEntity"), studio);
  assert.ok(await page.locator("#newBudgetName:focus").count());
  await page.selectOption("#workspaceSelect", "all");
  await page.waitForSelector("#budgetComposerForm", { state: "hidden" });
  await add(page, "Create a budget");
  assert.equal(await page.inputValue("#newBudgetEntity"), "");
  await page.fill("#newBudgetName", "New monthly budget");
  await page.selectOption("#newBudgetTargetType", "total");
  await page.fill("#newBudgetLimit", "800");
  await page.click("#saveBudgetBtn");
  await page.locator("#repBudgetsList").getByText("New monthly budget").waitFor();
});

it("leaves an in-flight save without reopening a transaction on another page", async t => {
  const { page } = await workspace(t);
  await page.locator("#homeActivity button").first().click();
  await page.waitForSelector("#txDrawer.open");
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  await page.route("**/api/transactions/update", async route => {
    await paused;
    await route.continue();
  });
  const pending = page.waitForRequest("**/api/transactions/update");
  await page.fill("#txDrawerNotesInput", "Late response");
  await page.click("#txDrawerSaveNextBtn");
  await pending;
  await page.keyboard.press("Escape");
  await page.click("#brandHomeLink");
  const refreshed = page.waitForResponse("**/api/status");
  resume();
  await refreshed;
  await page.waitForSelector("#txDrawerSaveBtn:enabled", { state: "attached" });
  assert.equal(await page.locator("#txDrawer.open").count(), 0);
  assert.ok(await page.isVisible("#homeGrid"));
  assert.equal(await page.locator(".shell").evaluate(el => el.inert), false);
});

it("navigates the phone layout, checks a purchase, explores the forecast and drills into spending", async t => {
  const { page } = await workspace(t, { width: 390 });
  await page.click('[data-goto="planner/purchase"]');
  await page.waitForSelector("#plBuyer");
  if (!await page.inputValue("#plBuyer")) await page.selectOption("#plBuyer", { index: 1 });
  await page.fill("#plPrice", "100");
  const purchase = page.waitForResponse("**/api/can-afford?*");
  await page.click("#plCheck");
  const { reason } = await (await purchase).json();
  await page.waitForSelector("#plCheck:enabled");
  assert.ok(reason && (await page.innerText("#plVerdict")).includes(reason));
  await page.fill("#plPrice", "101");
  assert.equal(await page.innerText("#plVerdict"), "");
  await page.selectOption("#panel-planner .subnav select", "forecast");
  await page.waitForSelector("#fcDay");
  await page.selectOption("#fcDay", "0");
  const today = await page.inputValue("#fcDay");
  await page.click("#fcNext");
  assert.notEqual(await page.inputValue("#fcDay"), today);
  await page.click("#fcPrev");
  assert.equal(await page.inputValue("#fcDay"), today);
  await fitsScreen(page);
  await page.click("#moreBtn");
  await page.locator("#commandList").getByText("Reports").click();
  await page.selectOption("#panel-reports .subnav select", "transfers");
  await page.waitForSelector("#repDedupBadge");
  await page.setViewportSize({ width: 320, height: 720 });
  await fitsScreen(page);
  await page.selectOption("#panel-reports .subnav select", "spending");
  const category = page.locator("[data-drill-cat]").first();
  const selected = await category.getAttribute("data-drill-cat");
  await category.press("Enter");
  await page.waitForSelector("#panel-transactions.active");
  assert.equal(await page.inputValue("#txCategoryFilter"), selected === "Uncategorized" ? "__uncat__" : selected);
  await page.click("#txFilterBtn");
  await fitsScreen(page);
  await page.click(".mobile-nav [data-step=home]");
  await page.click("#moreBtn");
  await page.locator("#commandList").getByText("Settings").click();
  await fitsScreen(page);
  await page.waitForSelector("#baseCurrency");
  await page.click("[data-view=access]");
  await page.click("#ebGuide summary");
  await fitsScreen(page);
  await page.click("#skipToCsvBtn");
  await page.reload();
  await page.waitForSelector("#statementForm");
  assert.equal(await page.getAttribute("#moreBtn", "aria-current"), "page");
});

it("keeps all four public demos local and consistent in both languages and links back to the top", async t => {
  const page = await browser.newPage({
    locale: "ro-RO", viewport: { width: 390, height: 844 }, reducedMotion: "reduce",
  });
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  const external = [], errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // Mirror the /bilan/ project subdirectory and keep the system clipboard untouched.
  const site = "https://example.test/bilan/";
  const root = fileURLToPath(new URL("../docs/", import.meta.url));
  await page.route("**/*", route => {
    const url = route.request().url();
    const file = path.resolve(root, url.slice(site.length) || "index.html");
    if (url.startsWith(site) && file.startsWith(root) && fs.existsSync(file)) return route.fulfill({ path: file });
    external.push(url);
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copiedText = text; } } });
  });
  await page.goto(site);
  assert.equal(await page.getAttribute("html", "lang"), "ro");
  await page.click("#menu");
  await page.click('#links [href="#demo"]');
  assert.equal(await page.getAttribute("#menu", "aria-expanded"), "false");
  await page.press("#price", "End");
  assert.match(await page.innerText("#result"), /lipsesc 2\.500 RON/);
  await page.click("[data-demo=assistant]");
  await page.selectOption("#question", "buy");
  assert.match(await page.innerText("#answer"), /10\.000 RON.*lipsesc 2\.500 RON/);
  await page.click("[data-demo=activity]");
  await page.fill("#find", "carti");
  assert.equal(await page.locator("#rows li").count(), 1);
  await page.fill("#find", "missing");
  assert.equal(await page.locator("#rows li").count(), 0);
  await page.click("[data-demo=forecast]");
  await page.press("#day", "Home");
  assert.match(await page.innerText("#close"), /12\.640,50/);
  await page.click("[data-lang=en]");
  assert.match(await page.innerText("#close"), /12,640\.50/);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  assert.equal(await page.getAttribute("html", "lang"), "en");
  await page.click(".hero a");
  await page.click("#copy");
  assert.equal(await page.evaluate(() => window.copiedText), await page.textContent("#command"));
  assert.match(await page.textContent("#command"), /github\.com\/.*releases\/download\/.*\.tgz\nbilan setup$/);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await fitsScreen(page);
  }
  await page.locator("#faq summary").first().click();
  await page.click("footer .brand");
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
});

it("keeps the default Personal workspace distinct from a second personal profile everywhere", async t => {
  const { page } = await workspace(t);
  await add(page, "New workspace");
  await page.fill("#newEntityName", "Second profile");
  await page.selectOption("#newEntityKind", "personal");
  const account = page.locator("#entityAccountsPicker input").first();
  const moved = await account.inputValue();
  await account.check();
  await page.click("#createEntitySubmitBtn");
  await page.waitForFunction(() => document.querySelector("#workspaceSelect").selectedOptions[0]?.text === "Second profile");
  assert.equal(await page.locator("#txAccountFilter option").count(), 2);
  const loaded = page.waitForResponse("**/api/status?*");
  await page.selectOption("#workspaceSelect", "personal");
  const { overview } = await (await loaded).json();
  assert.ok(overview.accounts.length > 0 && overview.accounts.every(a => a.id !== moved));
  await page.waitForSelector("#workspaceSelect:enabled");
  await page.click("#brandHomeLink");
  await page.waitForSelector("#homeActivity .overview-row");
  assert.equal(await page.locator("#plStmtAccountSelect option").evaluateAll((opts,id) => opts.some(o => o.value === id),moved), false);
  const list = page.waitForResponse("**/api/transactions?*");
  await page.click("[data-action=allTx]");
  assert.ok((await (await list).json()).transactions.every(tx => tx.accountId !== moved));
  const report = page.waitForRequest("**/api/reports?*");
  await page.click(".nav-btn[data-step=reports]");
  assert.equal(new URL((await report).url()).searchParams.get("entity"), "id:personal");
});

it("recovers the account link if status temporarily fails after a successful import", async t => {
  const { page, server } = await workspace(t);
  await add(page, "Import a statement");
  await page.selectOption("#plStmtAccountSelect", "new");
  await page.fill("#csvBankName", "Example");
  await page.fill("#csvAccountAlias", "Second");
  await page.setInputFiles("#plStmtFileInput", {
    name: "test.csv", mimeType: "text/csv",
    buffer: Buffer.from("Date,Name,Amount,Currency\n2026-03-01,Single,-12.50,RON\n"),
  });
  const count = server.describeLedger().transactions;
  await page.click("#plStmtUploadBtn");
  await page.getByText("Confirm import").waitFor();
  await page.route("**/api/status", r => r.fulfill({ status: 503, json: { error: "Try again" } }), { times: 1 });
  await page.click("#plStmtUploadBtn");
  await page.click("#statementDone");
  await page.waitForSelector("#txTbody [data-tx-row]");
  assert.ok(await page.inputValue("#txAccountFilter"));
  assert.equal(await page.locator("#txTbody [data-tx-row]").count(), 1);
  assert.equal(server.describeLedger().transactions, count + 1);
});

it("walks the bank guide in both directions, restores the key picker and allows skipping", async t => {
  const { page } = await workspace(t, { empty: true, width: 390 });
  // Exercise the transition to the provider without starting a bank session.
  await page.evaluate(() => { window.open = url => { window.openedUrl = url; return null; }; });
  for (const screen of ["signin", "app", "details", "activate", "drop"]) {
    await page.click("#onbNext");
    const step = page.locator('.onb-s.on[data-s="' + screen + '"]');
    assert.ok(await step.isVisible(), screen + " should be visible");
    await fitsScreen(page);
  }
  assert.equal(await page.evaluate(() => window.openedUrl), "https://enablebanking.com/sign-in/");
  assert.ok(await page.isVisible("#onbDropSlot #pemDropzone"));
  for (const screen of ["activate", "details", "app", "signin", "welcome"]) {
    await page.click("#onbBack");
    assert.ok(await page.isVisible('.onb-s.on[data-s="' + screen + '"]'));
  }
  await page.click("#onbHaveKey");
  await page.keyboard.press("Escape");
  await page.waitForSelector("#homeEmpty");
  await jump(page, "Bank access");
  await page.waitForSelector("#panel-key #pemDropzone");
  assert.equal(await page.locator("#pemDropzone").count(), 1);
  assert.equal(await page.locator(".shell").evaluate(el => el.inert), false);
});

it("offers setup before bank search, then filters an offline provider list inside the right workspace", async t => {
  const { page } = await workspace(t);
  await page.click(".nav-btn[data-step=banks]");
  await page.click("[data-view=connect]");
  assert.ok(await page.isVisible('[data-goto="key/access"]'));
  assert.ok(!await page.isVisible("#bankSearchInput"));
  await page.click('[data-goto="key/access"]');
  await page.waitForSelector("#pemDropzone");
  await page.route("**/api/status*", async route => {
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ json: { ...status, enableBankingApp: {
      active: true, countries: ["RO", "DE"], name: "Test", services: ["AIS"],
    } } });
  });
  await page.route("**/api/banks?*", route => {
    const country = new URL(route.request().url()).searchParams.get("country");
    return route.fulfill({ json: { banks: (country === "RO" ? ["Example", "Another"] : ["Test bank"])
      .map(name => ({ name, country })) } });
  });
  await page.reload();
  await page.waitForSelector("#connectWithKey");
  await add(page, "New workspace");
  await page.fill("#newEntityName", "Third workspace");
  await page.click("#createEntitySubmitBtn");
  await page.waitForFunction(() => document.querySelector("#workspaceSelect").selectedOptions[0]?.text === "Third workspace");
  const owner = await page.inputValue("#workspaceSelect");
  await add(page, "Connect a bank");
  await page.waitForSelector("[data-connect-bank]");
  assert.equal(await page.inputValue("#bankEntitySelect"), owner);
  await page.fill("#bankSearchInput", "exam");
  assert.equal(await page.locator("[data-connect-bank]").count(), 1);
  await page.selectOption("#countrySelect", "DE");
  await page.waitForSelector("[data-connect-country=DE]");
  assert.equal(await page.locator("[data-connect-country=RO]").count(), 0);
});

it("reviews ambiguous statement rows one at a time and exports only the selected account", async t => {
  const { page, server } = await workspace(t, { empty: true, width: 390 });
  const csv = date => "Date,Name,Amount,Currency\n" +
    date + ",Cafe,-9.50,RON\n" + date + ",Market,-27.00,RON\n";
  const { accountId } = await server.ctx.syncService.importStatement({
    bankName: "Example", accountAlias: "One", entityId: "personal", currency: "RON",
    fileName: "one.csv", csvContent: csv("2026-03-01"),
  });
  await server.ctx.syncService.importStatement({
    bankName: "Example", accountAlias: "Two", entityId: "personal", currency: "RON",
    fileName: "two.csv", csvContent: csv("2026-03-01").replace("Cafe", "Exclude me"),
  });
  await page.reload();
  await page.waitForSelector("#homeGrid");
  await add(page, "Import a statement");
  await page.selectOption("#plStmtAccountSelect", accountId);
  await page.setInputFiles("#plStmtFileInput", {
    name: "later.csv", mimeType: "text/csv", buffer: Buffer.from(csv("2026-03-03")),
  });
  await page.click("#plStmtUploadBtn");
  await page.getByText("Confirm import").waitFor();
  assert.match(await page.innerText("#plStmtResult"), /2 to review/);
  await page.click("#plStmtUploadBtn");
  await page.getByText("Review possible matches").click();
  const review = page.locator("#plReviewTbody");
  await review.getByRole("button", { name: "Skip" }).first().waitFor();
  assert.match(await review.innerText(), /Stored · 2026-03-01/);
  assert.equal(server.describeLedger().transactions, 4);
  await review.getByRole("button", { name: "Skip" }).first().click();
  await page.getByText("1 waiting").waitFor();
  assert.equal(server.describeLedger().transactions, 4);
  await review.getByRole("button", { name: "Import" }).click();
  await page.getByText("Nothing waiting for review.").waitFor();
  assert.equal(server.describeLedger().transactions, 5);
  await page.click("[data-view=import]");
  await page.click("#statementDone");
  await page.waitForFunction(() => document.querySelectorAll("tr[data-tx-row]").length === 3);
  const download = page.waitForEvent("download");
  await page.click("#txExportCsvBtn");
  const file = await download;
  const text = fs.readFileSync(await file.path(), "utf8");
  assert.match(text, /Cafe/);
  assert.doesNotMatch(text, /Exclude me/);
});

it("clears stale results on errors and retries without losing the selection", async t => {
  const { page } = await workspace(t);
  const once = pattern => page.route(pattern, route => route.fulfill({
    status: 503, json: { error: "Temporary failure" },
  }), { times: 1 });
  await page.click("[data-step=reports]:visible");
  await page.waitForSelector("#repKpiNet");
  await once("**/api/reports?*");
  await page.click("[data-rep-period='6m']");
  await page.getByText(/Report unavailable/).waitFor();
  assert.ok(!await page.isVisible("#repKpiNet"));
  await page.locator("#reportNotice").getByRole("button", { name: "Try again" }).click();
  await page.waitForSelector("#repKpiNet");
  assert.equal(await page.getAttribute("[data-rep-period='6m']", "aria-selected"), "true");
  await page.click("[data-step=transactions]:visible");
  await page.waitForSelector("tr[data-tx-row]");
  await once("**/api/transactions?*");
  await page.fill("#txSearchInput", "Coffee");
  await page.waitForSelector("#txTbody button");
  assert.equal(await page.locator("tr[data-tx-row]").count(), 0);
  await page.click("#txTbody button");
  await page.waitForSelector("tr[data-tx-row]");
  assert.equal(await page.inputValue("#txSearchInput"), "Coffee");
  await once("**/api/subscriptions*");
  await page.click("[data-step=planner]:visible");
  await page.getByText(/Planner unavailable/).waitFor();
  await page.locator("#plannerNotice").getByRole("button", { name: "Try again" }).click();
  await page.waitForSelector("#fcDay");
});
