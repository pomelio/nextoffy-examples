import { cardMarkdown, replyDrafter, runAgent } from "../haiku-assistant/agent.mjs";

// A passive bot: it works when its owner asks. The model can only read the
// current conversation or, asked for a reply, leave a draft. Every
// request is bound to the installation that received the signed event.
export function makeEventHandler({ client, ai, model }) {
  return async ({ type, installation, data }) => {
    const command = (name, parameters = {}) => client.command(name, { installation, ...parameters });
    if (type === "copilot.asked" && data.text?.trim()) {
      const result = await runAgent({ client: ai, model, question: data.text, context: data.meeting ? "a meeting" : "a conversation", handlers: {
        async read_current_conversation() {
          if (!data.conversation) throw new Error("No conversation is selected");
          return { data: await command("conversations.read", { conversation: data.conversation, limit: 15 }) };
        },
        prepare_reply: data.conversation ? replyDrafter({ command, conversation: data.conversation, ask: data.ask }) : undefined,
      } });
      await command("assist.card", { reply_to: data.ask, ...(data.meeting ? { meeting: data.meeting } : {}), ...(data.conversation ? { conversation: data.conversation } : {}), markdown: cardMarkdown(result.answer, result.attachments) });
    }
  };
}
