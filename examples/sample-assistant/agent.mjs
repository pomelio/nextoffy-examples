import { cardMarkdown, runAgent, runDraftAgent } from "../haiku-assistant/agent.mjs";

// The model can only read the current conversation or propose a draft. Every
// request is bound to the installation that received the signed event.
export function makeEventHandler({ client, ai, model }) {
  return async ({ type, installation, data }) => {
    const command = (name, parameters = {}) => client.command(name, { installation, ...parameters });
    if (type === "message.posted" && data.text?.trim()) {
      await runDraftAgent({
        client: ai, model, text: data.text, author: data.author?.name ?? "Contact",
        read: () => command("conversations.read", { conversation: data.conversation, limit: 15 }),
        draft: async (text) => {
          const result = await command("suggestions.create", { kind: "message", conversation: data.conversation, reply_to: data.message, text });
          if (!result.suggestion?.id) throw new Error("Expected a pending draft");
        },
      });
    } else if (type === "copilot.asked" && data.text?.trim()) {
      const result = await runAgent({ client: ai, model, question: data.text, context: data.meeting ? "a meeting" : "a conversation", handlers: {
        async read_current_conversation() {
          if (!data.conversation) throw new Error("No conversation is selected");
          return { data: await command("conversations.read", { conversation: data.conversation, limit: 15 }) };
        },
      } });
      await command("assist.card", { reply_to: data.ask, ...(data.meeting ? { meeting: data.meeting } : {}), ...(data.conversation ? { conversation: data.conversation } : {}), markdown: cardMarkdown(result.answer, result.attachments) });
    }
  };
}
