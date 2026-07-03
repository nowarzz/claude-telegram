# Permission-Approval Notification Hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send a Telegram ping when Claude Code shows a tool/permission-approval dialog, by adding a `Notification` (`permission_prompt`) hook and teaching `notify` to branch on the hook payload.

**Architecture:** Extract the pure, testable logic (transcript parsing, message formatting, settings-transform) into a new `src/lib.ts`. `src/notify.ts` keeps only I/O orchestration (stdin, file reads/writes, `fetch`) and branches on `hook_event_name`: `permission_prompt` → 🔐 message, other notification → 🔔 message, otherwise → existing ✅ stop summary. `runSetup` is reduced to read → `ensureHooks()` → write, and registers both the `Stop` and `Notification` hooks idempotently.

**Tech Stack:** TypeScript (Node16/ESM), Node.js 20+, `@modelcontextprotocol/sdk`, zod, Node's built-in `node:test` runner, `tsx` (dev only) to run TS tests.

## Global Constraints

- **Do not break the existing `Stop`-hook flow.** The `✅ Task Complete` message for `Stop` events must be byte-identical in behavior to today (same title/summary extraction, same 4096 truncation).
- **Package manager is Yarn** (user preference). Use `yarn build`, `yarn test`, `yarn add -D`.
- **Module style is Node16 ESM.** All relative imports use the `.js` extension (e.g. `from "./lib.js"`), even though the source is `.ts`.
- **Hook command stays exactly:** `npx -y @nowarzz/claude-telegram@latest notify` (works today; left untouched — no npx/path surgery).
- **Hooks register at user scope:** `~/.claude/settings.json` (via `os.homedir()`).
- **Telegram hard limit:** 4096 chars per message (`MAX_MESSAGE_LENGTH`).
- **Out of scope:** Problem 1 (project-scope `.mcp.json` / local-scope `projects[cwd].mcpServers` credential resolution). Do **not** modify `resolveCredentials()`. It is a separate, queued spec.
- **Tests must not ship.** Exclude `**/*.test.ts` from the compiled `dist/`.

---

## File Structure

- **Create `src/lib.ts`** — pure, side-effect-free helpers (no `fs`/`fetch`/`process`). Fully unit-tested:
  - constants: `MAX_MESSAGE_LENGTH`
  - types: `TranscriptEntry`, `HookInput`, `ParsedTranscript`, `EnsureHooksResult`
  - `parseTranscript(raw)` → `{ instanceTitle, summary }`
  - `formatStopMessage(instanceTitle, workspace, summary)`
  - `formatPermissionMessage(workspace, message)`
  - `formatGenericNotificationMessage(workspace, message)`
  - `truncateForTelegram(text)`
  - `ensureHooks(settings)` → `{ settings, stopAdded, notificationAdded }`
- **Create `src/lib.test.ts`** — `node:test` unit tests for everything in `lib.ts`.
- **Modify `src/notify.ts`** —
  - Remove inline `TranscriptEntry` interface and inline transcript parsing (now in `lib.ts`).
  - Remove the `MAX_MESSAGE_LENGTH` const (now in `lib.ts`).
  - `readStdinJson()` returns `HookInput` (adds `hook_event_name`, `notification_type`, `message`).
  - Add `sendTelegram(token, chatId, text)` helper (holds the `fetch`).
  - Rewrite `runNotify()` to branch on the payload and call the formatters.
  - Rewrite `runSetup()` to `read → ensureHooks() → write`.
  - Update the `--help` text.
- **Modify `tsconfig.json`** — exclude test files from the build.
- **Modify `package.json`** — add `tsx` devDep, `test` script; bump `1.1.3 → 1.2.0`.
- **Modify `README.md`** — document permission-approval notifications.

---

### Task 1: Test infrastructure

Set up `node:test` + `tsx` so subsequent tasks can be TDD'd. No production logic yet.

**Files:**
- Modify: `package.json`
- Modify: `tsconfig.json:13-14`
- Create: `src/lib.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: a working `yarn test` command; `src/lib.ts` does not exist yet (the sanity test imports nothing from it).

- [ ] **Step 1: Add `tsx` dev dependency**

Run: `yarn add -D tsx`
Expected: `tsx` appears under `devDependencies` in `package.json`; `yarn.lock` updated.

- [ ] **Step 2: Add the `test` script to `package.json`**

In `package.json`, inside `"scripts"`, add (keep existing scripts):

```json
"test": "node --import tsx --test src/lib.test.ts"
```

- [ ] **Step 3: Exclude test files from the compiled build**

Replace the `exclude` line in `tsconfig.json`:

```json
"exclude": ["node_modules", "dist", "src/**/*.test.ts"]
```

- [ ] **Step 4: Create a sanity test**

Create `src/lib.test.ts`:

```ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("test harness", () => {
  it("runs", () => {
    assert.equal(1 + 1, 2);
  });
});
```

- [ ] **Step 5: Run the test to verify the harness works**

Run: `yarn test`
Expected: `✔ test harness > runs (…)`, exit code 0.

- [ ] **Step 6: Verify tests are excluded from the build**

Run: `yarn build && ls dist/`
Expected: `dist/` contains `notify.js` and `server.js` only — **no** `lib.test.js`.

- [ ] **Step 7: Commit**

```bash
git add package.json yarn.lock tsconfig.json src/lib.test.ts
git commit -m "chore: add node:test + tsx test infrastructure"
```

---

### Task 2: Extract `parseTranscript` into `src/lib.ts` (behavior-preserving)

Move the transcript-parsing logic out of `runNotify()` into a pure, tested function. The `Stop` message must behave identically.

**Files:**
- Create: `src/lib.ts`
- Modify: `src/notify.ts` (remove inline `TranscriptEntry` + parsing; import `parseTranscript`)
- Test: `src/lib.test.ts`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces:
  - `parseTranscript(raw: string): ParsedTranscript` where `ParsedTranscript = { instanceTitle: string; summary: string }`
  - `MAX_MESSAGE_LENGTH: number` (= 4096)
  - `TranscriptEntry` interface

- [ ] **Step 1: Write the failing tests for `parseTranscript`**

Replace the body of `src/lib.test.ts` with:

```ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTranscript, MAX_MESSAGE_LENGTH } from "./lib.js";

describe("parseTranscript", () => {
  it("uses ai-title for instanceTitle", () => {
    const raw = JSON.stringify({ type: "ai-title", aiTitle: "My Session" }) + "\n";
    assert.equal(parseTranscript(raw).instanceTitle, "My Session");
  });

  it("falls back to default title when no ai-title", () => {
    const raw = JSON.stringify({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: "done" }] },
    }) + "\n";
    assert.equal(parseTranscript(raw).instanceTitle, "Claude Code Session");
  });

  it("summary = last assistant text, truncated to 2000 chars", () => {
    const long = "x".repeat(2500);
    const raw = [
      JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "first" }] } }),
      JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: long }] } }),
    ].join("\n");
    assert.equal(parseTranscript(raw).summary, long.slice(0, 2000));
  });

  it("summary falls back to last-prompt when no assistant text", () => {
    const raw = JSON.stringify({ type: "last-prompt", lastPrompt: "do the thing" }) + "\n";
    assert.equal(parseTranscript(raw).summary, "do the thing");
  });

  it("summary falls back to default when transcript is empty", () => {
    assert.equal(parseTranscript("").summary, "Session completed.");
  });

  it("exposes MAX_MESSAGE_LENGTH as 4096", () => {
    assert.equal(MAX_MESSAGE_LENGTH, 4096);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `yarn test`
Expected: FAIL — `Cannot find module './lib.js'` (or `parseTranscript is not a function`).

- [ ] **Step 3: Create `src/lib.ts` with the constants, types, and `parseTranscript`**

Create `src/lib.ts`:

```ts
// Pure, side-effect-free helpers for claude-telegram. No fs/fetch/process.
// Fully unit-tested via src/lib.test.ts.

export const MAX_MESSAGE_LENGTH = 4096;

export interface TranscriptEntry {
  type: string;
  lastPrompt?: string;
  aiTitle?: string;
  message?: {
    role: string;
    content?: string | Array<{ type: string; text?: string }>;
  };
}

export interface ParsedTranscript {
  instanceTitle: string;
  summary: string;
}

/** Parse a Claude Code transcript (newline-delimited JSON) into title + summary. */
export function parseTranscript(raw: string): ParsedTranscript {
  const lines = raw
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line) as TranscriptEntry;
      } catch {
        return null;
      }
    })
    .filter(Boolean) as TranscriptEntry[];

  const titleEntry = lines.find((e) => e.type === "ai-title");
  const instanceTitle = titleEntry?.aiTitle || "Claude Code Session";

  const lastPromptEntry = lines.find((e) => e.type === "last-prompt");
  const userPrompt = lastPromptEntry?.lastPrompt || "";

  const assistantTexts: string[] = [];
  for (const entry of lines) {
    if (entry.type === "assistant" && entry.message?.content) {
      const content = entry.message.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === "text" && block.text) {
            assistantTexts.push(block.text);
          }
        }
      }
    }
  }
  const lastAssistantText = assistantTexts[assistantTexts.length - 1] || "";
  const summary = lastAssistantText.slice(0, 2000) || userPrompt || "Session completed.";

  return { instanceTitle, summary };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `yarn test`
Expected: all `parseTranscript` tests PASS.

- [ ] **Step 5: Refactor `runNotify()` in `src/notify.ts` to use `parseTranscript`**

In `src/notify.ts`:

(a) Add this import near the top (after the existing `os` import):

```ts
import { parseTranscript } from "./lib.js";
```

(b) **Delete** the `interface TranscriptEntry { ... }` block (it now lives in `lib.ts`).

(c) **Delete** the `const MAX_MESSAGE_LENGTH = 4096;` line near the top of the file (it now lives in `lib.ts`; `notify.ts` no longer references it after this step).

(d) In `runNotify()`, replace the inline parsing block (the `const lines = …` through `const summary = …` lines) with:

```ts
  const { instanceTitle, summary } = parseTranscript(transcript);
```

Leave the rest of `runNotify` (the `let message = …` message-build and `if (message.length > MAX_MESSAGE_LENGTH)` truncation and the `fetch`) **exactly as-is for now**. (The message-build and `sendTelegram` extraction happen in Task 3.)

> Note: after deleting the local `MAX_MESSAGE_LENGTH`, the `if (message.length > MAX_MESSAGE_LENGTH)` line in `runNotify` will reference an undefined name. Fix it in this step by importing the constant for the interim — add `MAX_MESSAGE_LENGTH` to the lib import:
> ```ts
> import { parseTranscript, MAX_MESSAGE_LENGTH } from "./lib.js";
> ```
> (Task 3 removes this interim usage when it extracts truncation.)

- [ ] **Step 6: Build and run a Stop-path smoke test (behavior unchanged)**

Run:
```bash
yarn build
cat > /tmp/ct-transcript.jsonl <<'EOF'
{"type":"ai-title","aiTitle":"Smoke Test"}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Did the thing."}]}}
EOF
echo '{"hook_event_name":"Stop","transcript_path":"/tmp/ct-transcript.jsonl","cwd":"/test/proj"}' | node dist/notify.js notify
```
Expected: exits 0; no `TELEGRAM_BOT_TOKEN ... must be set` error on stderr (credentials resolve from `~/.claude.json`); a `✅ Task Complete: Smoke Test` message is delivered to Telegram. The output is identical to before this task.

- [ ] **Step 7: Commit**

```bash
git add src/lib.ts src/lib.test.ts src/notify.ts
git commit -m "refactor: extract parseTranscript into testable lib module"
```

---

### Task 3: Message formatters + event branching + `sendTelegram` (core feature)

Add the three message formatters, truncate helper, extract `sendTelegram`, and branch `runNotify` on the hook payload. This is where permission/other-notification pings are born.

**Files:**
- Modify: `src/lib.ts` (add `HookInput`, formatters, `truncateForTelegram`)
- Modify: `src/notify.ts` (add `sendTelegram`, branch `runNotify`, widen `readStdinJson`)
- Test: `src/lib.test.ts`

**Interfaces:**
- Consumes: `parseTranscript`, `MAX_MESSAGE_LENGTH` from Task 2.
- Produces:
  - `HookInput` type
  - `formatStopMessage(instanceTitle: string, workspace: string, summary: string): string`
  - `formatPermissionMessage(workspace: string, message: string): string`
  - `formatGenericNotificationMessage(workspace: string, message: string): string`
  - `truncateForTelegram(text: string): string`

- [ ] **Step 1: Write the failing tests for the formatters and truncation**

Append to `src/lib.test.ts` (add these imports to the top import line, then the `describe` blocks):

Update the top import to:
```ts
import {
  parseTranscript,
  MAX_MESSAGE_LENGTH,
  formatStopMessage,
  formatPermissionMessage,
  formatGenericNotificationMessage,
  truncateForTelegram,
} from "./lib.js";
```

Append:

```ts
describe("formatters", () => {
  it("formatStopMessage includes marker, title, workspace, summary", () => {
    const t = formatStopMessage("Implement auth", "/home/dev/proj", "Added JWT login.");
    assert.match(t, /✅ Task Complete: Implement auth/);
    assert.match(t, /\/home\/dev\/proj/);
    assert.match(t, /Added JWT login\./);
  });

  it("formatPermissionMessage uses 🔐 and the payload message", () => {
    const t = formatPermissionMessage("/ws", "Claude needs your permission to use Bash");
    assert.match(t, /🔐 Permission needed/);
    assert.match(t, /Claude needs your permission to use Bash/);
    assert.match(t, /\/ws/);
  });

  it("formatPermissionMessage falls back when message is empty", () => {
    assert.match(formatPermissionMessage("/ws", ""), /Claude is waiting for your approval/);
  });

  it("formatGenericNotificationMessage uses 🔔 and the payload message", () => {
    const t = formatGenericNotificationMessage("/ws", "idle");
    assert.match(t, /🔔 Claude is waiting/);
    assert.match(t, /idle/);
  });

  it("formatGenericNotificationMessage falls back when message is empty", () => {
    assert.match(formatGenericNotificationMessage("/ws", ""), /Claude needs your attention/);
  });
});

describe("truncateForTelegram", () => {
  it("passes through text under the limit", () => {
    assert.equal(truncateForTelegram("hi"), "hi");
  });

  it("truncates overlong text to MAX_MESSAGE_LENGTH with a marker", () => {
    const long = "a".repeat(MAX_MESSAGE_LENGTH + 100);
    const out = truncateForTelegram(long);
    assert.equal(out.length, MAX_MESSAGE_LENGTH);
    assert.ok(out.endsWith("[truncated]"));
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `yarn test`
Expected: FAIL — the formatter functions are not exported from `./lib.js`.

- [ ] **Step 3: Implement the formatters and `truncateForTelegram` in `src/lib.ts`**

Append to `src/lib.ts`:

```ts
export interface HookInput {
  transcript_path?: string;
  cwd?: string;
  hook_event_name?: string; // "Stop" | "Notification" | ...
  notification_type?: string; // "permission_prompt" | "idle_prompt" | ...
  message?: string;
}

/** Truncate to Telegram's 4096-char limit, marking truncation. */
export function truncateForTelegram(text: string): string {
  if (text.length > MAX_MESSAGE_LENGTH) {
    return text.substring(0, MAX_MESSAGE_LENGTH - 12) + "\n[truncated]";
  }
  return text;
}

export function formatStopMessage(
  instanceTitle: string,
  workspace: string,
  summary: string
): string {
  return (
    `✅ Task Complete: ${instanceTitle}\n\n` +
    `📁 Workspace: ${workspace}\n\n` +
    `📝 Summary:\n${summary}`
  );
}

export function formatPermissionMessage(workspace: string, message: string): string {
  return (
    `🔐 Permission needed\n\n` +
    `📁 Workspace: ${workspace}\n\n` +
    `📝 ${message || "Claude is waiting for your approval"}`
  );
}

export function formatGenericNotificationMessage(
  workspace: string,
  message: string
): string {
  return (
    `🔔 Claude is waiting\n\n` +
    `📁 Workspace: ${workspace}\n\n` +
    `📝 ${message || "Claude needs your attention"}`
  );
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `yarn test`
Expected: all formatter + truncate tests PASS.

- [ ] **Step 5: Widen `readStdinJson()` in `src/notify.ts`**

Update the import line in `src/notify.ts` to bring in the new symbols and the type:

```ts
import {
  parseTranscript,
  formatStopMessage,
  formatPermissionMessage,
  formatGenericNotificationMessage,
  truncateForTelegram,
  type HookInput,
} from "./lib.js";
```

(Remove `MAX_MESSAGE_LENGTH` from this import — truncation now goes through `truncateForTelegram`.)

Change the `readStdinJson` signature and return type:

```ts
function readStdinJson(): Promise<HookInput> {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve({});
      }
    });
    setTimeout(() => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve({});
      }
    }, 3000);
  });
}
```

- [ ] **Step 6: Add the `sendTelegram` helper to `src/notify.ts`**

Add this function (near `runNotify`):

```ts
async function sendTelegram(
  token: string,
  chatId: string,
  text: string
): Promise<void> {
  try {
    const url = `${TELEGRAM_API_BASE}/bot${token}/sendMessage`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const body = await response.text();
      console.error(
        `claude-telegram: Telegram API error ${response.status}: ${body}`
      );
    }
  } catch (error) {
    console.error(
      `claude-telegram: Failed to send: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
```

- [ ] **Step 7: Rewrite `runNotify()` to branch on the payload**

Replace the entire body of `runNotify()` with:

```ts
async function runNotify(): Promise<void> {
  const input = await readStdinJson();
  const workspacePath = input.cwd || process.cwd();

  const creds = resolveCredentials(workspacePath);
  if (!creds) {
    console.error(
      "claude-telegram: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set (via env vars or MCP server config)"
    );
    process.exit(1);
  }

  let text: string;

  if (input.hook_event_name === "Notification") {
    // Permission-approval (or other) notifications carry their own message;
    // no transcript parsing needed.
    if (input.notification_type === "permission_prompt") {
      text = formatPermissionMessage(workspacePath, input.message ?? "");
    } else {
      text = formatGenericNotificationMessage(workspacePath, input.message ?? "");
    }
  } else {
    // Stop event (default).
    if (!input.transcript_path) {
      console.error("claude-telegram: No transcript_path in hook input");
      process.exit(1);
    }
    let transcript: string;
    try {
      transcript = readFileSync(input.transcript_path, "utf-8");
    } catch {
      console.error("claude-telegram: Could not read transcript file");
      process.exit(1);
    }
    const { instanceTitle, summary } = parseTranscript(transcript);
    text = formatStopMessage(instanceTitle, workspacePath, summary);
  }

  text = truncateForTelegram(text);
  await sendTelegram(creds.token, creds.chatId, text);
}
```

- [ ] **Step 8: Build and run both integration smokes**

Run:
```bash
yarn build

# Permission path → 🔐
echo '{"hook_event_name":"Notification","notification_type":"permission_prompt","cwd":"/test/proj","message":"Claude needs your permission to use Bash"}' | node dist/notify.js notify

# Stop path → ✅ (regression)
echo '{"hook_event_name":"Stop","transcript_path":"/tmp/ct-transcript.jsonl","cwd":"/test/proj"}' | node dist/notify.js notify
```
Expected: both exit 0 with no credential error. The first delivers a `🔐 Permission needed … Bash` message; the second delivers the same `✅ Task Complete: Smoke Test` message as before.

- [ ] **Step 9: Commit**

```bash
git add src/lib.ts src/lib.test.ts src/notify.ts
git commit -m "feat: notify on permission approval via Notification hook branching"
```

---

### Task 4: Register the `Notification` hook in `setup` via `ensureHooks`

Add a pure `ensureHooks(settings)` transform and reduce `runSetup` to read → transform → write. Both hooks are idempotent.

**Files:**
- Modify: `src/lib.ts` (add `ensureHooks`, `EnsureHooksResult`)
- Modify: `src/notify.ts` (`runSetup` rewrite)
- Test: `src/lib.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `ensureHooks(input: Record<string, unknown>): EnsureHooksResult` where `EnsureHooksResult = { settings: Record<string, unknown>; stopAdded: boolean; notificationAdded: boolean }`.

- [ ] **Step 1: Write the failing tests for `ensureHooks`**

Append to `src/lib.test.ts` (add `ensureHooks` to the import line first):

```ts
import {
  // ...existing imports...
  ensureHooks,
} from "./lib.js";
```

Append:

```ts
describe("ensureHooks", () => {
  it("adds Stop + Notification(permission_prompt) hooks to empty settings", () => {
    const { settings, stopAdded, notificationAdded } = ensureHooks({});
    assert.equal(stopAdded, true);
    assert.equal(notificationAdded, true);

    const hooks = settings.hooks as Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>;
    assert.ok(Array.isArray(hooks.Stop));
    assert.ok(Array.isArray(hooks.Notification));

    const notif = hooks.Notification[0];
    assert.equal(notif.matcher, "permission_prompt");
    assert.ok(notif.hooks[0].command.includes("claude-telegram"));
    assert.ok(notif.hooks[0].command.includes("notify"));

    const stop = hooks.Stop[0];
    assert.ok(stop.hooks[0].command.includes("notify"));
  });

  it("is idempotent — no duplicates on second run", () => {
    const first = ensureHooks({}).settings;
    const second = ensureHooks(first);
    const hooks = second.settings.hooks as Record<string, unknown[]>;
    assert.equal(hooks.Stop.length, 1);
    assert.equal(hooks.Notification.length, 1);
    assert.equal(second.stopAdded, false);
    assert.equal(second.notificationAdded, false);
  });

  it("removes old prompt-type Stop hooks referencing send_telegram_notification", () => {
    const input = {
      hooks: {
        Stop: [
          {
            matcher: "*",
            hooks: [{ type: "prompt", prompt: "call the send_telegram_notification tool" }],
          },
        ],
      },
    };
    const { settings } = ensureHooks(input);
    const stop = (settings.hooks as Record<string, unknown[]>).Stop as Array<{
      hooks: Array<{ prompt?: string; command?: string }>;
    }>;
    assert.equal(stop.length, 1);
    assert.equal(stop[0].hooks[0].prompt, undefined);
    assert.ok(stop[0].hooks[0].command?.includes("notify"));
  });

  it("preserves an existing non-telegram Notification hook", () => {
    const input = {
      hooks: {
        Notification: [
          { matcher: "idle_prompt", hooks: [{ type: "command", command: "echo idle" }] },
        ],
      },
    };
    const { settings } = ensureHooks(input);
    const notif = (settings.hooks as Record<string, unknown[]>).Notification;
    assert.equal(notif.length, 2);
  });

  it("does not mutate the input object", () => {
    const input: Record<string, unknown> = {};
    ensureHooks(input);
    assert.deepEqual(input, {});
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `yarn test`
Expected: FAIL — `ensureHooks` is not exported.

- [ ] **Step 3: Implement `ensureHooks` in `src/lib.ts`**

Append to `src/lib.ts`:

```ts
// ── Hook registration (settings.json transform) ─────────────────────────

const NOTIFY_COMMAND = "npx -y @nowarzz/claude-telegram@latest notify";

interface HookBlock {
  matcher?: string;
  hooks: Array<{ type: string; command: string; timeout?: number; prompt?: string }>;
}

export interface EnsureHooksResult {
  settings: Record<string, unknown>;
  stopAdded: boolean;
  notificationAdded: boolean;
}

function isOurNotifyBlock(entry: unknown, matcher?: string): boolean {
  if (typeof entry !== "object" || entry === null) return false;
  const e = entry as HookBlock;
  if (!Array.isArray(e.hooks)) return false;
  if (matcher !== undefined && e.matcher !== matcher) return false;
  return e.hooks.some(
    (h) =>
      typeof h?.command === "string" &&
      h.command.includes("claude-telegram") &&
      h.command.includes("notify")
  );
}

/**
 * Ensure claude-telegram's Stop + Notification(permission_prompt) hooks exist
 * idempotently. Removes old prompt-type Stop hooks from prior versions.
 * Pure: data in, data out. Does not mutate the input.
 */
export function ensureHooks(input: Record<string, unknown>): EnsureHooksResult {
  const settings: Record<string, unknown> = JSON.parse(JSON.stringify(input));
  const hooks = (settings.hooks ?? {}) as Record<string, unknown[]>;
  settings.hooks = hooks;

  // --- Stop hook ---
  if (!Array.isArray(hooks.Stop)) hooks.Stop = [];
  hooks.Stop = (hooks.Stop as unknown[]).filter((entry) => {
    if (typeof entry !== "object" || entry === null) return true;
    const e = entry as HookBlock;
    if (!Array.isArray(e.hooks)) return true;
    const isOldPrompt = e.hooks.some(
      (h) =>
        typeof h?.prompt === "string" &&
        h.prompt.includes("send_telegram_notification")
    );
    return !isOldPrompt;
  });

  let stopAdded = false;
  if (!(hooks.Stop as unknown[]).some((e) => isOurNotifyBlock(e))) {
    (hooks.Stop as HookBlock[]).push({
      matcher: "*",
      hooks: [{ type: "command", command: NOTIFY_COMMAND, timeout: 30 }],
    });
    stopAdded = true;
  }

  // --- Notification hook (permission_prompt) ---
  if (!Array.isArray(hooks.Notification)) hooks.Notification = [];
  let notificationAdded = false;
  if (!(hooks.Notification as unknown[]).some((e) => isOurNotifyBlock(e, "permission_prompt"))) {
    (hooks.Notification as HookBlock[]).push({
      matcher: "permission_prompt",
      hooks: [{ type: "command", command: NOTIFY_COMMAND, timeout: 30 }],
    });
    notificationAdded = true;
  }

  return { settings, stopAdded, notificationAdded };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `yarn test`
Expected: all `ensureHooks` tests PASS.

- [ ] **Step 5: Rewrite `runSetup()` in `src/notify.ts` to use `ensureHooks`**

Add `ensureHooks` to the lib import line in `src/notify.ts`:

```ts
import {
  parseTranscript,
  formatStopMessage,
  formatPermissionMessage,
  formatGenericNotificationMessage,
  truncateForTelegram,
  ensureHooks,
  type HookInput,
} from "./lib.js";
```

Replace the **entire** `runSetup()` function with:

```ts
function runSetup(): void {
  const settingsDir = join(homedir(), ".claude");
  const settingsPath = join(settingsDir, "settings.json");

  let settings: Record<string, unknown> = {};
  try {
    const raw = readFileSync(settingsPath, "utf-8");
    settings = JSON.parse(raw);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(
        "Error: Could not parse ~/.claude/settings.json. Please verify the file is valid JSON. Aborting setup."
      );
      process.exit(1);
    }
  }

  const { settings: next, stopAdded, notificationAdded } = ensureHooks(settings);

  try {
    mkdirSync(settingsDir, { recursive: true });
  } catch {
    // Directory may already exist
  }

  const tmpPath = join(settingsDir, ".settings.json.tmp");
  writeFileSync(tmpPath, JSON.stringify(next, null, 2) + "\n");
  renameSync(tmpPath, settingsPath);

  if (stopAdded || notificationAdded) {
    console.log("✅ claude-telegram hooks added to ~/.claude/settings.json");
    console.log("   Stop (task complete) + Notification (permission approval).");
  } else {
    console.log("✅ claude-telegram hooks already registered in ~/.claude/settings.json");
  }
}
```

- [ ] **Step 6: Build and verify `setup` writes both hooks (against a temp HOME)**

Run:
```bash
yarn build
tmpdir=$(mktemp -d)
mkdir -p "$tmpdir/.claude"
HOME="$tmpdir" node dist/notify.js setup
echo "--- settings.json ---"
cat "$tmpdir/.claude/settings.json"
echo "--- re-run (idempotency) ---"
HOME="$tmpdir" node dist/notify.js setup
HOME="$tmpdir" node -e "const s=require('$tmpdir/.claude/settings.json');console.log('Stop blocks:',s.hooks.Stop.length,'| Notification blocks:',s.hooks.Notification.length)"
rm -rf "$tmpdir"
```
Expected: first run prints "added"; the JSON contains a `Stop` block (matcher `*`) and a `Notification` block (matcher `permission_prompt`), each with the `npx -y @nowarzz/claude-telegram@latest notify` command; second run prints "already registered"; final line shows `Stop blocks: 1 | Notification blocks: 1`.

- [ ] **Step 7: Commit**

```bash
git add src/lib.ts src/lib.test.ts src/notify.ts
git commit -m "feat: register Notification(permission_prompt) hook in setup"
```

---

### Task 5: Docs, version bump, and live verification

Surface the new behavior in `--help` and README, bump the version, and confirm the hook fires for a real approval.

**Files:**
- Modify: `src/notify.ts` (`--help` text)
- Modify: `README.md`
- Modify: `package.json` (version)

- [ ] **Step 1: Update the `--help` text in `src/notify.ts`**

In the `if (arg === "--help" || arg === "-h")` block, replace the help string with:

```ts
  console.log(`
claude-telegram — Telegram notification MCP server for Claude Code

Usage:
  claude-telegram          Run as MCP server (stdio transport)
  claude-telegram setup    Add Stop + Notification hooks to ~/.claude/settings.json
  claude-telegram notify   Run by a hook to send a notification
  claude-telegram --help   Show this message

Notifications fire on:
  - Stop             session ends / Claude finishes a turn  (✅ Task Complete)
  - Notification     Claude needs tool/permission approval  (🔐 Permission needed)

Install:
  claude mcp add telegram -s user \\
    -e TELEGRAM_BOT_TOKEN=<token> \\
    -e TELEGRAM_CHAT_ID=<chat-id> \\
    -- npx -y @nowarzz/claude-telegram@latest

  npx -y @nowarzz/claude-telegram@latest setup
`);
```

- [ ] **Step 2: Update `README.md`**

(a) Replace line 3:

```md
Send Telegram notifications when a Claude Code session completes or needs your permission — automatically, via Stop and Notification hooks.
```

(b) Replace the "How It Works" flow block (lines 5–15) with:

```md
## How It Works

Two Claude Code hooks send messages to your Telegram chat, with no manual step:

```
Session ends (Stop hook)
  → Reads transcript, extracts title + summary → ✅ Task Complete

Claude needs tool/permission approval (Notification hook, permission_prompt)
  → Sends the approval request straight to you → 🔐 Permission needed
```
```

(c) In the entry-point table (around line 23), replace the `notify` row:

```md
| `@nowarzz/claude-telegram notify` | Called by the Stop / Notification hooks to send the notification |
```

(d) In "Step 4: Setup the Stop hook" (around line 56), rename the heading and update the body:

```md
### Step 4: Setup the hooks

```bash
npx -y @nowarzz/claude-telegram setup
```

This adds the Stop and Notification hooks to `~/.claude/settings.json`. It's idempotent — safe to run multiple times. It also cleans up old prompt-type hooks from previous versions.
```

(e) After the existing `✅ Task Complete` example block (around line 76), add:

```md
When Claude needs to approve a tool, you'll instead get:

```
🔐 Permission needed

📁 Workspace: /home/dev/my-project

📝 Claude needs your permission to use Bash
```
```

(f) In "What gets published" (around line 159–163), add the `lib.js` line:

````
```
dist/notify.js    CLI entry point (bin)
dist/server.js    MCP server
dist/lib.js       Pure helpers shared by notify (parsed by notify.js)
package.json      Package metadata
```
````

- [ ] **Step 3: Bump the version**

In `package.json`, change:

```json
"version": "1.1.3",
```

to:

```json
"version": "1.2.0",
```

- [ ] **Step 4: Full build + test**

Run: `yarn build && yarn test`
Expected: build succeeds with no TS errors; all tests pass; `dist/` contains `notify.js`, `server.js`, `lib.js` (and **no** `lib.test.js`).

- [ ] **Step 5: Live verification — confirm `permission_prompt` fires for a real approval**

Re-register the hooks against your real `~/.claude/settings.json` (idempotent):

```bash
node dist/notify.js setup
```

Then, in a real Claude Code session, trigger a tool use that requires approval (e.g. a Bash command not on the allowlist) and step away. Confirm a `🔐 Permission needed` message arrives on Telegram.

- If it arrives: done.
- If no message arrives for approval dialogs: the `permission_prompt` matcher did not fire in this Claude Code version. Change the matcher/event — in `src/lib.ts` `ensureHooks`, swap the `Notification` block's `"permission_prompt"` for the `PermissionRequest` event (move the block under a `PermissionRequest` key instead of `Notification`). Rebuild, re-run `setup`, and re-test. (One-line swap; documented fallback in the spec.)

- [ ] **Step 6: Commit**

```bash
git add src/notify.ts README.md package.json
git commit -m "docs: document permission notifications and bump to 1.2.0"
```

---

## Self-Review (completed during authoring)

**Spec coverage:**
- §1 New hook block → Task 4 (`ensureHooks` writes the `Notification`/`permission_prompt` block).
- §2 `notify` event detection + formatting → Task 3 (`HookInput`, formatters, branching, `sendTelegram`).
- §3 `setup` registration → Task 4 (`runSetup` uses `ensureHooks`).
- §4 Edge cases (no double-ping, frequency, creds) → enforced by branching logic + unchanged `resolveCredentials`.
- §5 Verification & testing → Task 1 (harness), Tasks 2–4 (unit tests), Task 5 (live `permission_prompt` check + fallback).

**Placeholder scan:** none — every code step shows full code; every command shows expected output.

**Type consistency:** `HookInput`, `ParsedTranscript`, `EnsureHooksResult`, `formatStopMessage`/`formatPermissionMessage`/`formatGenericNotificationMessage`, `truncateForTelegram`, `parseTranscript`, `ensureHooks`, `sendTelegram` — names and signatures are identical across the tasks that define and consume them.

**Out of scope honored:** `resolveCredentials()` is never modified; no `.mcp.json` / `projects[cwd]` work (Problem 1, next spec).
