# Telegram Notification for Claude Code

**Date:** 2026-06-04
**Status:** Approved

## Problem

When running multiple Claude Code instances across different workspaces, users have no way to know when a task finishes without checking each terminal. We need a lightweight notification system that pushes a summary to Telegram when Claude Code completes a task.

## Approach

Stop-hook prompt + MCP server. A Stop hook (type: `prompt`) instructs Claude to summarize the session and call the MCP tool. The MCP server (Node.js/TypeScript) delivers the notification via the Telegram Bot API.

## Architecture

```
Claude Code Session
  → Stop hook fires (prompt type)
  → Claude summarizes and calls send_telegram_notification MCP tool
  → MCP server calls Telegram Bot API
  → Notification delivered to Telegram chat
```

## Project Structure

```
claude-telegram/
├── .env                    # TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
├── .env.example            # Template for users
├── package.json
├── tsconfig.json
├── src/
│   └── server.ts           # MCP server
├── dist/                   # Compiled output (gitignored)
└── README.md
```

## Configuration

### Environment Variables

| Variable | Required | Description |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | yes | Bot token from BotFather |
| `TELEGRAM_CHAT_ID` | yes | Target chat/channel ID |

Stored in `.env` at project root or injected via shell environment.

### Claude Code Settings

Users add to `~/.claude/settings.json` (global) or `.claude/settings.json` (per-project):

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

## MCP Tool: `send_telegram_notification`

### Parameters

| Parameter | Type | Required | Description |
|---|---|---|---|
| `summary` | string | yes | What Claude accomplished |
| `workspace_path` | string | yes | Project directory path |
| `instance_title` | string | yes | Descriptive session name |

### Message Format

```
✅ Task Complete: {instance_title}

📁 Workspace: {workspace_path}

📝 Summary:
{summary}
```

Plain text with emoji. No HTML or Markdown formatting.

### Error Handling

- Missing env vars → return `{ sent: false, error: "..." }` immediately
- Telegram API error → return `{ sent: false, error: "...", statusCode: N }`
- Network timeout → 10s timeout, return error
- Message too long → truncate to 4096 chars with `[truncated]` suffix
- Tool never throws — always returns a structured result

### Success Response

```json
{ "sent": true }
```

### Error Response

```json
{ "sent": false, "error": "TELEGRAM_BOT_TOKEN not configured" }
```

## Setup Flow

1. Create Telegram bot via BotFather → get token
2. Get chat_id (add bot to group, or use `/getUpdates` API)
3. Clone repo → `yarn install` → `yarn build`
4. Create `.env` from `.env.example`
5. Add MCP server + hook config to Claude Code settings
6. Done — notifications fire on session stop

## Out of Scope

- Receiving messages from Telegram (bot is send-only)
- Multiple chat targets
- Message formatting beyond plain text
- Automated tests for v1
