import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const TELEGRAM_API_BASE = "https://api.telegram.org";
const MAX_MESSAGE_LENGTH = 4096;

const server = new McpServer({
  name: "claude-telegram",
  version: "1.1.0",
});

server.tool(
  "send_telegram_notification",
  "Send a notification to Telegram when a Claude Code session completes",
  {
    summary: z.string().describe("Summary of what was accomplished"),
    workspace_path: z
      .string()
      .describe("The project directory path of this Claude session"),
    instance_title: z
      .string()
      .describe("A descriptive name for this Claude session"),
  },
  async ({ summary, workspace_path, instance_title }) => {
    if (!TELEGRAM_BOT_TOKEN) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              sent: false,
              error: "TELEGRAM_BOT_TOKEN not configured",
            }),
          },
        ],
        isError: true,
      };
    }

    if (!TELEGRAM_CHAT_ID) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              sent: false,
              error: "TELEGRAM_CHAT_ID not configured",
            }),
          },
        ],
        isError: true,
      };
    }

    const message = formatMessage(instance_title, workspace_path, summary);

    try {
      const url = `${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TELEGRAM_CHAT_ID,
          text: message,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        const body = await response.text();
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                sent: false,
                error: `Telegram API error: ${response.status} ${body}`,
                statusCode: response.status,
              }),
            },
          ],
          isError: true,
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ sent: true }),
          },
        ],
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              sent: false,
              error: `Failed to send notification: ${errorMessage}`,
            }),
          },
        ],
        isError: true,
      };
    }
  }
);

server.registerPrompt(
  "notify_summary",
  {
    title: "Notify via Telegram",
    description:
      "Send a summary notification to Telegram about what was accomplished",
    argsSchema: {
      summary: z.string().describe("Summary of what was accomplished"),
      workspace_path: z.string().describe("Current working directory"),
      instance_title: z.string().describe("Descriptive name for this session"),
    },
  },
  ({ summary, workspace_path, instance_title }) => ({
    messages: [
      {
        role: "user" as const,
        content: {
          type: "text" as const,
          text: `Send a Telegram notification using the send_telegram_notification tool with summary="${summary}", workspace_path="${workspace_path}", instance_title="${instance_title}".`,
        },
      },
    ],
  })
);

function formatMessage(
  instanceTitle: string,
  workspacePath: string,
  summary: string
): string {
  let message =
    `✅ Task Complete: ${instanceTitle}\n\n` +
    `📁 Workspace: ${workspacePath}\n\n` +
    `📝 Summary:\n${summary}`;

  if (message.length > MAX_MESSAGE_LENGTH) {
    message = message.substring(0, MAX_MESSAGE_LENGTH - 12) + "\n[truncated]";
  }

  return message;
}

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Telegram MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
