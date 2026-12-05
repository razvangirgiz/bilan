import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROJECT_ROOT, resolveHomeDir } from "../config.js";

export type SupportedClientId =
  | "antigravity"
  | "claude-desktop"
  | "claude-code"
  | "codex"
  | "cursor"
  | "windsurf"
  | "opencode"
  | "gemini-cli"
  | "vscode"
  | "zed"
  | "lmstudio";

export interface McpClientStatus {
  id: SupportedClientId;
  name: string;
  configPath: string;
  detected: boolean;
  installed: boolean;
  serverName: string;
}

export interface ServerLaunchSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

type ClientConfigFormat =
  | "json-mcpServers"
  | "json-servers-stdio"
  | "json-opencode"
  | "json-zed"
  | "toml-codex";

interface ClientDefinition {
  id: SupportedClientId;
  name: string;
  format: ClientConfigFormat;
  configPath: (home: string, platform: NodeJS.Platform) => string;
  detectPaths: (home: string, platform: NodeJS.Platform) => string[];
}

const CLIENT_DEFS: ClientDefinition[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    format: "json-mcpServers",
    configPath: (home) => path.join(home, ".gemini", "config", "mcp_config.json"),
    detectPaths: (home) => [path.join(home, ".gemini", "config"), path.join(home, ".gemini", "antigravity")],
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    format: "json-mcpServers",
    configPath: (home, platform) => {
      if (platform === "darwin") {
        return path.join(
          home,
          "Library",
          "Application Support",
          "Claude",
          "claude_desktop_config.json"
        );
      }
      if (platform === "win32") {
        const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
        return path.join(appData, "Claude", "claude_desktop_config.json");
      }
      return path.join(home, ".config", "Claude", "claude_desktop_config.json");
    },
    detectPaths: (home, platform) => {
      if (platform === "darwin") {
        return [path.join(home, "Library", "Application Support", "Claude")];
      }
      if (platform === "win32") {
        const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
        return [path.join(appData, "Claude")];
      }
      return [path.join(home, ".config", "Claude")];
    },
  },
  {
    id: "claude-code",
    name: "Claude Code",
    format: "json-mcpServers",
    configPath: (home) => path.join(home, ".claude.json"),
    detectPaths: (home) => [path.join(home, ".claude.json"), path.join(home, ".claude")],
  },
  {
    id: "codex",
    name: "Codex",
    format: "toml-codex",
    configPath: (home) => path.join(home, ".codex", "config.toml"),
    detectPaths: (home) => [path.join(home, ".codex")],
  },
  {
    id: "cursor",
    name: "Cursor",
    format: "json-mcpServers",
    configPath: (home) => path.join(home, ".cursor", "mcp.json"),
    detectPaths: (home) => [path.join(home, ".cursor")],
  },
  {
    id: "windsurf",
    name: "Windsurf",
    format: "json-mcpServers",
    configPath: (home) =>
      path.join(home, ".codeium", "windsurf", "mcp_config.json"),
    detectPaths: (home) => [path.join(home, ".codeium", "windsurf")],
  },
  {
    id: "opencode",
    name: "OpenCode",
    format: "json-opencode",
    configPath: (home) => path.join(home, ".config", "opencode", "opencode.json"),
    detectPaths: (home) => [path.join(home, ".config", "opencode")],
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    format: "json-mcpServers",
    configPath: (home) => path.join(home, ".gemini", "settings.json"),
    detectPaths: (home) => [
      path.join(home, ".gemini", "settings.json"),
      path.join(home, ".gemini", "oauth_creds.json"),
    ],
  },
  {
    id: "vscode",
    name: "VS Code",
    format: "json-servers-stdio",
    configPath: (home, platform) => {
      if (platform === "darwin") {
        return path.join(
          home,
          "Library",
          "Application Support",
          "Code",
          "User",
          "mcp.json"
        );
      }
      if (platform === "win32") {
        const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
        return path.join(appData, "Code", "User", "mcp.json");
      }
      return path.join(home, ".config", "Code", "User", "mcp.json");
    },
    detectPaths: (home, platform) => {
      if (platform === "darwin") {
        return [path.join(home, "Library", "Application Support", "Code", "User")];
      }
      if (platform === "win32") {
        const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
        return [path.join(appData, "Code", "User")];
      }
      return [path.join(home, ".config", "Code", "User")];
    },
  },
  {
    id: "zed",
    name: "Zed",
    format: "json-zed",
    configPath: (home) => path.join(home, ".config", "zed", "settings.json"),
    detectPaths: (home) => [path.join(home, ".config", "zed")],
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    format: "json-mcpServers",
    configPath: (home) => path.join(home, ".lmstudio", "mcp.json"),
    detectPaths: (home) => [path.join(home, ".lmstudio")],
  },
];

export const SUPPORTED_CLIENT_IDS: SupportedClientId[] = CLIENT_DEFS.map(
  (d) => d.id
);

function isEphemeralPackageCache(dirPath: string): boolean {
  return /(?:^|[\\/])(?:_npx|dlx|bunx)(?:[\\/]|$)/i.test(dirPath);
}

function resolveSiblingNpxBinary(): string {
  const binDir = path.dirname(process.execPath);
  const candidate = path.join(
    binDir,
    process.platform === "win32" ? "npx.cmd" : "npx"
  );
  return fs.existsSync(candidate) ? candidate : "npx";
}

function resolvePackageName(root: string): string {
  for (const dir of [root, PROJECT_ROOT]) {
    try {
      const pkgPath = path.join(dir, "package.json");
      if (fs.existsSync(pkgPath)) {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
          name?: unknown;
        };
        if (typeof parsed.name === "string" && parsed.name.trim()) {
          return parsed.name.trim();
        }
      }
    } catch {
      // Fall through to default package name
    }
  }
  return "bilan-mcp";
}

export function resolveServerLaunchSpec(
  homeDir?: string,
  projectRootOverride?: string
): ServerLaunchSpec {
  const root = projectRootOverride ? path.resolve(projectRootOverride) : PROJECT_ROOT;
  const resolvedHome = resolveHomeDir(homeDir);

  // When launched via ephemeral `npx bilan-mcp setup`, never bake a temporary `_npx` cache path
  // into Claude/Cursor/Antigravity configs; write a durable `npx -y <pkg>` spec with explicit PATH.
  if (isEphemeralPackageCache(root)) {
    const pkgName = resolvePackageName(root);
    const binDir = path.dirname(process.execPath);
    const defaultPath =
      process.platform === "win32"
        ? process.env.PATH || binDir
        : `${binDir}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`;
    return {
      command: resolveSiblingNpxBinary(),
      args: ["-y", pkgName],
      env: {
        BILAN_HOME: resolvedHome,
        PATH: defaultPath,
      },
    };
  }

  const entry = path.join(root, "dist", "src", "index.js");
  const spec: ServerLaunchSpec = {
    command: process.execPath,
    args: [entry],
  };
  // Only attach BILAN_HOME when stored outside the package root
  if (path.resolve(resolvedHome) !== path.resolve(root)) {
    spec.env = { BILAN_HOME: resolvedHome };
  }
  return spec;
}

function readJsonSafe(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Config file ${filePath} does not contain a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function getJsonServersKey(format: ClientConfigFormat): string {
  switch (format) {
    case "json-servers-stdio":
      return "servers";
    case "json-opencode":
      return "mcp";
    case "json-zed":
      return "context_servers";
    default:
      return "mcpServers";
  }
}

function formatJsonServerEntry(
  format: ClientConfigFormat,
  spec: ServerLaunchSpec
): Record<string, unknown> {
  if (format === "json-opencode") {
    const entry: Record<string, unknown> = {
      type: "local",
      command: [spec.command, ...spec.args],
      enabled: true,
    };
    if (spec.env && Object.keys(spec.env).length > 0) {
      entry.environment = spec.env;
    }
    return entry;
  }
  if (format === "json-servers-stdio") {
    const entry: Record<string, unknown> = {
      type: "stdio",
      command: spec.command,
      args: spec.args,
    };
    if (spec.env && Object.keys(spec.env).length > 0) {
      entry.env = spec.env;
    }
    return entry;
  }
  if (format === "json-zed") {
    const entry: Record<string, unknown> = {
      source: "custom",
      command: spec.command,
      args: spec.args,
    };
    if (spec.env && Object.keys(spec.env).length > 0) {
      entry.env = spec.env;
    }
    return entry;
  }
  return { ...spec };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tomlKeySegment(name: string): string {
  return /^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name);
}

function hasCodexServer(content: string, serverName: string): boolean {
  const escaped = escapeRegExp(serverName);
  const re = new RegExp(
    `^\\s*\\[mcp_servers\\.(?:${escaped}|"${escaped}")\\s*\\]`,
    "m"
  );
  return re.test(content);
}

function removeCodexServer(content: string, serverName: string): {
  updated: string;
  removed: boolean;
} {
  const escaped = escapeRegExp(serverName);
  const targetHeader = new RegExp(
    `^\\s*\\[mcp_servers\\.(?:${escaped}|"${escaped}")(?:\\.[^\\]]+)?\\s*\\]\\s*(?:#.*)?$`
  );
  const anyHeader = /^\s*\[{1,2}[^\]]+\]{1,2}\s*(?:#.*)?$/;

  const lines = content.split(/\r?\n/);
  const out: string[] = [];
  let skipping = false;
  let removed = false;

  for (const line of lines) {
    if (targetHeader.test(line)) {
      skipping = true;
      removed = true;
      continue;
    }
    if (skipping && anyHeader.test(line)) {
      skipping = false;
    }
    if (!skipping) {
      out.push(line);
    }
  }

  // Collapse excess trailing blank lines cleanly
  const joined = out.join("\n").replace(/\n{3,}$/g, "\n").trimEnd();
  return { updated: joined ? `${joined}\n` : "", removed };
}

function buildCodexTomlBlock(
  serverName: string,
  spec: ServerLaunchSpec
): string {
  const seg = tomlKeySegment(serverName);
  const lines = [
    `[mcp_servers.${seg}]`,
    `command = ${JSON.stringify(spec.command)}`,
    `args = [${spec.args.map((a) => JSON.stringify(a)).join(", ")}]`,
  ];
  if (spec.env && Object.keys(spec.env).length > 0) {
    lines.push("", `[mcp_servers.${seg}.env]`);
    for (const [k, v] of Object.entries(spec.env)) {
      lines.push(`${tomlKeySegment(k)} = ${JSON.stringify(v)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function detectMcpClients(
  options: {
    userHome?: string;
    platform?: NodeJS.Platform;
    serverName?: string;
  } = {}
): McpClientStatus[] {
  const userHome = options.userHome ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const serverName = options.serverName ?? "bilan";

  return CLIENT_DEFS.map((def) => {
    const configPath = def.configPath(userHome, platform);
    const detectPaths = def.detectPaths(userHome, platform);
    const detected =
      fs.existsSync(configPath) || detectPaths.some((p) => fs.existsSync(p));

    let installed = false;
    if (fs.existsSync(configPath)) {
      try {
        if (def.format === "toml-codex") {
          const raw = fs.readFileSync(configPath, "utf8");
          installed = hasCodexServer(raw, serverName);
        } else {
          const json = readJsonSafe(configPath);
          const key = getJsonServersKey(def.format);
          const servers = json[key] as Record<string, unknown> | undefined;
          installed = Boolean(servers && servers[serverName]);
        }
      } catch {
        installed = false;
      }
    }

    return {
      id: def.id,
      name: def.name,
      configPath,
      detected,
      installed,
      serverName,
    };
  });
}

function writeAtomicRestricted(filePath: string, content: string): void {
  const tmpPath = `${filePath}.bilan.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // Ignore on Windows
  }
  fs.renameSync(tmpPath, filePath);
}

function createSecureBackup(configPath: string): string {
  const backupPath = `${configPath}.bilan.bak`;
  const raw = fs.readFileSync(configPath, "utf8");
  writeAtomicRestricted(backupPath, raw);
  return backupPath;
}

export function installMcpClient(
  clientId: SupportedClientId,
  options: {
    homeDir?: string;
    userHome?: string;
    platform?: NodeJS.Platform;
    serverName?: string;
  } = {}
): {
  clientId: SupportedClientId;
  configPath: string;
  backupPath: string | null;
  spec: ServerLaunchSpec;
} {
  const def = CLIENT_DEFS.find((d) => d.id === clientId);
  if (!def) {
    throw new Error(`Unsupported MCP client: ${clientId}`);
  }

  const userHome = options.userHome ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const serverName = options.serverName ?? "bilan";
  const configPath = def.configPath(userHome, platform);
  const spec = resolveServerLaunchSpec(options.homeDir);

  fs.mkdirSync(path.dirname(configPath), { recursive: true });

  let backupPath: string | null = null;
  if (fs.existsSync(configPath)) {
    backupPath = createSecureBackup(configPath);
  }

  if (def.format === "toml-codex") {
    const raw = fs.existsSync(configPath)
      ? fs.readFileSync(configPath, "utf8")
      : "";
    const cleaned = removeCodexServer(raw, serverName).updated;
    const block = buildCodexTomlBlock(serverName, spec);
    const next = cleaned ? `${cleaned.trimEnd()}\n\n${block}` : block;
    writeAtomicRestricted(configPath, next);
    return { clientId, configPath, backupPath, spec };
  }

  const existing = fs.existsSync(configPath) ? readJsonSafe(configPath) : {};
  const key = getJsonServersKey(def.format);
  const servers =
    typeof existing[key] === "object" &&
    existing[key] !== null &&
    !Array.isArray(existing[key])
      ? { ...(existing[key] as Record<string, unknown>) }
      : {};

  servers[serverName] = formatJsonServerEntry(def.format, spec);
  const updated = { ...existing, [key]: servers };

  writeAtomicRestricted(configPath, `${JSON.stringify(updated, null, 2)}\n`);
  return { clientId, configPath, backupPath, spec };
}

export function uninstallMcpClient(
  clientId: SupportedClientId,
  options: {
    userHome?: string;
    platform?: NodeJS.Platform;
    serverName?: string;
  } = {}
): { clientId: SupportedClientId; configPath: string; removed: boolean } {
  const def = CLIENT_DEFS.find((d) => d.id === clientId);
  if (!def) {
    throw new Error(`Unsupported MCP client: ${clientId}`);
  }

  const userHome = options.userHome ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const serverName = options.serverName ?? "bilan";
  const configPath = def.configPath(userHome, platform);

  if (!fs.existsSync(configPath)) {
    return { clientId, configPath, removed: false };
  }

  if (def.format === "toml-codex") {
    const raw = fs.readFileSync(configPath, "utf8");
    const { updated, removed } = removeCodexServer(raw, serverName);
    if (!removed) {
      return { clientId, configPath, removed: false };
    }
    createSecureBackup(configPath);
    writeAtomicRestricted(configPath, updated);
    return { clientId, configPath, removed: true };
  }

  const existing = readJsonSafe(configPath);
  const key = getJsonServersKey(def.format);
  const servers = existing[key] as Record<string, unknown> | undefined;
  if (!servers || !(serverName in servers)) {
    return { clientId, configPath, removed: false };
  }

  createSecureBackup(configPath);
  delete servers[serverName];
  writeAtomicRestricted(configPath, `${JSON.stringify(existing, null, 2)}\n`);
  return { clientId, configPath, removed: true };
}
