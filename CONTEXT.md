# Project Context

**Current Task:** Shipped permission-approval Telegram notifications — `@nowarzz/claude-telegram@1.3.0` published to npm (verified: tarball contains `dist/lib.js` + `permission_prompt` branch). Branch `feat/permission-notification-hook` kept as-is (not yet merged to main).

**Key Decisions:**
- Added `Notification` hook (matcher `permission_prompt`) → 🔐 ping when Claude waits for tool approval; `notify` branches on `hook_event_name` (permission 🔐 / other-notification 🔔 / stop ✅).
- Extracted pure logic into `src/lib.ts` (parseTranscript, formatters, ensureHooks); `notify.ts` is I/O only; `setup` idempotently registers both Stop + Notification hooks at user scope.
- `resolveCredentials()` deliberately untouched — Problem 1 deferred to a separate spec.

**Next Steps:**
- Write the Problem 1 spec: `resolveCredentials()` should also read project-scope (`.mcp.json`) + local-scope (`~/.claude.json` → `projects[cwd].mcpServers`) MCP configs.
- Live-verify `permission_prompt` fires for a real approval (fallback: `PermissionRequest`); install the hook to the real `~/.claude/settings.json` via `claude-telegram setup`.
- Decide whether to merge `feat/permission-notification-hook` into `main`.
