import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseTranscript,
  MAX_MESSAGE_LENGTH,
  formatStopMessage,
  formatPermissionMessage,
  formatGenericNotificationMessage,
  truncateForTelegram,
} from "./lib.js";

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
