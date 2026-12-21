import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import { Script } from "node:vm";
import { SetupWizardServer } from "../src/wizard/server.js";

async function withWizard(run: (server: SetupWizardServer, home: string) => Promise<void>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-ui-"));
  const server = new SetupWizardServer({
    port: 0, homeDir: home, dbPath: "./data/bilan.db", allowNetworkFx: false,
    enableGateway: false, enableHttpsCallback: false, skipLaunchctl: true,
  });
  try {
    await server.start();
    await run(server, home);
  } finally {
    await server.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

it("serves the workspace scripts with the page nonce and its assets offline", () =>
  withWizard(async server => {
    const page = await fetch(server.baseUrl);
    const html = await page.text();
    const policy = page.headers.get("content-security-policy") ?? "";
    const nonce = policy.match(/script-src 'nonce-([^']+)'/)?.[1];
    assert.ok(nonce);
    assert.ok(!policy.includes("https://"));
    const scripts = [...html.matchAll(/<script nonce="([^"]+)" src="([^"]+)"><\/script>/g)];
    assert.equal(scripts.length, 2);
    for (const [, token, url] of scripts) {
      assert.equal(token, nonce);
      const res = await fetch(server.baseUrl + url);
      assert.equal(res.headers.get("content-type"), "text/javascript");
      new Script(await res.text());
    }
    const assets = ["/assets/guilloche.svg", "/assets/workspace.css", "/assets/fonts/type.css"];
    for (const path of assets) {
      const file = await fetch(server.baseUrl + path);
      assert.equal(file.status, 200);
      if (path.endsWith("type.css")) {
        const fonts = [...(await file.text()).matchAll(/url\(\.\/(.+?\.woff2)\)/g)];
        assert.equal(fonts.length, 4);
        for (const [, name] of fonts) {
          const font = await fetch(server.baseUrl + "/assets/fonts/" + name);
          assert.equal(font.headers.get("content-type"), "font/woff2");
          assert.ok((await font.arrayBuffer()).byteLength > 1000);
        }
      }
    }
    assert.equal((await fetch(server.baseUrl + "/assets/config.json")).status, 404);
    assert.equal((await fetch(server.baseUrl + "/api/status")).status, 403);
  }));

it("previews without ledger writes and never substitutes an existing account for a new one", () =>
  withWizard(async (server, home) => {
    const db = new DatabaseSync(path.join(home, "data/bilan.db"), { readOnly: true });
    const dataVersion = () => db.prepare("PRAGMA data_version").get()?.data_version;
    try {
      const info = {
        createOnly: true, bankName: "Example", accountAlias: "Daily", entityId: "personal",
        currency: "RON", currentBalance: 200, fileName: "monthly.csv",
        csvContent: "Date,Name,Amount,Currency\n2026-03-01,Cafe,-12.50,RON\n",
      };
      const send = (body: object) => fetch(server.baseUrl + "/api/import-statement", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bilan-Token": server.token },
        body: JSON.stringify(body),
      });
      const before = dataVersion();
      const dry = await send({ ...info, dryRun: true });
      assert.equal(dry.status, 200);
      assert.equal((await dry.json() as {newRows: number}).newRows, 1);
      assert.equal(dataVersion(), before);
      const saved = await send(info);
      assert.equal(saved.status, 200);
      const { accountId } = await saved.json() as {accountId: string};
      const collision = { ...info, currentBalance: 500, csvContent: info.csvContent.replace("Cafe","Shop") };
      for (const dryRun of [true,false]) {
        const rejected = await send({ ...collision, dryRun });
        assert.equal(rejected.status, 400);
        assert.match((await rejected.json() as {error: string}).error, /already exists/i);
      }
      const repeat = await send({ accountId, csvContent: info.csvContent, dryRun: true });
      assert.equal((await repeat.json() as {duplicateFile: boolean}).duplicateFile, true);
      assert.equal(db.prepare("SELECT balance FROM accounts WHERE id=?").get(accountId)?.balance, 200);
      assert.equal(server.describeLedger().transactions, 1);
    } finally { db.close(); }
  }));
