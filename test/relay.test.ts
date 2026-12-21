import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { openRelayPayload, relaySlotId, takeRelaySlot } from "../src/wizard/relay.js";
import { SetupWizardServer } from "../src/wizard/server.js";

/** Seals a code exactly the way docs/callback.html does in the browser (WebCrypto). */
async function sealLikeRedirectPage(state: string, sent: string | Record<string, string>): Promise<{ slot: string; iv: string; ct: string }> {
  const enc = new TextEncoder();
  const hex = (buf: ArrayBuffer) => Buffer.from(buf).toString("hex");
  const slot = hex(await crypto.subtle.digest("SHA-256", enc.encode("bilan-relay-id:" + state)));
  const rawKey = await crypto.subtle.digest("SHA-256", enc.encode("bilan-relay-key:" + state));
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(typeof sent === "string" ? { code: sent } : sent)));
  return { slot, iv: Buffer.from(iv).toString("base64"), ct: Buffer.from(ct).toString("base64") };
}

/** In-memory stand-in for relay/worker.js: write-once slots, emptied on read. */
function startFakeRelay(): Promise<{ url: string; slots: Map<string, string>; close: () => Promise<void> }> {
  const slots = new Map<string, string>();
  const server = http.createServer((req, res) => {
    const slot = /^\/v1\/([0-9a-f]{64})$/.exec(req.url ?? "")?.[1];
    if (!slot) { res.writeHead(404).end(); return; }
    if (req.method === "GET") {
      const value = slots.get(slot);
      if (!value) { res.writeHead(404).end("{}"); return; }
      slots.delete(slot);
      res.writeHead(200, { "Content-Type": "application/json" }).end(value);
      return;
    }
    res.writeHead(405).end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${port}`,
        slots,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

describe("bilan relay", () => {
  it("opens what the redirect page seals, and nothing else", async () => {
    const state = "a".repeat(36);
    const sealed = await sealLikeRedirectPage(state, "bank-code-123");

    assert.equal(sealed.slot, relaySlotId(state));
    assert.ok(!sealed.slot.includes(state));
    assert.deepEqual(openRelayPayload(state, sealed), { code: "bank-code-123" });
    const failed = await sealLikeRedirectPage(state, { error: "server_error", error_description: "" });
    assert.deepEqual(openRelayPayload(state, failed), { error: "server_error", detail: "" });

    // Another approval's state cannot open it, and a tampered blob is rejected, not misread.
    assert.equal(openRelayPayload("b".repeat(36), sealed), null);
    const tampered = Buffer.from(sealed.ct, "base64");
    tampered[0] ^= 1;
    assert.equal(openRelayPayload(state, { iv: sealed.iv, ct: tampered.toString("base64") }), null);
    assert.equal(openRelayPayload(state, { iv: "AAAA", ct: sealed.ct }), null);
  });

  it("reads a slot once", async () => {
    const relay = await startFakeRelay();
    try {
      const state = "c".repeat(36);
      assert.equal(await takeRelaySlot(relay.url, state), null);
      const sealed = await sealLikeRedirectPage(state, "code-once");
      relay.slots.set(sealed.slot, JSON.stringify({ iv: sealed.iv, ct: sealed.ct }));
      assert.deepEqual(await takeRelaySlot(relay.url + "/", state), { code: "code-once" });
      assert.equal(await takeRelaySlot(relay.url, state), null);
    } finally {
      await relay.close();
    }
  });

  it("completes a pending bank approval that arrives through the relay, exactly once", async () => {
    const relay = await startFakeRelay();
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-relay-"));
    const previous = process.env.BILAN_RELAY_URL;
    process.env.BILAN_RELAY_URL = relay.url;
    const wizard = new SetupWizardServer({
      dbPath: "./data/bilan.db",
      port: 0,
      homeDir: tmpHome,
      allowNetworkFx: false,
      enableHttpsCallback: false,
    });
    const { url } = await wizard.start();
    try {
      const internals = wizard as unknown as {
        pendingAuths: Map<string, unknown>;
        watchRelay(state: string): void;
        completeExchange(code: string, state: string | null): Promise<unknown>;
      };
      const state = "d".repeat(36);
      const seen: string[] = [];
      internals.completeExchange = async (code, st) => {
        seen.push(code);
        internals.pendingAuths.delete(st ?? "");
        await new Promise((r) => setTimeout(r, 150));
        return { connectionId: "c1", bankName: "Test Bank", accountsSynced: 2, transactionsAdded: 40 };
      };
      internals.pendingAuths.set(state, {
        state, bankName: "Test Bank", country: "RO", validUntil: "", createdAt: Date.now(),
      });
      internals.watchRelay(state);

      const status = async () =>
        (await (await fetch(`${url}/api/banks/connect-status?state=${state}`, {
          headers: { "X-Bilan-Token": wizard.token },
        })).json()) as { status: string; bankName?: string; accountsSynced?: number };
      assert.equal((await status()).status, "pending");

      // The phone finishes at the bank: its redirect page leaves the sealed code in the relay.
      const sealed = await sealLikeRedirectPage(state, "code-from-phone");
      relay.slots.set(sealed.slot, JSON.stringify({ iv: sealed.iv, ct: sealed.ct }));

      // The same code also arriving by direct redirect while the exchange runs must not be used twice.
      let direct: Response | undefined;
      for (let i = 0; i < 40 && seen.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
      direct = await fetch(`${url}/callback?code=code-from-phone&state=${state}`, { redirect: "manual" });
      assert.equal(direct.status, 302);
      assert.match(direct.headers.get("location") ?? "", /connected=Test\+Bank/);

      const done = await status();
      assert.equal(done.status, "success");
      assert.equal(done.accountsSynced, 2);
      assert.deepEqual(seen, ["code-from-phone"]);
      assert.equal(relay.slots.size, 0);
    } finally {
      if (previous === undefined) delete process.env.BILAN_RELAY_URL;
      else process.env.BILAN_RELAY_URL = previous;
      await wizard.stop();
      await relay.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});
