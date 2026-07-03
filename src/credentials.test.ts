import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { resolveCredentials } from "./credentials.js";

/** Helper: build a claude-telegram mcpServers entry for JSON config files. */
function tgServer(
  token: string | undefined,
  chatId: string | undefined,
) {
  const env: Record<string, string> = {};
  if (token) env.TELEGRAM_BOT_TOKEN = token;
  if (chatId) env.TELEGRAM_CHAT_ID = chatId;
  return {
    "claude-telegram": {
      command: "npx",
      args: ["-y", "@nowarzz/claude-telegram@latest"],
      env,
    },
  };
}

/** Write <dir>/.mcp.json with the given mcpServers object. */
function writeMcpJson(dir: string, mcpServers: Record<string, unknown>) {
  writeFileSync(join(dir, ".mcp.json"), JSON.stringify({ mcpServers }));
}

/** Write ~/.claude.json (top-level mcpServers + optional projects map). */
function writeHomeClaudeJson(
  home: string,
  opts: {
    topServers?: Record<string, unknown>;
    projectServers?: Record<string, Record<string, unknown>>;
  },
) {
  const obj: Record<string, unknown> = {};
  if (opts.topServers) obj.mcpServers = opts.topServers;
  if (opts.projectServers) obj.projects = opts.projectServers;
  writeFileSync(join(home, ".claude.json"), JSON.stringify(obj));
}

describe("resolveCredentials", () => {
  let home: string;
  let ws: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "cred-test-home-"));
    ws = mkdtempSync(join(tmpdir(), "cred-test-ws-"));
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  });

  it("project scope wins over user scope", () => {
    writeMcpJson(ws, tgServer("tok-proj", "chat-proj"));
    writeHomeClaudeJson(home, { topServers: tgServer("tok-user", "chat-user") });

    const creds = resolveCredentials(ws, { home, env: {} });
    assert.deepEqual(creds, { token: "tok-proj", chatId: "chat-proj" });
  });

  it("local scope wins over project scope", () => {
    writeHomeClaudeJson(home, {
      topServers: tgServer("tok-user", "chat-user"),
      projectServers: { [ws]: { mcpServers: tgServer("tok-local", "chat-local") } },
    });
    writeMcpJson(ws, tgServer("tok-proj", "chat-proj"));

    const creds = resolveCredentials(ws, { home, env: {} });
    assert.deepEqual(creds, { token: "tok-local", chatId: "chat-local" });
  });

  it("user-scope fallback", () => {
    writeHomeClaudeJson(home, { topServers: tgServer("tok-user", "chat-user") });

    const creds = resolveCredentials(ws, { home, env: {} });
    assert.deepEqual(creds, { token: "tok-user", chatId: "chat-user" });
  });

  it("nothing configured returns null", () => {
    const creds = resolveCredentials(ws, { home, env: {} });
    assert.equal(creds, null);
  });

  it("partial creds returns null", () => {
    writeMcpJson(
      ws,
      tgServer("tok-proj", undefined), // missing TELEGRAM_CHAT_ID
    );

    const creds = resolveCredentials(ws, { home, env: {} });
    assert.equal(creds, null);
  });

  it("no workspacePath only probes home sources", () => {
    // Home has creds
    writeHomeClaudeJson(home, { topServers: tgServer("tok-user", "chat-user") });
    // Workspace has creds too, but should NOT be consulted
    writeMcpJson(ws, tgServer("tok-proj", "chat-proj"));

    // With workspacePath undefined, home creds are found
    const found = resolveCredentials(undefined, { home, env: {} });
    assert.deepEqual(found, { token: "tok-user", chatId: "chat-user" });

    // Without home creds, workspace .mcp.json is NOT consulted → null
    rmSync(join(home, ".claude.json"));
    const missing = resolveCredentials(undefined, { home, env: {} });
    assert.equal(missing, null);
  });
});
