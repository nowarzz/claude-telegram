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
