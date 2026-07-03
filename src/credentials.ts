// Credential resolution: reads env + Claude Code MCP config files across
// user/project/local scopes. Imported by both notify.ts and server.ts.
// (No top-level side effects — safe to import.)

import { readFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { findTelegramCreds } from "./lib.js";

type Obj = Record<string, unknown>;

/** Read+parse JSON, returning undefined on missing/unreadable/invalid. */
function readJson(path: string): Obj | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as Obj;
  } catch {
    return undefined;
  }
}

function get(obj: unknown, key: string): unknown {
  if (typeof obj !== "object" || obj === null) return undefined;
  return (obj as Obj)[key];
}

export interface ResolveOptions {
  /** Override HOME (the dir containing `.claude.json` and `.claude/`). Defaults to os.homedir(). */
  home?: string;
  /** Override the env used for both env-first resolution and `${VAR}` interpolation. Defaults to process.env. */
  env?: Record<string, string | undefined>;
}

/**
 * Resolve Telegram credentials. Precedence (first match wins):
 *   1. env (process.env or opts.env)
 *   2. local scope  — ~/.claude.json -> projects[<workspacePath>].mcpServers
 *   3. project scope — <workspacePath>/.mcp.json -> mcpServers
 *   4. user scope   — ~/.claude.json -> mcpServers (top-level)
 *   5. ~/.claude/settings.json -> mcpServers
 *   6. <workspacePath>/.claude/settings.json -> mcpServers
 *   7. <workspacePath>/.claude/settings.local.json -> mcpServers
 *
 * Items 2/3/6/7 require workspacePath. Each unique file is read at most once.
 *
 * Note: the legacy <ws>/.claude/settings{,.local}.json files (steps 6-7)
 * intentionally come AFTER user-scope files (steps 4-5) to preserve the
 * original probe order for backward compat, even though .mcp.json
 * (project, step 3) correctly comes before user scope.
 */
export function resolveCredentials(
  workspacePath?: string,
  opts: ResolveOptions = {}
): { token: string; chatId: string } | null {
  const env = opts.env ?? (process.env as Record<string, string | undefined>);
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    return { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID };
  }

  const cache = new Map<string, Obj | undefined>();
  const read = (p: string): Obj | undefined => {
    if (!cache.has(p)) cache.set(p, readJson(p));
    return cache.get(p);
  };

  const home = opts.home ?? homedir();
  const homeClaudeJson = join(home, ".claude.json");
  const homeSettings = join(home, ".claude", "settings.json");

  // Ordered list of mcpServers objects to probe.
  const sources: unknown[] = [];
  if (workspacePath) {
    const hc = read(homeClaudeJson);
    sources.push(get(get(get(hc, "projects"), workspacePath), "mcpServers")); // local
    sources.push(get(read(join(workspacePath, ".mcp.json")), "mcpServers")); // project
    sources.push(get(hc, "mcpServers")); // user (cached)
    sources.push(get(read(homeSettings), "mcpServers"));
    sources.push(get(read(join(workspacePath, ".claude", "settings.json")), "mcpServers"));
    sources.push(get(read(join(workspacePath, ".claude", "settings.local.json")), "mcpServers"));
  } else {
    sources.push(get(read(homeClaudeJson), "mcpServers"));
    sources.push(get(read(homeSettings), "mcpServers"));
  }

  for (const s of sources) {
    const creds = findTelegramCreds(s, env);
    if (creds) return creds;
  }
  return null;
}
