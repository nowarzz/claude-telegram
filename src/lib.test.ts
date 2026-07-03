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
