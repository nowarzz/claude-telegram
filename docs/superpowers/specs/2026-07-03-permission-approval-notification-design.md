# Permission-Approval Notification Hook — Design

- **Date:** 2026-07-03
- **Status:** Draft (awaiting user review)
- **Scope:** Focused — permission/tool-approval coverage only.
- **Pending (queued for next spec):** Project-scope / local-scope credential resolution ("Problem 1").

## Problem

The notifier fires on `Stop` (every turn-end), but **not** when Claude Code is waiting for the user to approve a tool/permission. That approval wait is a separate `Notification` event (matcher `permission_prompt`) for which there is no hook today. So when the user steps away and Claude needs approval (e.g. to run a command), no Telegram ping is sent — Claude sits idle and the user never knows.

Per official Claude Code docs, the `Notification` hook fires with `notification_type: "permission_prompt"` when Claude needs permission to use a tool. Its stdin payload includes `session_id`, `transcript_path`, `cwd`, `hook_event_name: "Notification"`, `message`, and `notification_type`.

## Goal

Send a Telegram notification whenever Claude Code shows a permission/tool-approval dialog, **without changing the existing `Stop`-hook flow** ("be careful not to break existing working flow").

## Non-goals

- Project-scope / local-scope credential resolution (Problem 1 — separate spec).
- Reliability changes to the `npx` invocation — the current flow works and is left untouched.

## Current architecture (context)

- `src/notify.ts` is the CLI entry (bin). `argv[2]` dispatches: no-arg → MCP server; `setup` → writes hooks to `~/.claude/settings.json`; `notify` → reads stdin, resolves creds, parses transcript, sends Telegram.
- `runNotify()` currently assumes a `Stop` event: reads `transcript_path` / `cwd`, builds a `✅ Task Complete` summary from the last assistant message, sends via `resolveCredentials()` + the Telegram Bot API.
- `runSetup()` registers the `Stop` hook (idempotent; removes old prompt-type hooks).
- Credentials: `resolveCredentials()` reads env, then `~/.claude.json` (top-level `mcpServers.telegram.env`), `~/.claude/settings.json`, `<workspace>/.claude/settings*.json`. Works at user scope.

## Design

### 1. New hook block (user scope)

`runSetup()` will also register, in `~/.claude/settings.json`:

```json
"Notification": [
  {
    "matcher": "permission_prompt",
    "hooks": [
      { "type": "command", "command": "npx -y @nowarzz/claude-telegram@latest notify", "timeout": 30 }
    ]
  }
]
```

Identical command to the `Stop` hook. `notify` tells the events apart from the payload.

### 2. `notify` event detection + formatting (`src/notify.ts`)

Extend the stdin type:

```ts
interface HookInput {
  transcript_path?: string;
  cwd?: string;
  hook_event_name?: string;     // "Stop" | "Notification" | ...
  notification_type?: string;   // "permission_prompt" | "idle_prompt" | ...
  message?: string;             // e.g. "Claude needs your permission to use Bash"
}
```

In `runNotify()`, after resolving credentials, branch on the payload so every event type is labeled correctly:

- **Permission event** — `hook_event_name === "Notification"` **and** `notification_type === "permission_prompt"`:
  - text = `🔐 Permission needed\n\n📁 Workspace: <cwd>\n\n📝 <message || "Claude is waiting for your approval">`
  - No transcript parsing needed; the payload `message` already describes what Claude wants.
- **Other Notification** — `hook_event_name === "Notification"` with any other `notification_type` (defensive; not registered today):
  - text = `🔔 Claude is waiting\n\n📁 Workspace: <cwd>\n\n📝 <message || "Claude needs your attention">`
- **Stop event** (default — `hook_event_name === "Stop"`, or absent for backward compat with older payloads): unchanged — `✅ Task Complete` + transcript summary.

This guarantees a `Notification` event is never mislabeled as a completion, even if more notification types are registered later.

Extract the Telegram POST into a small `sendTelegram(token, chatId, text)` helper so both branches share it (the existing send block moves into the helper; reduces duplication).

### 3. `setup` registration (`src/notify.ts::runSetup`)

After the existing Stop-hook logic, idempotently ensure a `Notification` → `permission_prompt` block exists:

```ts
if (!Array.isArray(hooks.Notification)) hooks.Notification = [];
const hasPermissionHook = hooks.Notification.some(
  (e) =>
    typeof e === "object" && e !== null &&
    Array.isArray((e as any).hooks) &&
    (e as any).hooks.some(
      (h: any) =>
        typeof h?.command === "string" &&
        h.command.includes("claude-telegram") &&
        h.command.includes("notify")
    )
);
if (!hasPermissionHook) {
  hooks.Notification.push({
    matcher: "permission_prompt",
    hooks: [
      { type: "command", command: "npx -y @nowarzz/claude-telegram@latest notify", timeout: 30 },
    ],
  });
}
```

Other `Notification` hooks the user may have are left untouched. Re-running `setup` never duplicates.

### 4. Edge cases

- **No double-ping with Stop** — permission is mid-turn; Stop is turn-end. They never co-fire for the same pause.
- **Frequency** — one ping per approval dialog (fires when the dialog appears; user action dismisses it). Not a loop.
- **Credentials** — same `resolveCredentials()`. Works at user scope (current setup). Project/local scope is the separate Problem 1 spec.

### 5. Verification & testing

- **Live trigger check (critical):** confirm `permission_prompt` actually fires for tool-approval dialogs in this Claude Code version. If it does not, swap to the `PermissionRequest` event with the same command — one-line change.
- **Integration test:** pipe a Notification payload and assert the permission message is sent:
  ```bash
  echo '{"hook_event_name":"Notification","notification_type":"permission_prompt","cwd":"/test/proj","message":"Claude needs your permission to use Bash"}' \
    | node dist/notify.js notify
  ```
  Expect a Telegram message `🔐 Permission needed … Bash`. (Credentials resolve from user-scope config.)
- **Regression:** pipe a Stop-style payload and confirm the `✅ Task Complete` path is unchanged.

## Risks

- If `permission_prompt` does not fire as documented, fall back to the `PermissionRequest` event (mitigated by the verification step).
- Message content depends on Claude Code's `message` field wording; we surface it verbatim, so it stays accurate as wording evolves.

## Pending tasks (queued for next spec)

- **Problem 1 — project/local-scope credentials.** `resolveCredentials()` does not read project-scope (`<workspace>/.mcp.json`) or local-scope (`~/.claude.json` → `projects[cwd].mcpServers`) MCP configs, so notifications fail when the MCP server is registered at those scopes. This is intentionally deferred to its own spec so the permission-approval hook can ship independently. **This is the next work item.**
