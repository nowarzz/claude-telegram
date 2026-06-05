#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "fs";
import { join } from "path";
import { homedir } from "os";

// ── Setup constant (must be before CLI dispatch) ──────────────────────

const STOP_HOOK_PROMPT =
  "Before stopping, summarize what was accomplished in this session and call the send_telegram_notification MCP tool with: summary (concise task summary), workspace_path (current working directory), and instance_title (a descriptive name for this Claude session based on what was worked on).";

// ── CLI dispatch ──────────────────────────────────────────────────────

const arg = process.argv[2];

if (arg === "--help" || arg === "-h") {
  console.log(`
claude-telegram — Telegram notification MCP server for Claude Code

Usage:
  claude-telegram          Run as MCP server (stdio transport)
  claude-telegram setup    Add Stop hook to ~/.claude/settings.json
  claude-telegram --help   Show this message

Install:
  claude mcp add telegram -s user \\
    -e TELEGRAM_BOT_TOKEN=<token> \\
    -e TELEGRAM_CHAT_ID=<chat-id> \\
    -- npx -y claude-telegram

  npx -y claude-telegram setup
`);
  process.exit(0);
}

if (arg === "setup") {
  runSetup();
  process.exit(0);
}

// ── MCP Server ────────────────────────────────────────────────────────

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const TELEGRAM_API_BASE = "https://api.telegram.org";
const MAX_MESSAGE_LENGTH = 4096;

const server = new McpServer({
  name: "claude-telegram",
  version: "1.1.0",
});

server.tool(
  "send_telegram_notification",
  "Send a notification to Telegram when a Claude Code session completes",
  {
    summary: z.string().describe("Summary of what was accomplished"),
    workspace_path: z
      .string()
      .describe("The project directory path of this Claude session"),
    instance_title: z
      .string()
      .describe("A descriptive name for this Claude session"),
  },
  async ({ summary, workspace_path, instance_title }) => {
    if (!TELEGRAM_BOT_TOKEN) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              sent: false,
              error: "TELEGRAM_BOT_TOKEN not configured",
            }),
          },
        ],
        isError: true,
      };
    }

    if (!TELEGRAM_CHAT_ID) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              sent: false,
              error: "TELEGRAM_CHAT_ID not configured",
            }),
          },
        ],
        isError: true,
      };
    }

    const message = formatMessage(instance_title, workspace_path, summary);

    try {
      const url = `${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TELEGRAM_CHAT_ID,
          text: message,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        const body = await response.text();
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                sent: false,
                error: `Telegram API error: ${response.status} ${body}`,
                statusCode: response.status,
              }),
            },
          ],
          isError: true,
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ sent: true }),
          },
        ],
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              sent: false,
              error: `Failed to send notification: ${errorMessage}`,
            }),
          },
        ],
        isError: true,
      };
    }
  }
);

server.registerPrompt(
  "notify_summary",
  {
    title: "Notify via Telegram",
    description:
      "Send a summary notification to Telegram about what was accomplished",
    argsSchema: {
      summary: z.string().describe("Summary of what was accomplished"),
      workspace_path: z.string().describe("Current working directory"),
      instance_title: z.string().describe("Descriptive name for this session"),
    },
  },
  ({ summary, workspace_path, instance_title }) => ({
    messages: [
      {
        role: "user" as const,
        content: {
          type: "text" as const,
          text: `Send a Telegram notification using the send_telegram_notification tool with summary="${summary}", workspace_path="${workspace_path}", instance_title="${instance_title}".`,
        },
      },
    ],
  })
);

function formatMessage(
  instanceTitle: string,
  workspacePath: string,
  summary: string
): string {
  let message =
    `✅ Task Complete: ${instanceTitle}\n\n` +
    `📁 Workspace: ${workspacePath}\n\n` +
    `📝 Summary:\n${summary}`;

  if (message.length > MAX_MESSAGE_LENGTH) {
    message = message.substring(0, MAX_MESSAGE_LENGTH - 12) + "\n[truncated]";
  }

  return message;
}

async function runServer() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Telegram MCP Server running on stdio");
}

runServer().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});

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
    // File doesn't exist yet — start fresh
  }

  if (!settings.hooks || typeof settings.hooks !== "object") {
    settings.hooks = {};
  }

  const hooks = settings.hooks as Record<string, unknown[]>;

  if (!Array.isArray(hooks.Stop)) {
    hooks.Stop = [];
  }

  // Check if our hook is already registered
  const alreadyExists = hooks.Stop.some(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      "hooks" in entry &&
      Array.isArray((entry as { hooks: unknown[] }).hooks) &&
      (entry as { hooks: unknown[] }).hooks.some(
        (h) =>
          typeof h === "object" &&
          h !== null &&
          "prompt" in h &&
          typeof (h as { prompt: string }).prompt === "string" &&
          (h as { prompt: string }).prompt.includes(
            "send_telegram_notification"
          )
      )
  );

  if (alreadyExists) {
    console.log("✅ Stop hook already registered in ~/.claude/settings.json");
    return;
  }

  hooks.Stop.push({
    matcher: "*",
    hooks: [
      {
        type: "prompt",
        prompt: STOP_HOOK_PROMPT,
      },
    ],
  });

  settings.hooks = hooks;

  try {
    mkdirSync(settingsDir, { recursive: true });
  } catch {
    // Directory may already exist
  }

  const tmpPath = join(settingsDir, ".settings.json.tmp");
  writeFileSync(tmpPath, JSON.stringify(settings, null, 2) + "\n");
  renameSync(tmpPath, settingsPath);

  console.log("✅ Stop hook added to ~/.claude/settings.json");
  console.log(
    "   Notifications will fire automatically when Claude Code sessions end."
  );
}
