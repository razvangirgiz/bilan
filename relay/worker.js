// bilan relay: carries one bank-approval code from the device that finished the approval
// (often a phone) to bilan running on the user's computer.
//
// What it holds: for at most ten minutes, one small encrypted blob per approval.
// What it cannot do: read it. The blob is sealed in the browser with a key derived from the
// approval's random `state`, which only that browser tab and the user's bilan ever see. The
// slot name is a hash of the same value, so it cannot be turned back into the key.
// It never receives bank data, accounts, transactions or the user's Enable Banking key.
//
//   PUT /v1/<64 hex>   {"iv": "<base64>", "ct": "<base64>"}   -> 204, write-once
//   GET /v1/<64 hex>                                           -> 200 with the blob, then it is gone
import { DurableObject } from "cloudflare:workers";

const SLOT_PATH = /^\/v1\/([0-9a-f]{64})$/;
const MAX_BODY_BYTES = 4096;
const TTL_MS = 10 * 60 * 1000;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

function json(status, body, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/") {
      return new Response("bilan relay\n", { headers: { "Content-Type": "text/plain" } });
    }
    const match = SLOT_PATH.exec(url.pathname);
    if (!match) return json(404, { error: "not found" });

    // Only the bilan redirect page may write from a browser. bilan itself reads server-side.
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const cors = allowed.includes(origin)
      ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" }
      : {};

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "PUT",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    const slot = env.SLOT.get(env.SLOT.idFromName(match[1]));

    if (request.method === "PUT") {
      if (!allowed.includes(origin)) return json(403, { error: "origin not allowed" });
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) return json(413, { error: "too large" }, cors);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return json(400, { error: "invalid json" }, cors);
      }
      const ok =
        body && typeof body.iv === "string" && typeof body.ct === "string" &&
        body.iv.length === 16 && B64.test(body.iv) && B64.test(body.ct);
      if (!ok) return json(400, { error: "expected iv and ct" }, cors);
      const stored = await slot.put(JSON.stringify({ iv: body.iv, ct: body.ct }));
      return stored ? new Response(null, { status: 204, headers: cors }) : json(409, { error: "already set" }, cors);
    }

    if (request.method === "GET") {
      const value = await slot.take();
      return value ? new Response(value, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }) : json(404, { error: "empty" });
    }

    return json(405, { error: "method not allowed" });
  },
};

export class Slot extends DurableObject {
  async put(value) {
    if (await this.ctx.storage.get("v")) return false;
    await this.ctx.storage.put("v", value);
    await this.ctx.storage.setAlarm(Date.now() + TTL_MS);
    return true;
  }

  async take() {
    const value = await this.ctx.storage.get("v");
    if (!value) return null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    return value;
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
