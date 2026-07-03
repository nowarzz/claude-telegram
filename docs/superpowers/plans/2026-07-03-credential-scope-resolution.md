# Multi-Scope Credential Resolution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Telegram credential resolution find `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` at user, project, and local MCP scopes — for both the `notify` hook and the MCP server tool.

**Architecture:** Add pure, unit-tested helpers to `src/lib.ts` (`interpolateEnv`, `findTelegramCreds` — matches by command content). Move file-reading resolution into a new shared `src/credentials.ts` (`resolveCredentials`), reading scopes in precedence order. `src/notify.ts` imports it (replacing its inline copy); `src/server.ts` calls it inside the tool handler instead of `process.env`-only.

**Tech Stack:** TypeScript (Node16/ESM), Node.js 20+, Node built-in `node:test` + `tsx`.

## Global Constraints

- **All additive — the existing user-scope flow must keep working byte-for-byte.** Same precedence for env, same user-scope files, same behavior when creds are found.
- Package manager is **Yarn** (`yarn build`, `yarn test`, `yarn add`).
- Module style is Node16 ESM; relative imports use the `.js` extension (e.g. `from "./lib.js"`).
- Test harness already exists: `yarn test` runs `node --import tsx --test src/lib.test.ts`. `*.test.ts` is excluded from the build.
- **Do not change** the hook command, hook events, or message formatting.
- `${VAR}` interpolation is defensive only (recommended setup uses literal values).
- **Out of scope:** OS keychain or other credential sources; caching across processes.

---

## File Structure

- **Modify `src/lib.ts`** — add pure helpers (no `fs`/`process`):
  - `interpolateEnv(value, env): string`
  - `findTelegramCreds(mcpServers, env): { token, chatId } | null`
- **Modify `src/lib.test.ts`** — unit tests for the two new helpers.
- **Create `src/credentials.ts`** — `resolveCredentials(workspacePath?): { token, chatId } | null` (reads files, uses `findTelegramCreds`). Imports only `fs`/`path`/`os` + `./lib.js`. No top-level side effects (safe to import from `server.ts`).
- **Modify `src/notify.ts`** — delete the inline `resolveCredentials` function; add `import { resolveCredentials } from "./credentials.js"`.
- **Modify `src/server.ts`** — replace module-level `process.env` reads with `resolveCredentials(...)` inside the tool handler.

---

### Task 1: Pure credential helpers in `src/lib.ts`

**Files:**
- Modify: `src/lib.ts`
- Test: `src/lib.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `interpolateEnv(value: string, env: Record<string, string | undefined>): string`
  - `findTelegramCreds(mcpServers: unknown, env: Record<string, string | undefined>): { token: string; chatId: string } | null`

- [ ] **Step 1: Write the failing tests**

Append to `src/lib.test.ts`. First extend the top import to include the two new functions:

```ts
import {
  // ...existing imports...
  interpolateEnv,
  findTelegramCreds,
} from "./lib.js";
```

Then append these `describe` blocks:

```ts
describe("interpolateEnv", () => {
  it("passes through a literal with no vars", () => {
    assert.equal(interpolateEnv("abc:123", {}), "abc:123");
  });

  it("substitutes ${VAR}", () => {
    assert.equal(interpolateEnv("bot-${VAR}", { VAR: "x" }), "bot-x");
  });

  it("substitutes $VAR (unbraced)", () => {
    assert.equal(interpolateEnv("$VAR-end", { VAR: "y" }), "y-end");
  });

  it("unknown var -> empty string", () => {
    assert.equal(interpolateEnv("a${MISSING}b", {}), "ab");
  });
});

describe("findTelegramCreds", () => {
  it("returns null for non-object input", () => {
    assert.equal(findTelegramCreds(null, {}), null);
    assert.equal(findTelegramCreds(undefined, {}), null);
    assert.equal(findTelegramCreds("nope", {}), null);
  });

  it("finds creds by command + args content (npx @nowarzz/claude-telegram)", () => {
    const servers = {
      telegram: {
        command: "npx",
        args: ["-y", "@nowarzz/claude-telegram@latest"],
        env: { TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_CHAT_ID: "chat" },
      },
    };
    assert.deepEqual(findTelegramCreds(servers, {}), { token: "tok", chatId: "chat" });
  });

  it("is key-name-agnostic: finds under any key when command matches", () => {
    const servers = {
      mybot: {
        command: "node",
        args: ["/abs/claude-telegram/dist/server.js"],
        env: { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "c" },
      },
    };
    assert.deepEqual(findTelegramCreds(servers, {}), { token: "t", chatId: "c" });
  });

  it("does NOT match a server whose command lacks 'claude-telegram', even if key is 'telegram'", () => {
    const servers = {
      telegram: { command: "node", args: ["other-package"], env: { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "c" } },
    };
    assert.equal(findTelegramCreds(servers, {}), null);
  });

  it("among several servers, picks the claude-telegram one", () => {
    const servers = {
      other: { command: "npx", args: ["unrelated"], env: { TELEGRAM_BOT_TOKEN: "nope", TELEGRAM_CHAT_ID: "nope" } },
      tg: {
        command: "npx",
        args: ["@nowarzz/claude-telegram@latest"],
        env: { TELEGRAM_BOT_TOKEN: "yes-tok", TELEGRAM_CHAT_ID: "yes-chat" },
      },
    };
    assert.deepEqual(findTelegramCreds(servers, {}), { token: "yes-tok", chatId: "yes-chat" });
  });

  it("skips a matching server missing one cred, returns null if none have both", () => {
    const servers = {
      tg: { command: "claude-telegram", args: [], env: { TELEGRAM_BOT_TOKEN: "only-token" } },
    };
    assert.equal(findTelegramCreds(servers, {}), null);
  });

  it("interpolates ${VAR} in the resolved creds", () => {
    const servers = {
      tg: {
        command: "npx",
        args: ["@nowarzz/claude-telegram@latest"],
        env: { TELEGRAM_BOT_TOKEN: "${BOT}", TELEGRAM_CHAT_ID: "$CHAT" },
      },
    };
    assert.deepEqual(findTelegramCreds(servers, { BOT: "b", CHAT: "ch" }), { token: "b", chatId: "ch" });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `yarn test`
Expected: FAIL — `interpolateEnv` / `findTelegramCreds` are not exported from `./lib.js`.

- [ ] **Step 3: Implement the helpers in `src/lib.ts`**

Append to `src/lib.ts`:

```ts
// ── Credential resolution helpers (pure) ───────────────────────────────

/** Interpolate ${VAR} / $VAR references against env. Unknown vars -> "". */
export function interpolateEnv(
  value: string,
  env: Record<string, string | undefined>
): string {
  return value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (_match, braced: string | undefined, plain: string | undefined) => {
      const name = braced ?? plain;
      return env[name] ?? "";
    }
  );
}

/**
 * Given a parsed `mcpServers` object, find the claude-telegram server's creds.
 * Matches by COMMAND CONTENT (command + space-joined args contains
 * "claude-telegram"), so it is agnostic to the server's key name. Returns
 * interpolated creds, or null. Pure: data in, data out.
 */
export function findTelegramCreds(
  mcpServers: unknown,
  env: Record<string, string | undefined>
): { token: string; chatId: string } | null {
  if (typeof mcpServers !== "object" || mcpServers === null) return null;
  for (const entry of Object.values(mcpServers as Record<string, unknown>)) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as {
      command?: unknown;
      args?: unknown;
      env?: Record<string, string>;
    };
    const cmd = typeof e.command === "string" ? e.command : "";
    const argsStr = Array.isArray(e.args) ? e.args.join(" ") : "";
    if (!`${cmd} ${argsStr}`.includes("claude-telegram")) continue;
    const serverEnv = e.env ?? {};
    const token = serverEnv.TELEGRAM_BOT_TOKEN;
    const chatId = serverEnv.TELEGRAM_CHAT_ID;
    if (token && chatId) {
      return {
        token: interpolateEnv(token, env),
        chatId: interpolateEnv(chatId, env),
      };
    }
  }
  return null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `yarn test`
Expected: all tests PASS (existing + new `interpolateEnv` + `findTelegramCreds`).

- [ ] **Step 5: Commit**

```bash
git add src/lib.ts src/lib.test.ts
git commit -m "feat(lib): add interpolateEnv and findTelegramCreds helpers"
```

---

### Task 2: Shared `src/credentials.ts` + wire `src/notify.ts`

**Files:**
- Create: `src/credentials.ts`
- Modify: `src/notify.ts` (delete inline `resolveCredentials`, add import)

**Interfaces:**
- Consumes: `findTelegramCreds` from Task 1.
- Produces: `resolveCredentials(workspacePath?: string): { token: string; chatId: string } | null` in `src/credentials.ts`.

- [ ] **Step 1: Create `src/credentials.ts`**

Create `src/credentials.ts`:

```ts
// Credential resolution: reads env + Claude Code MCP config files across
// user/project/local scopes. Imported by both notify.ts and server.ts.
// (No top-level side effects — safe to import.)

import { readFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { findTelegramCreds } from "./lib.js";

type Obj = Record<string, unknown>;

/** Read+parse JSON, returning undefined on missing/unreadable/invalid. */
function readJson(path: string): Obj | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as Obj;
  } catch {
    return undefined;
  }
}

function get(obj: unknown, key: string): unknown {
  if (typeof obj !== "object" || obj === null) return undefined;
  return (obj as Obj)[key];
}

/**
 * Resolve Telegram credentials. Precedence (first match wins):
 *   1. process.env
 *   2. local scope  — ~/.claude.json -> projects[<workspacePath>].mcpServers
 *   3. project scope — <workspacePath>/.mcp.json -> mcpServers
 *   4. user scope   — ~/.claude.json -> mcpServers (top-level)
 *   5. ~/.claude/settings.json -> mcpServers
 *   6. <workspacePath>/.claude/settings.json -> mcpServers
 *   7. <workspacePath>/.claude/settings.local.json -> mcpServers
 * Items 2/3/6/7 require workspacePath. Each unique file is read at most once.
 */
export function resolveCredentials(
  workspacePath?: string
): { token: string; chatId: string } | null {
  const env = process.env as Record<string, string | undefined>;
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    return { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID };
  }

  const cache = new Map<string, Obj | undefined>();
  const read = (p: string): Obj | undefined => {
    if (!cache.has(p)) cache.set(p, readJson(p));
    return cache.get(p);
  };

  const homeClaudeJson = join(homedir(), ".claude.json");
  const homeSettings = join(homedir(), ".claude", "settings.json");

  // Ordered list of mcpServers objects to probe.
  const sources: unknown[] = [];
  if (workspacePath) {
    const hc = read(homeClaudeJson);
    sources.push(get(get(get(hc, "projects"), workspacePath), "mcpServers")); // local
    sources.push(get(read(join(workspacePath, ".mcp.json")), "mcpServers")); // project
    sources.push(get(hc, "mcpServers")); // user (cached)
    sources.push(get(read(homeSettings), "mcpServers"));
    sources.push(get(read(join(workspacePath, ".claude", "settings.json")), "mcpServers"));
    sources.push(get(read(join(workspacePath, ".claude", "settings.local.json")), "mcpServers"));
  } else {
    sources.push(get(read(homeClaudeJson), "mcpServers"));
    sources.push(get(read(homeSettings), "mcpServers"));
  }

  for (const s of sources) {
    const creds = findTelegramCreds(s, env);
    if (creds) return creds;
  }
  return null;
}
```

- [ ] **Step 2: Wire `src/notify.ts` to import it**

In `src/notify.ts`:

(a) Add this import with the others near the top:

```ts
import { resolveCredentials } from "./credentials.js";
```

(b) **Delete the entire inline function** `function resolveCredentials(workspacePath?: string): { token: string; chatId: string } | null { ... }` (the whole function body, currently around `src/notify.ts:117`). `notify.ts` keeps its `fs`/`path`/`os` imports — `runNotify` and `runSetup` still use them.

- [ ] **Step 3: Build**

Run: `yarn build`
Expected: succeeds, no TS errors; `dist/credentials.js` created; `dist/notify.js` still present; no `*.test.js` in `dist/`.

- [ ] **Step 4: Integration smoke — project scope resolves (NEW capability)**

```bash
WS=$(mktemp -d); HC=$(mktemp -d)   # HC = fake HOME with NO creds
cat > "$WS/.mcp.json" <<'EOF'
{"mcpServers":{"telegram":{"command":"npx","args":["-y","@nowarzz/claude-telegram@latest"],"env":{"TELEGRAM_BOT_TOKEN":"proj-tok","TELEGRAM_CHAT_ID":"proj-chat"}}}}
EOF
echo "{\"hook_event_name\":\"Stop\",\"transcript_path\":\"/dev/null\",\"cwd\":\"$WS\"}" \
  | HOME="$HC" node dist/notify.js notify; echo "exit=$?"
```
Expected: `exit=0` and **no** `TELEGRAM_BOT_TOKEN ... must be set` line on stderr (creds resolved from `<ws>/.mcp.json`). A `Telegram API error` line is expected (fake token) and fine. Clean up: `rm -rf "$WS" "$HC"`.

- [ ] **Step 5: Integration smoke — negative case (no creds anywhere → error)**

```bash
WS=$(mktemp -d); HC=$(mktemp -d)
echo "{\"hook_event_name\":\"Notification\",\"notification_type\":\"permission_prompt\",\"cwd\":\"$WS\"}" \
  | HOME="$HC" node dist/notify.js notify; echo "exit=$?"
```
Expected: `exit=1` and stderr contains `must be set`. Clean up: `rm -rf "$WS" "$HC"`.

- [ ] **Step 6: Regression smoke — user scope still works**

```bash
echo '{"hook_event_name":"Stop","transcript_path":"/dev/null","cwd":"'"$PWD"'"}' | node dist/notify.js notify; echo "exit=$?"
```
Expected: `exit=0`, **no** `must be set` error (creds resolve from your real user-scope `~/.claude.json`). Telegram API error acceptable.

- [ ] **Step 7: Commit**

```bash
git add src/credentials.ts src/notify.ts
git commit -m "feat(credentials): resolve creds across user/project/local scopes in notify"
```

---

### Task 3: MCP server tool uses `resolveCredentials`

**Files:**
- Modify: `src/server.ts`

**Interfaces:**
- Consumes: `resolveCredentials(workspacePath?)` from Task 2.
- Produces: the `send_telegram_notification` tool works at any MCP scope.

- [ ] **Step 1: Replace `process.env` reads with `resolveCredentials`**

In `src/server.ts`:

(a) Add the import near the top:

```ts
import { resolveCredentials } from "./credentials.js";
```

(b) **Delete** these two module-level lines:

```ts
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
```

(c) In the `send_telegram_notification` tool handler, replace the two `if (!TELEGRAM_BOT_TOKEN) {...}` / `if (!TELEGRAM_CHAT_ID) {...}` validation blocks with a single resolution:

```ts
  async ({ summary, workspace_path, instance_title }) => {
    const creds = resolveCredentials(workspace_path || process.cwd());
    if (!creds) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              sent: false,
              error: "TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID not configured",
            }),
          },
        ],
        isError: true,
      };
    }

    const message = formatMessage(instance_title, workspace_path, summary);

    try {
      const url = `${TELEGRAM_API_BASE}/bot${creds.token}/sendMessage`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: creds.chatId,
          text: message,
        }),
        signal: AbortSignal.timeout(10_000),
      });
```

(The rest of the handler — the `response.ok` checks and `catch` — stays the same; only `TELEGRAM_BOT_TOKEN` → `creds.token` and `TELEGRAM_CHAT_ID` → `creds.chatId` in the URL/body above. Ensure no other references to the deleted consts remain.)

- [ ] **Step 2: Build**

Run: `yarn build`
Expected: succeeds, no TS errors, no references to the deleted consts.

- [ ] **Step 3: MCP smoke — tool resolves creds from project scope**

```bash
SRV=$(mktemp -d); HC=$(mktemp -d)
cat > "$SRV/.mcp.json" <<'EOF'
{"mcpServers":{"telegram":{"command":"npx","args":["-y","@nowarzz/claude-telegram@latest"],"env":{"TELEGRAM_BOT_TOKEN":"fake","TELEGRAM_CHAT_ID":"fake"}}}}
EOF
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"t","version":"1.0.0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"send_telegram_notification","arguments":{"summary":"x","workspace_path":"'"$SRV"'","instance_title":"t"}}}' \
  | HOME="$HC" node dist/server.js 2>/dev/null | tr '\n' ' '
echo
rm -rf "$SRV" "$HC"
```
Expected: the `id:2` response contains `"sent":false` with a **Telegram API error** (e.g. `401`/`Unauthorized` from the fake token) — and crucially does **NOT** contain `TELEGRAM_BOT_TOKEN ... not configured`. That proves the tool resolved creds from `<srv>/.mcp.json`.

- [ ] **Step 4: Update README — note scopes**

In `README.md`, in the "Step 3: Add the MCP server" section (the `claude mcp add telegram -s user …` block), add one sentence right after that code block:

```md
You can use any scope (`-s user`, `-s project`, or `-s local`) — the notifier reads credentials from all of them.
```

- [ ] **Step 5: Full build + tests**

Run: `yarn build && yarn test`
Expected: build clean; all unit tests pass; `dist/` has `notify.js`, `server.js`, `lib.js`, `credentials.js`, and no `*.test.js`.

- [ ] **Step 6: Commit**

```bash
git add src/server.ts README.md
git commit -m "feat(server): resolve credentials across scopes in MCP tool"
```

---

## Self-Review (completed during authoring)

**Spec coverage:**
- §1 pure helpers (`interpolateEnv`, `findTelegramCreds`) → Task 1.
- §2 `src/credentials.ts` reading env → local → project → user-scope files → Task 2 (with the corrected nested `.mcpServers` lookup for local scope).
- §3 `notify.ts` imports it / inline removed → Task 2.
- §4 `server.ts` uses resolver in the tool handler → Task 3.
- Edge cases (multiple scopes → precedence; non-`telegram` key → command-content match; `${VAR}`; malformed/missing → skip) → covered by Task 1 unit tests + Task 2/3 smokes.
- Verification (unit + integration + manual) → Task 1 unit, Task 2 project+local+negative+regression smokes, Task 3 MCP smoke.

**Placeholder scan:** none — every step shows complete code/commands. (The Task 2 local-scope line is shown twice intentionally: first the obvious form, then the corrected nested-lookup form to use.)

**Type consistency:** `resolveCredentials(workspacePath?: string): { token: string; chatId: string } | null` is identical in Tasks 2 and 3; `findTelegramCreds(mcpServers, env)` signature matches between Task 1's definition and Task 2's usage; `creds.token`/`creds.chatId` used consistently in Task 3.

**Additive check:** user-scope precedence (env first, then `~/.claude.json` top-level) preserved; existing `~/.claude/settings.json` + workspace settings files still probed. No hook/message changes.
