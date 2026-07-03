# Project Context

**Current Task:** All session work merged to `main` (`a6a5b37`): Stop (✅), Notification/`permission_prompt` (🔐), PreToolUse/`AskUserQuestion` (❓) notifications, plus multi-scope credential resolution (Problem 1). Version bumped to `1.4.0`; awaiting `npm publish` + hook install + session restart. 41/41 tests, build clean.

**Key Decisions:**
- Notifications fire on Stop / Notification(permission_prompt) / PreToolUse(AskUserQuestion); `notify` branches on `hook_event_name`; pure logic in `src/lib.ts`; `setup` registers all three hooks idempotently.
- AskUserQuestion was the original Problem 2 (mid-turn question pauses fired no hook) — fixed via the PreToolUse hook.
- Multi-scope creds: `resolveCredentials` (`src/credentials.ts`) reads user/project(`<ws>/.mcp.json`)/local(`~/.claude.json` → `projects[cwd]`) scopes, used by `notify.ts` + `server.ts`; user scope unchanged.

**Next Steps:**
- Publish 1.4.0: `npm publish` as `nowarzz` (agent shell has no npm token).
- Install hooks: `claude-telegram setup`; restart Claude Code sessions (hooks load at startup).
- Live-verify: 🔐 on tool approvals, ❓ on AskUserQuestion, ✅ on turn-end; project/local-scope creds resolve.
- Scratch ledger: `.superpowers/sdd/progress.md` (gitignored).
