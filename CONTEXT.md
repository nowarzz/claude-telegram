# Project Context

**Current Task:** Problem 1 (multi-scope credential resolution) implemented on `feat/credential-scope-resolution` (`b37411d`, 6 commits over `main`), merge-ready, awaiting your merge/PR decision. Permission-approval hook (earlier this session) is merged to `main` and published as `@nowarzz/claude-telegram@1.3.0`.

**Key Decisions:**
- Problem 1: `resolveCredentials()` (now in `src/credentials.ts`) reads user/project/local MCP scopes — project via `<ws>/.mcp.json`, local via `~/.claude.json` → `projects[cwd].mcpServers` — used by both `notify.ts` and `server.ts`. Pure `findTelegramCreds` (command-content matching) + `interpolateEnv` in `src/lib.ts`. User scope unchanged (additive). 35/35 tests.
- Earlier: `Notification` (`permission_prompt`) hook ships 🔐 pings on tool approvals; `notify` branches on `hook_event_name`; pure logic in `src/lib.ts`; `setup` registers both hooks idempotently.

**Next Steps:**
- Decide: merge `feat/credential-scope-resolution` → `main` (and publish a new version), or keep/PR.
- Live-verify: `permission_prompt` fires for a real approval (fallback `PermissionRequest`); install hook via `claude-telegram setup`; confirm project/local-scope creds resolve end-to-end.
- Scratch ledger: `.superpowers/sdd/progress.md` (gitignored).
