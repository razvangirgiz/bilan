#!/usr/bin/env node
import { spawn } from "node:child_process";
import { SetupWizardServer } from "../wizard/server.js";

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

  const started = await wizard.start();
  console.log(`\n  bilan setup running at ${started.url}`);
  if (started.httpsCallbackUrl) {
    console.log(`  Auto-callback listening on ${started.httpsCallbackUrl}`);
  }
  if (started.gatewayUrl) {
    console.log(`  Universal MCP Gateway running at ${started.gatewayUrl}`);
  }
  console.log("  Bound strictly to 127.0.0.1 (local-only). Press Ctrl+C to stop.\n");

  if (!noOpen) {
    openInBrowser(started.url);
  }

  const shutdown = async () => {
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
    console.error("Failed to start setup wizard:", err);
    process.exit(1);
  });
}
