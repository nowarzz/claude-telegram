# npm Distribution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make claude-telegram installable via `claude mcp add telegram ...` + `npx claude-telegram setup` — two commands, zero manual config.

**Architecture:** Add argv-based dispatch to the existing server entry point: no args → MCP server, `setup` → hook installer. Register an MCP prompt for discoverability. Update package.json for npm publishing and create .npmignore.

**Tech Stack:** TypeScript, Node.js, @modelcontextprotocol/sdk, zod

---

### Task 1: Update package.json for npm publishing

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Update package.json with bin, files, keywords, prepublishOnly, and version bump**

Replace the entire `package.json` with:

```json
{
  "name": "claude-telegram",
  "version": "1.1.0",
  "description": "Telegram notification MCP server for Claude Code",
  "main": "dist/server.js",
  "bin": {
    "claude-telegram": "dist/server.js"
  },
  "files": [
    "dist/"
  ],
  "scripts": {
    "build": "tsc",
    "prepublishOnly": "yarn build",
    "start": "node dist/server.js"
  },
  "keywords": [
    "claude",
    "claude-code",
    "mcp",
    "telegram",
    "notifications"
  ],
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.12.0",
    "zod": "^4.4.3"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "typescript": "^5.8.0"
  }
}
```

- [ ] **Step 2: Verify build still works**

Run: `yarn build`
Expected: `dist/server.js` produced, no TypeScript errors.

- [ ] **Step 3: Commit**

```bash
git add package.json
git commit -m "chore: update package.json for npm publishing"
```

---

### Task 2: Create .npmignore

**Files:**
- Create: `.npmignore`

- [ ] **Step 1: Create .npmignore**

```
src/
docs/
.env
.env.example
.claude/
.dual-graph/
.git/
.yarn/
.pnp.cjs
.pnp.loader.mjs
*.md
tsconfig.json
```

This ensures only `dist/` and `package.json` are published.

- [ ] **Step 2: Verify what will be published**

Run: `yarn npm pack --dry-run 2>&1 || npx npm-packlist 2>&1 | head -20`
Expected: Only files under `dist/` and `package.json` are listed.

- [ ] **Step 3: Commit**

```bash
git add .npmignore
git commit -m "chore: add .npmignore for npm publishing"
```

---

### Task 3: Add argv dispatch and setup command to server.ts

**Files:**
- Modify: `src/server.ts`

This is the most substantial change. The file gains a shebang, argv-based dispatch (no args → MCP server, `setup` → hook installer, `--help` → usage), and the setup logic.

- [ ] **Step 1: Rewrite src/server.ts with argv dispatch, setup command, and MCP prompt registration**

Replace the entire content of `src/server.ts` with:

```typescript
#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { homedir } from "os";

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
    argsSchema: z.object({
      summary: z.string().describe("Summary of what was accomplished"),
      workspace_path: z.string().describe("Current working directory"),
      instance_title: z.string().describe("Descriptive name for this session"),
    }),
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

const STOP_HOOK_PROMPT =
  "Before stopping, summarize what was accomplished in this session and call the send_telegram_notification MCP tool with: summary (concise task summary), workspace_path (current working directory), and instance_title (a descriptive name for this Claude session based on what was worked on).";

function runSetup(): void {
  const settingsDir = join(homedir(), ".claude");
  const settingsPath = join(settingsDir, "settings.json");

  let settings: Record<string, unknown> = {};

  try {
    const raw = readFileSync(settingsPath, "utf-8");
    settings = JSON.parse(raw);
  } catch {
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

  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");

  console.log("✅ Stop hook added to ~/.claude/settings.json");
  console.log(
    "   Notifications will fire automatically when Claude Code sessions end."
  );
}
```

Key changes from v1.0.0:
- Added shebang `#!/usr/bin/env node` at line 1
- Added argv dispatch at top: `setup` → `runSetup()`, `--help` → usage text, default → MCP server
- Added `server.registerPrompt("notify_summary", ...)` for MCP prompt discoverability
- Added `runSetup()` function that reads/writes `~/.claude/settings.json`
- Version bumped to `1.1.0` in McpServer constructor
- MCP server code is unchanged (same tool handler, same formatMessage, same error handling)

- [ ] **Step 2: Build and verify no TypeScript errors**

Run: `yarn build`
Expected: `dist/server.js` produced, no TypeScript errors.

- [ ] **Step 3: Verify help output**

Run: `yarn node dist/server.js --help`
Expected: Usage text printed showing commands: MCP server, setup, --help.

- [ ] **Step 4: Verify setup command**

Run: `yarn node dist/server.js setup`
Expected: "✅ Stop hook added to ~/.claude/settings.json" printed. The file `~/.claude/settings.json` now contains the Stop hook.

- [ ] **Step 5: Verify setup is idempotent**

Run: `yarn node dist/server.js setup`
Expected: "✅ Stop hook already registered in ~/.claude/settings.json" — no duplicate hook added.

- [ ] **Step 6: Verify MCP server still works**

Run: `echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0.0"}}}' | timeout 3 yarn node dist/server.js 2>/dev/null || true`
Expected: JSON response with `"name":"claude-telegram","version":"1.1.0"`.

- [ ] **Step 7: Commit**

```bash
git add src/server.ts
git commit -m "feat: add argv dispatch, setup command, and MCP prompt registration"
```

---

### Task 4: Update README with one-liner install instructions

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace README.md with updated instructions**

Replace the entire content of `README.md` with:

```markdown
# Claude Code Telegram Notifications

Send Telegram notifications when Claude Code sessions complete.

## Install

### 1. Create a Telegram bot

1. Message [@BotFather](https://t.me/BotFather) on Telegram
2. Send `/newbot` and follow the prompts
3. Copy the bot token (format: `123456:ABC-DEF...`)

### 2. Get your chat ID

- **For groups/channels:** Add the bot to the group, then visit:
  `https://api.telegram.org/bot<TOKEN>/getUpdates`
  Send a message in the group, then refresh — the `chat.id` field is your chat ID (usually a negative number for groups).
- **For personal notifications:** Send `/start` to your bot, then use the same `getUpdates` URL.

### 3. Add the MCP server

```bash
claude mcp add telegram -s user \
  -e TELEGRAM_BOT_TOKEN=123456:ABC-DEF \
  -e TELEGRAM_CHAT_ID=-1001234567890 \
  -- npx -y claude-telegram
```

### 4. Setup the Stop hook

```bash
npx -y claude-telegram setup
```

This adds the notification hook to `~/.claude/settings.json`. It's idempotent — safe to run multiple times.

### 5. Done

Next time Claude Code finishes a session, you'll get a Telegram notification like:

```
✅ Task Complete: Implement user auth

📁 Workspace: /home/dev/my-project

📝 Summary:
Added JWT-based authentication with login and signup endpoints.
Created auth middleware for protected routes. All tests passing.
```

## Development

```bash
git clone <repo-url> claude-telegram
cd claude-telegram
yarn install
yarn build
```

### Running locally

```bash
yarn start              # Run MCP server
yarn node dist/server.js setup   # Run setup command
```

## Publishing

```bash
yarn build
npm publish
```

The `prepublishOnly` script ensures the build is fresh. Only `dist/` and `package.json` are included in the package.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: update README with one-liner install instructions"
```

---

### Task 5: Smoke test the full install flow

- [ ] **Step 1: Build**

Run: `yarn build`
Expected: No errors.

- [ ] **Step 2: Test --help**

Run: `yarn node dist/server.js --help`
Expected: Usage text with install instructions.

- [ ] **Step 3: Test setup command**

Run: `yarn node dist/server.js setup`
Expected: "✅ Stop hook added to ~/.claude/settings.json"

- [ ] **Step 4: Verify settings.json was written correctly**

Run: `cat ~/.claude/settings.json | grep -A5 "send_telegram_notification"`
Expected: The Stop hook prompt text containing "send_telegram_notification" is present.

- [ ] **Step 5: Test setup idempotency**

Run: `yarn node dist/server.js setup`
Expected: "✅ Stop hook already registered in ~/.claude/settings.json"

- [ ] **Step 6: Test MCP server starts and responds**

Run: `echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0.0"}}}' | timeout 3 yarn node dist/server.js 2>/dev/null || true`
Expected: JSON response with `"name":"claude-telegram","version":"1.1.0"`.

- [ ] **Step 7: Test error handling still works**

Run: `echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0.0"}}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"send_telegram_notification","arguments":{"summary":"test","workspace_path":"/test","instance_title":"Test"}}}' | timeout 5 yarn node dist/server.js 2>/dev/null || true`
Expected: `"sent":false,"error":"TELEGRAM_BOT_TOKEN not configured"`.

- [ ] **Step 8: Final commit — tag v1.1.0**

```bash
git add -A
git commit -m "chore: v1.1.0 release" --allow-empty
git tag v1.1.0
```
