# npm Distribution for Claude Telegram

**Date:** 2026-06-05
**Status:** Approved

## Problem

v1.0.0 requires users to git clone, build, and manually edit `settings.json`. Other MCP servers install with a single `claude mcp add` command. We need the same experience.

## Approach

Publish as an npm package with pre-built JS. Users install via `claude mcp add` (one-liner). A `setup` CLI command configures the Stop hook. The MCP server also registers a prompt for discoverability.

## What Changes

The server code (`src/server.ts`) does not change. Changes are packaging and distribution only.

| Aspect | v1.0.0 | v1.1.0 |
|---|---|---|
| Install | git clone + yarn build | `claude mcp add telegram ...` |
| Config | Manual settings.json edit | `-e` flags + `setup` command |
| Runtime | `node /path/to/dist/server.js` | `npx -y claude-telegram` |
| Updates | git pull + yarn build | npm update |

## Package Configuration

### package.json additions

- `bin.claude-telegram`: `"dist/server.js"` — registers as CLI command for npx
- `files`: `["dist/"]` — only compiled JS published
- `prepublishOnly`: `"yarn build"` — ensures dist/ is fresh on publish
- `keywords`: `["claude", "claude-code", "mcp", "telegram", "notifications"]`
- Version bumps to `1.1.0`

### .npmignore

Excludes source, docs, config files. Only `dist/` and `package.json` are published.

## New Files

### src/setup.ts — Setup CLI command

A separate entry point (`dist/setup.js`) that:

1. Reads `~/.claude/settings.json` (creates if missing)
2. Adds the Stop hook to the `hooks.Stop` array:
   ```json
   {
     "matcher": "*",
     "hooks": [
       {
             "type": "prompt",
             "prompt": "Before stopping, summarize what was accomplished in this session and call the send_telegram_notification MCP tool with: summary (concise task summary), workspace_path (current working directory), and instance_title (a descriptive name for this Claude session based on what was worked on)."
           }
     ]
   }
   ```
3. Preserves existing hooks (merges, doesn't overwrite)
4. Prints confirmation or error

Run via: `npx -y claude-telegram setup`

### package.json bin field

Single entry point with argv-based dispatch:

```json
{
  "bin": {
    "claude-telegram": "dist/server.js"
  }
}
```

`dist/server.js` checks `process.argv[2]`:
- No args → run MCP server (stdio)
- `setup` → run hook setup
- `--help` → print usage

This avoids a separate `setup.js` file — both MCP server and setup logic live in `src/server.ts`, dispatched by argv.

### MCP Prompt Registration

The MCP server registers a `notify_summary` prompt:

```typescript
server.registerPrompt(
  "notify_summary",
  {
    title: "Notify via Telegram",
    description: "Send a summary notification to Telegram about what was accomplished",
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
```

This makes the notification capability discoverable via MCP protocol — Claude can see it as an available prompt.

## User Install Flow

### 1. Create Telegram bot (one-time)

Get bot token from @BotFather, get chat ID from `/getUpdates`.

### 2. Add MCP server

```bash
claude mcp add telegram -s user \
  -e TELEGRAM_BOT_TOKEN=123456:ABC-DEF \
  -e TELEGRAM_CHAT_ID=-1001234567890 \
  -- npx -y claude-telegram
```

### 3. Setup Stop hook

```bash
npx -y claude-telegram setup
```

### 4. Done

Notifications fire automatically on session stop.

## Publishing

```bash
yarn build
npm publish
```

The `prepublishOnly` script handles the build step. Only `dist/` is included in the tarball.

## Out of Scope

- Auto-publishing via CI
- GitHub Actions release workflow
- npm provenance/signing
- Semantic versioning automation
