#!/usr/bin/env node
import { spawn } from "node:child_process";
import { getAutoSyncStatus } from "../setup/autosync.js";
import { detectMcpClients } from "../setup/clients.js";
import { SetupWizardServer } from "../wizard/server.js";
import {
  activity,
  line,
  mark,
  padEnd,
  paint,
  plural,
  printWordmark,
  reveal,
  sep,
  table,
  termCaps,
  tildify,
} from "./term.js";

function openInBrowser(url: string): void {
  const platform = process.platform;
  if (platform === "darwin") {
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  } else if (platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
  } else {
    spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
  }
}

type Ledger = ReturnType<SetupWizardServer["describeLedger"]>;

/** One line of state and the single most useful next step, mirroring the admin's attention list. */
function summarize(ledger: Ledger, homeDir: string): { state: string; next: string; nextTone: "warn" | "mute" } {
  let aiApps = 0;
  let autosync = "";
  try {
    aiApps = detectMcpClients().filter((c) => c.installed).length;
    const status = getAutoSyncStatus({ homeDir });
    if (status.supported) {
      autosync = status.enabled ? `auto-sync ${status.preset} daily` : "auto-sync off";
    }
  } catch {
    // Summary only: never block startup on a client config or launchd read
  }

  const parts =
    ledger.banks + ledger.accounts === 0
      ? ["Empty ledger"]
      : [
          plural(ledger.banks, "bank"),
          plural(ledger.accounts, "account"),
          plural(ledger.transactions, "transaction"),
        ];
  if (aiApps > 0) parts.push(plural(aiApps, "AI app"));
  if (autosync && ledger.banks > 0) parts.push(autosync);
  const state = parts.join(sep());

  if (!ledger.configured && ledger.accounts === 0) {
    return { state, next: "Add your Enable Banking key in the browser", nextTone: "mute" };
  }
  if (ledger.accounts === 0) {
    return { state, next: "Connect your first bank in the browser", nextTone: "mute" };
  }
  if (ledger.banksNeedingAttention > 0) {
    return {
      state,
      next: `${plural(ledger.banksNeedingAttention, "bank")} ${ledger.banksNeedingAttention === 1 ? "needs" : "need"} attention: open Banks`,
      nextTone: "warn",
    };
  }
  if (aiApps === 0) {
    return { state, next: "Connect an AI app: open AI apps", nextTone: "mute" };
  }
  if (ledger.uncategorized > 0) {
    return { state, next: `${plural(ledger.uncategorized, "transaction")} to sort: open Transactions`, nextTone: "mute" };
  }
  return { state, next: "All set. Ask your AI about your money.", nextTone: "mute" };
}

export async function runSetupWizardCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const noOpen = argv.includes("--no-open");
  const portFlagIdx = argv.indexOf("--port");
  const port =
    portFlagIdx !== -1 && argv[portFlagIdx + 1]
      ? Number.parseInt(argv[portFlagIdx + 1], 10)
      : 8788;
  const gwFlagIdx = argv.indexOf("--gateway-port");
  const gatewayPort =
    gwFlagIdx !== -1 && argv[gwFlagIdx + 1]
      ? Number.parseInt(argv[gwFlagIdx + 1], 10)
      : undefined;

  const wizard = new SetupWizardServer({
    port: Number.isInteger(port) && port > 0 ? port : 8788,
    gatewayPort:
      gatewayPort !== undefined && Number.isInteger(gatewayPort) && gatewayPort >= 0
        ? gatewayPort
        : undefined,
  });

  // The server boots while the wordmark settles, so the animation costs no time
  const starting = wizard.start();
  starting.catch(() => {});

  line();
  await printWordmark();
  line();

  const boot = activity(paint.mute("Opening your ledger"));
  let started: Awaited<typeof starting>;
  try {
    started = await starting;
  } catch (err) {
    boot.stop();
    if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
      const busy = (err as NodeJS.ErrnoException & { port?: number }).port ?? port;
      line(`${mark("warn")} Port ${busy} is busy. bilan may already be running.`);
      line(`${paint.mute("Next")}  Open ${paint.ink(`http://127.0.0.1:${busy}`)} or pick another port with --port`);
      line();
      process.exit(1);
    }
    line(`${mark("err")} ${paint.err("Could not start")}`);
    throw err;
  }
  const ledger = wizard.describeLedger();
  boot.done(paint.mute("Your money, readable by your AI. Local and read-only."));
  line();

  const label = (text: string) => padEnd(paint.mute(text), 11);
  const urls: Array<{ cells: string[] }> = [
    { cells: [paint.ink(started.url), paint.dim(noOpen ? "open it in your browser" : "opening in your browser")] },
  ];
  const labels = ["Admin"];
  if (started.gatewayUrl) {
    urls.push({ cells: [started.gatewayUrl, paint.dim("where AI apps connect")] });
    labels.push("Gateway");
  }
  if (started.httpsCallbackUrl) {
    urls.push({ cells: [started.httpsCallbackUrl, paint.dim("bank approvals land here")] });
    labels.push("Callback");
  }
  await reveal([
    `${mark("ok")} ${label("Ledger")}${tildify(ledger.homeDir)}`,
    ...table(urls).map((row, idx) => `${mark("ok")} ${label(labels[idx])}${row}`),
  ]);

  const summary = summarize(ledger, ledger.homeDir);
  line();
  await reveal([
    summary.state,
    `${paint.mute("Next")}  ${summary.nextTone === "warn" ? paint.warn(summary.next) : summary.next}`,
  ]);
  line();
  line(paint.dim(`Bound to 127.0.0.1 only${sep()}Ctrl+C to stop`));
  line();

  if (!noOpen) {
    openInBrowser(started.url);
  }

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    if (termCaps().tty) process.stdout.write("\r\x1b[2K");
    line(paint.dim("bilan stopped. Your ledger stays on this machine."));
    await wizard.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// Run directly if executed as standalone script
const isDirectRun =
  process.argv[1]?.endsWith("setup.ts") || process.argv[1]?.endsWith("setup.js");
if (isDirectRun) {
  runSetupWizardCli().catch((err) => {
    console.error("Failed to start setup wizard:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
