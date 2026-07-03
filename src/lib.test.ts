import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseTranscript,
  MAX_MESSAGE_LENGTH,
  formatStopMessage,
  formatPermissionMessage,
  formatGenericNotificationMessage,
  formatQuestionMessage,
  extractQuestionText,
  truncateForTelegram,
  ensureHooks,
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

describe("question helpers", () => {
  it("extractQuestionText returns the first question text", () => {
    const toolInput = { questions: [{ question: "Which option?", header: "h", options: [], multiSelect: false }] };
    assert.equal(extractQuestionText(toolInput), "Which option?");
  });

  it("extractQuestionText appends (+N more) when multiple questions", () => {
    const toolInput = { questions: [
      { question: "Q1", header: "h1", options: [], multiSelect: false },
      { question: "Q2", header: "h2", options: [], multiSelect: false },
      { question: "Q3", header: "h3", options: [], multiSelect: false },
    ] };
    assert.equal(extractQuestionText(toolInput), "Q1 (+2 more)");
  });

  it("extractQuestionText: multiple questions but first blank -> '(+N more questions)'", () => {
    assert.equal(
      extractQuestionText({ questions: [{ question: "   " }, { question: "Real Q" }] }),
      "(+1 more questions)"
    );
  });

  it("extractQuestionText returns empty string for non-object / no questions / blank", () => {
    assert.equal(extractQuestionText(null), "");
    assert.equal(extractQuestionText(undefined), "");
    assert.equal(extractQuestionText({}), "");
    assert.equal(extractQuestionText({ questions: [] }), "");
    assert.equal(extractQuestionText({ questions: [{ question: "   " }] }), "");
  });

  it("formatQuestionMessage uses ❓ and the question text", () => {
    const t = formatQuestionMessage("/ws", "Merge to main?");
    assert.match(t, /❓ Claude is asking/);
    assert.match(t, /Merge to main\?/);
    assert.match(t, /\/ws/);
  });

  it("formatQuestionMessage falls back when question text is empty", () => {
    assert.match(formatQuestionMessage("/ws", ""), /Claude needs your input/);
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

describe("ensureHooks", () => {
  it("adds Stop + Notification(permission_prompt) + PreToolUse(AskUserQuestion) hooks to empty settings", () => {
    const { settings, stopAdded, notificationAdded, preToolUseAdded } = ensureHooks({});
    assert.equal(stopAdded, true);
    assert.equal(notificationAdded, true);
    assert.equal(preToolUseAdded, true);

    const hooks = settings.hooks as Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>;
    assert.ok(Array.isArray(hooks.Stop));
    assert.ok(Array.isArray(hooks.Notification));
    assert.ok(Array.isArray(hooks.PreToolUse));

    const notif = hooks.Notification[0];
    assert.equal(notif.matcher, "permission_prompt");
    assert.ok(notif.hooks[0].command.includes("claude-telegram"));
    assert.ok(notif.hooks[0].command.includes("notify"));

    const preTool = hooks.PreToolUse[0];
    assert.equal(preTool.matcher, "AskUserQuestion");
    assert.ok(preTool.hooks[0].command.includes("notify"));

    const stop = hooks.Stop[0];
    assert.ok(stop.hooks[0].command.includes("notify"));
  });

  it("is idempotent — no duplicates on second run", () => {
    const first = ensureHooks({}).settings;
    const second = ensureHooks(first);
    const hooks = second.settings.hooks as Record<string, unknown[]>;
    assert.equal(hooks.Stop.length, 1);
    assert.equal(hooks.Notification.length, 1);
    assert.equal(hooks.PreToolUse.length, 1);
    assert.equal(second.stopAdded, false);
    assert.equal(second.notificationAdded, false);
    assert.equal(second.preToolUseAdded, false);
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

  it("does not mutate the input object (nested)", () => {
    const input = {
      hooks: {
        Stop: [{ matcher: "*", hooks: [{ type: "command", command: "echo x" }] }],
      },
    };
    const snapshot = JSON.parse(JSON.stringify(input));
    ensureHooks(input);
    assert.deepEqual(input, snapshot);
  });
});
