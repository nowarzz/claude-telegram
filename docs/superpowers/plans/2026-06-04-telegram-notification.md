# Telegram Notification MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Node.js MCP server that sends Telegram notifications when Claude Code sessions complete, triggered via a Stop hook.

**Architecture:** A Stop-hook prompt instructs Claude to call the `send_telegram_notification` MCP tool with a summary. The MCP server (TypeScript/Node.js) formats the message and delivers it via the Telegram Bot API. Config (bot token, chat ID) comes from environment variables.

**Tech Stack:** TypeScript, Node.js, @modelcontextprotocol/sdk, zod (bundled with MCP SDK)

---

### Task 1: Project scaffolding

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `.env.example`
- Create: `.gitignore`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "claude-telegram",
  "version": "1.0.0",
  "description": "Telegram notification MCP server for Claude Code",
  "main": "dist/server.js",
  "scripts": {
    "build": "tsc",
    "start": "node dist/server.js"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.12.0"
  },
  "devDependencies": {
    "typescript": "^5.8.0",
    "@types/node": "^22.0.0"
  }
}
```

- [ ] **Step 2: Install dependencies**

Run: `yarn install`
Expected: `node_modules` created, `yarn.lock` generated.

- [ ] **Step 3: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

- [ ] **Step 4: Create .env.example**

```
TELEGRAM_BOT_TOKEN=your-bot-token-here
TELEGRAM_CHAT_ID=your-chat-id-here
```

- [ ] **Step 5: Create .gitignore**

```
node_modules/
dist/
.env
```

- [ ] **Step 6: Commit scaffolding**

```bash
git add package.json yarn.lock tsconfig.json .env.example .gitignore
git commit -m "chore: project scaffolding with TypeScript and MCP SDK"
```

---

### Task 2: MCP server with send_telegram_notification tool

**Files:**
- Create: `src/server.ts`

This is the core of the project. The server exposes one MCP tool that validates env vars, formats the message, and calls the Telegram Bot API.

- [ ] **Step 1: Create src/server.ts with imports, constants, and tool registration**

Create `src/server.ts`:

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const TELEGRAM_API_BASE = "https://api.telegram.org";
const MAX_MESSAGE_LENGTH = 4096;

const server = new McpServer({
  name: "claude-telegram",
  version: "1.0.0",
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
    // Validate env vars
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

    // Format message
    const message = formatMessage(instance_title, workspace_path, summary);

    // Send to Telegram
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

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Telegram MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
```

- [ ] **Step 2: Build the project**

Run: `yarn build`
Expected: `dist/server.js` created, no TypeScript errors.

- [ ] **Step 3: Verify the server starts**

Run: `echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0.0"}}}' | timeout 3 node dist/server.js || true`
Expected: JSON response with server info printed to stdout, "Telegram MCP Server running on stdio" printed to stderr. The `timeout` will kill it after 3 seconds.

- [ ] **Step 4: Commit the server**

```bash
git add src/server.ts
git commit -m "feat: MCP server with send_telegram_notification tool"
```

---

### Task 3: README with setup instructions

**Files:**
- Create: `README.md`

- [ ] **Step 1: Create README.md**

```markdown
# Claude Code Telegram Notifications

Send Telegram notifications when Claude Code sessions complete.

## Setup

### 1. Create a Telegram bot

1. Message [@BotFather](https://t.me/BotFather) on Telegram
2. Send `/newbot` and follow the prompts
3. Copy the bot token (format: `123456:ABC-DEF...`)

### 2. Get your chat ID

- **For groups/channels:** Add the bot to the group, then visit:
  `https://api.telegram.org/bot<TOKEN>/getUpdates`
  Send a message in the group, then refresh — the `chat.id` field is your chat ID (usually a negative number for groups).
- **For personal notifications:** Send `/start` to your bot, then use the same `getUpdates` URL.

### 3. Install and build

```bash
git clone <repo-url> claude-telegram
cd claude-telegram
yarn install
yarn build
```

### 4. Configure environment

```bash
cp .env.example .env
# Edit .env with your bot token and chat ID
```

### 5. Register with Claude Code

Add to `~/.claude/settings.json` (global, works for all projects) or `.claude/settings.json` (per-project):

```json
{
  "hooks": {
    "Stop": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "prompt",
            "prompt": "Before stopping, summarize what was accomplished in this session and call the send_telegram_notification MCP tool with: summary (concise task summary), workspace_path (current working directory), and instance_title (a descriptive name for this Claude session based on what was worked on)."
          }
        ]
      }
    ]
  },
  "mcpServers": {
    "telegram": {
      "command": "node",
      "args": ["/absolute/path/to/claude-telegram/dist/server.js"],
      "env": {
        "TELEGRAM_BOT_TOKEN": "${TELEGRAM_BOT_TOKEN}",
        "TELEGRAM_CHAT_ID": "${TELEGRAM_CHAT_ID}"
      }
    }
  }
}
```

Replace `/absolute/path/to/claude-telegram` with the actual path to this repo on your machine.

Make sure `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set in your shell environment (or sourced from `.env` via your shell profile).

### 6. Done

Next time Claude Code finishes a session, you'll get a Telegram notification like:

```
✅ Task Complete: Implement user auth

📁 Workspace: /home/dev/my-project

📝 Summary:
Added JWT-based authentication with login and signup endpoints.
Created auth middleware for protected routes. All tests passing.
```
```

- [ ] **Step 2: Commit README**

```bash
git add README.md
git commit -m "docs: add README with setup instructions"
```

---

### Task 4: End-to-end smoke test

This task verifies the full flow by sending a real Telegram notification.

- [ ] **Step 1: Ensure .env is configured**

Run: `grep -q 'TELEGRAM_BOT_TOKEN' .env && grep -q 'TELEGRAM_CHAT_ID' .env && echo "Configured" || echo "Missing .env — copy from .env.example and fill in values"`
Expected: "Configured" (you must have already set up `.env` with real values).

- [ ] **Step 2: Source .env and send a test notification**

Run:
```bash
export $(grep -v '^#' .env | xargs) && echo '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"send_telegram_notification","arguments":{"summary":"Smoke test: notification system is working!","workspace_path":"/test/workspace","instance_title":"Integration Test"}}}' | timeout 15 node dist/server.js || true
```

Expected: A notification appears in your Telegram chat with the test message. The command output includes `{"sent":true}`.

- [ ] **Step 3: Verify error handling — missing env var**

Run:
```bash
TELEGRAM_BOT_TOKEN="" TELEGRAM_CHAT_ID="" echo '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"send_telegram_notification","arguments":{"summary":"test","workspace_path":"/test","instance_title":"Test"}}}' | timeout 5 node dist/server.js || true
```

Expected: Response includes `"sent":false` and `"error":"TELEGRAM_BOT_TOKEN not configured"`.

- [ ] **Step 4: Final commit — tag v1.0.0**

```bash
git add -A
git commit -m "chore: v1.0.0 release" --allow-empty
git tag v1.0.0
```
