# Multi-Scope Credential Resolution — Design (Problem 1)

- **Date:** 2026-07-03
- **Status:** Draft (awaiting user review)
- **Scope:** Make Telegram credential resolution work at **user, project, and local** MCP scopes — for both the `notify` hook path and the MCP server tool path.

## Problem

`resolveCredentials()` (in `src/notify.ts`) finds `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` only from **user-scope** config locations:

1. `process.env`
2. `~/.claude.json` → top-level `mcpServers.telegram.env` (user scope)
3. `~/.claude/settings.json` → `mcpServers.telegram.env`
4. `<workspace>/.claude/settings.json` → `mcpServers.telegram.env`
5. `<workspace>/.claude/settings.local.json` → `mcpServers.telegram.env`

Claude Code stores MCP configs by scope:

| Scope | Where `claude mcp add -s <scope>` writes | Read today? |
|---|---|---|
| user | `~/.claude.json` → top-level `mcpServers` | ✅ |
| project | `<workspace>/.mcp.json` → `mcpServers` | ❌ |
| local (default) | `~/.claude.json` → `projects[<cwd>].mcpServers` | ❌ |

The Stop/Notification hook runs as a **separate process** that does not inherit the MCP server's env. So when the MCP server is registered at **project** or **local** scope, `resolveCredentials()` can't find creds → no Telegram message.

Separately, `src/server.ts` (the MCP tool) reads `process.env.TELEGRAM_BOT_TOKEN` directly with no config fallback. Claude Code injects the MCP `env` block into the server process at any scope, so this usually works — but it has no fallback if injection ever falls short (e.g. a `${VAR}` reference that doesn't resolve).

Additional brittleness: matching is by the literal key `mcpServers.telegram`. If the server is named anything else (e.g. `claude-telegram`), it's missed.

## Goal

Credentials resolve correctly regardless of MCP scope (user/project/local) and regardless of the server's key name — for **both** the `notify` hook and the MCP server tool.

## Non-goals

- Do not break the existing **user-scope** flow (must keep working byte-for-byte).
- Do not change the hook command, hook events, or message formatting.
- `${VAR}` interpolation is **defensive only** — the recommended setup uses literal values; interpolation just avoids a foot-gun if a config references a shell var.
- No UI/CLI changes, no new deps.

## Design

### 1. Pure helpers in `src/lib.ts` (unit-tested)

```ts
/** Interpolate ${VAR} / $VAR references against env. Unknown vars → empty string. */
export function interpolateEnv(
  value: string,
  env: Record<string, string | undefined>
): string;

/**
 * Given a parsed `mcpServers` object, find the claude-telegram server's creds.
 * Matches by COMMAND CONTENT (command + args contain "claude-telegram"), not key
 * name. Returns { token, chatId } with ${VAR} interpolated, or null.
 * Pure: data in, data out.
 */
export function findTelegramCreds(
  mcpServers: unknown,
  env: Record<string, string | undefined>
): { token: string; chatId: string } | null;
```

Matching logic: an entry matches when its `command` or space-joined `args` contains the substring `claude-telegram`. The first matching entry with both `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in its `env` wins.

### 2. New `src/credentials.ts` — shared I/O resolver

Move the file-reading `resolveCredentials()` out of `notify.ts` into a new side-effect-free-import module `src/credentials.ts` (so both entry points can import it without triggering `notify.ts`'s argv dispatch):

```ts
export function resolveCredentials(
  workspacePath?: string
): { token: string; chatId: string } | null;
```

Search order (first non-empty result wins; most-specific scope first):

1. `process.env` (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`)
2. `~/.claude.json` → `projects[<workspacePath>].mcpServers` **(local scope — NEW)**
3. `<workspacePath>/.mcp.json` → `mcpServers` **(project scope — NEW)**
4. `~/.claude.json` → top-level `mcpServers` (user scope — existing)
5. `~/.claude/settings.json` → `mcpServers` (existing)
6. `<workspacePath>/.claude/settings.json` → `mcpServers` (existing)
7. `<workspacePath>/.claude/settings.local.json` → `mcpServers` (existing)

Each file is read, parsed, and the relevant `mcpServers` object is passed to `findTelegramCreds()` (with `process.env` for `${VAR}` interpolation). Missing/unreadable files are skipped silently (as today).

### 3. `src/notify.ts` — import instead of inline

Replace the inline `resolveCredentials()` (current `src/notify.ts:117`) with `import { resolveCredentials } from "./credentials.js"`. The call site in `runNotify()` is unchanged. Delete the now-moved function body from `notify.ts`.

### 4. `src/server.ts` — use the resolver

Replace the module-level `const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN` (and `TELEGRAM_CHAT_ID`) with a call to `resolveCredentials(process.cwd())` inside the `send_telegram_notification` tool handler. On `null`, return the existing "not configured" error. This makes the MCP tool work at any scope, not just when env injection succeeds.

## Edge cases

- **Multiple scopes configured:** most-specific (local → project → user) wins via search order.
- **Server named something other than `telegram`:** matched by command content, so still found.
- **`${VAR}` in a config value:** interpolated against `process.env`; unknown var → empty → that source skipped, falls through to the next.
- **Malformed JSON / missing file:** skipped silently (existing behavior preserved).
- **MCP server with no env block / partial creds:** that entry skipped; continues searching.

## Verification & testing

- **Unit (lib.ts):** `interpolateEnv` (literal, `${VAR}`, `$VAR`, unknown → empty); `findTelegramCreds` (match by command in `command` and in `args`; key-name-agnostic; returns null when no match / partial creds; interpolates `${VAR}`; picks the telegram server among several).
- **Integration (notify):** create a temp `<ws>/.mcp.json` with creds, pipe a `notify` payload with that `cwd`, assert creds resolve (no "must be set" error) — and the symmetric negative case (no creds anywhere → the error fires).
- **Regression:** user-scope resolution still works (the existing smoke from the prior feature).
- **Manual:** register the MCP at project scope (`claude mcp add -s project …`), run a session, confirm both the ✅ stop ping and 🔐 permission ping arrive.

## Out of scope / later

- Caching parsed settings files across calls (not needed — hooks are short-lived processes).
- Supporting additional credential sources (e.g. OS keychain) — YAGNI.
