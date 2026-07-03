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
