#!/usr/bin/env node
import {
  SUPPORTED_CLIENT_IDS,
  detectMcpClients,
  installMcpClient,
  type SupportedClientId,
} from "../setup/clients.js";

const VALID_CLIENTS: SupportedClientId[] = SUPPORTED_CLIENT_IDS;

export async function runInstallCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const target = (argv[0] ?? "detected").toLowerCase();
  const clients = detectMcpClients();

  if (target === "list" || target === "status") {
    for (const c of clients) {
      const state = c.installed
        ? "installed"
        : c.detected
          ? "detected"
          : "not detected";
      console.log(`- ${c.name} (${c.id}): ${state} -> ${c.configPath}`);
    }
    return;
  }

  let toInstall: SupportedClientId[] = [];
  if (target === "all") {
    toInstall = VALID_CLIENTS;
  } else if (target === "detected") {
    toInstall = clients.filter((c) => c.detected).map((c) => c.id);
    if (toInstall.length === 0) {
      console.log(
        `No AI MCP clients were auto-detected. Specify one explicitly: ${VALID_CLIENTS.join(" | ")}`
      );
      return;
    }
  } else if (VALID_CLIENTS.includes(target as SupportedClientId)) {
    toInstall = [target as SupportedClientId];
  } else {
    console.error(
      `Unknown client '${target}'. Valid options: detected | all | ${VALID_CLIENTS.join(" | ")}`
    );
    process.exit(1);
  }

  for (const id of toInstall) {
    const res = installMcpClient(id);
    console.log(
      `Installed bilan into ${id}: ${res.configPath}${res.backupPath ? ` (backup: ${res.backupPath})` : ""}`
    );
  }
  console.log("\nRestart or refresh your AI app to load the 'bilan' MCP tools.");
}

const isDirectRun =
  process.argv[1]?.endsWith("install.ts") || process.argv[1]?.endsWith("install.js");
if (isDirectRun) {
  runInstallCli().catch((err) => {
    console.error("Install failed:", err);
    process.exit(1);
  });
}
