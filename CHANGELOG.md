# Changelog

All notable changes to [@nowarzz/claude-telegram](https://www.npmjs.com/package/@nowarzz/claude-telegram) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

The next release will be **1.4.0** — on publish, rename this section to `## [1.4.0] - YYYY-MM-DD`.

### Added
- **AskUserQuestion notifications**: a `PreToolUse` hook (matcher `AskUserQuestion`) sends a `❓ Claude is asking` message containing the question text. Fixes the case where Claude pauses mid-turn to ask a question — previously no `Stop` or permission event fired, so no ping was sent.
- **Multi-scope credential resolution**: Telegram credentials now resolve at project scope (`<workspace>/.mcp.json`) and local scope (`~/.claude.json` → `projects[cwd].mcpServers`), not just user scope. Applies to both the notify hook and the MCP server tool. Matching is by command content, so it works regardless of the server's key name.
- **Version footer**: every notification message ends with `📦 claude-telegram v<version>` so you can see which version produced it.

## [1.3.0] - 2026-07-03

### Added
- **Permission-approval notifications**: a `Notification` hook (matcher `permission_prompt`) sends `🔐 Permission needed` when Claude waits for tool/permission approval.
- Idempotent `setup` command that registers the hooks and removes old prompt-type hooks from previous versions.

### Changed
- Switched the `Stop` hook to command-type, reading the session transcript to build `✅ Task Complete` summaries (replaces the old prompt-type hook).
- Extracted pure, unit-tested logic into `src/lib.ts` (transcript parsing, message formatters, `ensureHooks`).

### Added (internal)
- `node:test` + `tsx` test infrastructure.

## [1.1.3] - 2026-06-06

### Fixed
- Reverted the `bin` field to a string so npm creates the correct command symlink.

### Added
- `CONTRIBUTING.md` with development and PR guidelines.

## [1.1.2] - 2026-06-06

### Changed
- Scoped the package to `@nowarzz/claude-telegram`.

### Added
- Credential fallback: when the hook process lacks `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` env vars, read them from the MCP server config.

## [1.1.1] - 2026-06-05

### Fixed
- Atomic settings write and JSON parse error handling in `setup`.
- `setup` removes old prompt-type hooks and prevents duplicate registration.
- Split the CLI entry point from the MCP server to avoid import errors when the hook runs.

## [1.1.0] - 2026-06-05

### Added
- CLI argv dispatch: `setup` (register hooks), `notify` (send a notification), `--help`.
- Command-type `Stop` hook with transcript-based notifications.
- MCP prompt registration (`notify_summary`).
- npm publishing setup (`.npmignore`, package metadata).

## [1.0.0] - 2026-06-04

### Added
- Initial release: MCP server exposing the `send_telegram_notification` tool.
- Telegram Bot API integration for sending notifications to a configured chat.

