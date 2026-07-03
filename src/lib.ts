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

export interface HookInput {
  transcript_path?: string;
  cwd?: string;
  hook_event_name?: string; // "Stop" | "Notification" | "PreToolUse" | ...
  notification_type?: string; // "permission_prompt" | "idle_prompt" | ...
  message?: string;
  tool_name?: string; // PreToolUse: e.g. "AskUserQuestion"
  tool_input?: unknown; // PreToolUse: the tool's input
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

/**
 * Extract a human-readable summary of an AskUserQuestion tool_input.
 * Returns the first question's text, with "(+N more)" when there are several.
 * Pure; returns "" for anything unrecognized (so the formatter falls back).
 */
export function extractQuestionText(toolInput: unknown): string {
  if (typeof toolInput !== "object" || toolInput === null) return "";
  const questions = (toolInput as { questions?: unknown }).questions;
  if (!Array.isArray(questions) || questions.length === 0) return "";
  const first = questions[0];
  const q =
    typeof first === "object" && first !== null
      ? (first as { question?: unknown }).question
      : undefined;
  const text = typeof q === "string" && q.trim() ? q : "";
  if (questions.length > 1) {
    return text
      ? `${text} (+${questions.length - 1} more)`
      : `(+${questions.length - 1} more questions)`;
  }
  return text;
}

export function formatQuestionMessage(
  workspace: string,
  questionText: string
): string {
  return (
    `❓ Claude is asking\n\n` +
    `📁 Workspace: ${workspace}\n\n` +
    `📝 ${questionText || "Claude needs your input"}`
  );
}

/** Append a version footer so the recipient can see which version sent the message. */
export function appendVersionFooter(message: string, version: string): string {
  return `${message}\n\n📦 claude-telegram v${version || "unknown"}`;
}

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
  preToolUseAdded: boolean;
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
 * Ensure claude-telegram's hooks exist idempotently:
 *   - Stop (session/turn end → ✅)
 *   - Notification:permission_prompt (tool approval → 🔐)
 *   - PreToolUse:AskUserQuestion (Claude asks a question → ❓)
 * Removes old prompt-type Stop hooks from prior versions.
 * Pure: data in, data out. Does not mutate the input.
 */
export function ensureHooks(input: Record<string, unknown>): EnsureHooksResult {
  const settings: Record<string, unknown> = JSON.parse(JSON.stringify(input));
  const hooks =
    typeof settings.hooks === "object" && settings.hooks !== null
      ? (settings.hooks as Record<string, unknown[]>)
      : {};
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

  // --- PreToolUse hook (AskUserQuestion) ---
  if (!Array.isArray(hooks.PreToolUse)) hooks.PreToolUse = [];
  let preToolUseAdded = false;
  if (!(hooks.PreToolUse as unknown[]).some((e) => isOurNotifyBlock(e, "AskUserQuestion"))) {
    (hooks.PreToolUse as HookBlock[]).push({
      matcher: "AskUserQuestion",
      hooks: [{ type: "command", command: NOTIFY_COMMAND, timeout: 30 }],
    });
    preToolUseAdded = true;
  }

  return { settings, stopAdded, notificationAdded, preToolUseAdded };
}

// ── Credential resolution helpers (pure) ───────────────────────────────

/** Interpolate ${VAR} / $VAR references against env. Unknown vars -> "".
 *  Input domain: real Telegram tokens (digits:alphanum-_) and chat IDs (signed ints)
 *  never contain `$`, so `$VAR` parsing is safe for these values. */
export function interpolateEnv(
  value: string,
  env: Record<string, string | undefined>
): string {
  return value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (_match, braced: string | undefined, plain: string | undefined) => {
      const name = braced ?? plain!;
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
