#!/usr/bin/env node

// This is the CLI entry point. It dispatches to the right mode.
// Only MCP server mode loads the heavy MCP SDK dependencies.
// notify and setup use only built-in Node.js modules.

import { readFileSync, writeFileSync, mkdirSync, renameSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import {
  parseTranscript,
  formatStopMessage,
  formatPermissionMessage,
  formatGenericNotificationMessage,
  formatQuestionMessage,
  extractQuestionText,
  truncateForTelegram,
  ensureHooks,
  type HookInput,
} from "./lib.js";

// ── Constants ─────────────────────────────────────────────────────────

const TELEGRAM_API_BASE = "https://api.telegram.org";

const arg = process.argv[2];

if (arg === "--help" || arg === "-h") {
  console.log(`
claude-telegram — Telegram notification MCP server for Claude Code

Usage:
  claude-telegram          Run as MCP server (stdio transport)
  claude-telegram setup    Add Stop + Notification + PreToolUse hooks to ~/.claude/settings.json
  claude-telegram notify   Run by a hook to send a notification
  claude-telegram --help   Show this message

Notifications fire on:
  - Stop             session ends / Claude finishes a turn  (✅ Task Complete)
  - Notification     Claude needs tool/permission approval  (🔐 Permission needed)
  - PreToolUse       Claude asks you a question              (❓ Claude is asking)

Install:
  claude mcp add telegram -s user \\
    -e TELEGRAM_BOT_TOKEN=<token> \\
    -e TELEGRAM_CHAT_ID=<chat-id> \\
    -- npx -y @nowarzz/claude-telegram@latest

  npx -y @nowarzz/claude-telegram@latest setup
`);
  process.exit(0);
}

if (arg === "setup") {
  runSetup();
  process.exit(0);
}

if (arg === "notify") {
  runNotify()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(`claude-telegram: ${e.message}`);
      process.exit(1);
    });
} else {
  // MCP server mode — delegate to server.ts which imports the MCP SDK
  import("./server.js");
}

// ── Setup command ─────────────────────────────────────────────────────

function runSetup(): void {
  const settingsDir = join(homedir(), ".claude");
  const settingsPath = join(settingsDir, "settings.json");

  let settings: Record<string, unknown> = {};
  try {
    const raw = readFileSync(settingsPath, "utf-8");
    settings = JSON.parse(raw);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(
        "Error: Could not parse ~/.claude/settings.json. Please verify the file is valid JSON. Aborting setup."
      );
      process.exit(1);
    }
  }

  const { settings: next, stopAdded, notificationAdded, preToolUseAdded } = ensureHooks(settings);

  try {
    mkdirSync(settingsDir, { recursive: true });
  } catch {
    // Directory may already exist
  }

  const tmpPath = join(settingsDir, ".settings.json.tmp");
  writeFileSync(tmpPath, JSON.stringify(next, null, 2) + "\n");
  renameSync(tmpPath, settingsPath);

  if (stopAdded || notificationAdded || preToolUseAdded) {
    console.log("✅ claude-telegram hooks added to ~/.claude/settings.json");
    console.log("   Stop (task complete) + Notification (permission approval) + PreToolUse (questions).");
  } else {
    console.log("✅ claude-telegram hooks already registered in ~/.claude/settings.json");
  }
}

// ── Notify command (command hook) ─────────────────────────────────────

/**
 * Resolve Telegram credentials:
 * 1. Check process.env (set by MCP server transport or shell)
 * 2. Fall back to MCP server config in ~/.claude/settings.json or project-level settings
 *
 * The Stop hook runs as a separate process — it does NOT inherit the MCP
 * server's env vars. So we read them from the MCP server config as fallback.
 */
function resolveCredentials(
  workspacePath?: string
): { token: string; chatId: string } | null {
  const envToken = process.env.TELEGRAM_BOT_TOKEN;
  const envChatId = process.env.TELEGRAM_CHAT_ID;
  if (envToken && envChatId) {
    return { token: envToken, chatId: envChatId };
  }

  // Try reading from MCP server config in settings files.
  // Claude Code stores MCP configs at:
  //   ~/.claude.json                    (user-level, primary location)
  //   ~/.claude/settings.json           (user-level, alternative)
  //   <project>/.claude/settings.json   (project-level)
  //   <project>/.claude/settings.local.json (project-local)
  const settingsPaths = [
    join(homedir(), ".claude.json"),
    join(homedir(), ".claude", "settings.json"),
  ];
  if (workspacePath) {
    settingsPaths.push(
      join(workspacePath, ".claude", "settings.json"),
      join(workspacePath, ".claude", "settings.local.json")
    );
  }

  for (const sp of settingsPaths) {
    try {
      const raw = readFileSync(sp, "utf-8");
      const settings = JSON.parse(raw);
      const mcpServers = (settings as Record<string, unknown>)
        .mcpServers as Record<string, { env?: Record<string, string> }> | undefined;
      if (mcpServers?.telegram?.env) {
        const cfgToken = mcpServers.telegram.env.TELEGRAM_BOT_TOKEN;
        const cfgChatId = mcpServers.telegram.env.TELEGRAM_CHAT_ID;
        if (cfgToken && cfgChatId) {
          return { token: cfgToken, chatId: cfgChatId };
        }
      }
    } catch {
      // File doesn't exist or isn't valid JSON — skip
    }
  }

  return null;
}

async function sendTelegram(
  token: string,
  chatId: string,
  text: string
): Promise<void> {
  try {
    const url = `${TELEGRAM_API_BASE}/bot${token}/sendMessage`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const body = await response.text();
      console.error(
        `claude-telegram: Telegram API error ${response.status}: ${body}`
      );
    }
  } catch (error) {
    console.error(
      `claude-telegram: Failed to send: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

async function runNotify(): Promise<void> {
  const input = await readStdinJson();
  const workspacePath = input.cwd || process.cwd();

  const creds = resolveCredentials(workspacePath);
  if (!creds) {
    console.error(
      "claude-telegram: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set (via env vars or MCP server config)"
    );
    process.exit(1);
  }

  let text: string;

  if (input.hook_event_name === "PreToolUse") {
    // Hook matcher is "AskUserQuestion"; tool_input.questions holds the prompt.
    text = formatQuestionMessage(workspacePath, extractQuestionText(input.tool_input));
  } else if (input.hook_event_name === "Notification") {
    // Permission-approval (or other) notifications carry their own message;
    // no transcript parsing needed.
    if (input.notification_type === "permission_prompt") {
      text = formatPermissionMessage(workspacePath, input.message ?? "");
    } else {
      text = formatGenericNotificationMessage(workspacePath, input.message ?? "");
    }
  } else {
    // Stop event (default).
    if (!input.transcript_path) {
      console.error("claude-telegram: No transcript_path in hook input");
      process.exit(1);
    }
    let transcript: string;
    try {
      transcript = readFileSync(input.transcript_path, "utf-8");
    } catch {
      console.error("claude-telegram: Could not read transcript file");
      process.exit(1);
    }
    const { instanceTitle, summary } = parseTranscript(transcript);
    text = formatStopMessage(instanceTitle, workspacePath, summary);
  }

  text = truncateForTelegram(text);
  await sendTelegram(creds.token, creds.chatId, text);
}

function readStdinJson(): Promise<HookInput> {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve({});
      }
    });
    setTimeout(() => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve({});
      }
    }, 3000);
  });
}
