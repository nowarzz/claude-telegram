# Project Context

**Current Task:** `@nowarzz/claude-telegram@1.4.0` published. All session work shipped: Stop (✅), Notification/`permission_prompt` (🔐), PreToolUse/`AskUserQuestion` (❓) notifications, multi-scope credential resolution (Problem 1), and a version footer on every message. `main` tagged `v1.4.0`; `CHANGELOG.md` up to date. 43/43 tests, build clean.

**Key Decisions:**
- Notifications fire on Stop / Notification(permission_prompt) / PreToolUse(AskUserQuestion); `notify` branches on `hook_event_name`; pure logic in `src/lib.ts`; `setup` registers all three hooks idempotently.
- AskUserQuestion was the original Problem 2 (mid-turn question pauses fired no hook) — fixed via the PreToolUse hook.
- Multi-scope creds: `resolveCredentials` (`src/credentials.ts`) reads user/project(`<ws>/.mcp.json`)/local(`~/.claude.json` → `projects[cwd]`) scopes, used by `notify.ts` + `server.ts`.

**Next Steps:**
- Install hooks: `claude-telegram setup`; restart Claude Code sessions (hooks load at startup).
- Live-verify: 🔐 on tool approvals, ❓ on AskUserQuestion, ✅ on turn-end; project/local-scope creds resolve.
- Future releases: add entries under `## [Unreleased]` in `CHANGELOG.md`, then date + tag on publish.
- Scratch ledger: `.superpowers/sdd/progress.md` (gitignored).
