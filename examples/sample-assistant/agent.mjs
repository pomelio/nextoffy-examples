import { cardMarkdown, runAgent } from "../my-assistant/agent.mjs";
import { workTools } from "../my-assistant/work.mjs";

const ALLOWED = ["read_current_conversation", "prepare_reply"];

// A passive bot: it works when its owner asks. The model can only read the
// current conversation or, asked for a reply, leave a draft. Every
// request is bound to the installation that received the signed event.
export function makeEventHandler({ client, ai, model }) {
  return async ({ type, installation, data }) => {
    const command = (name, parameters = {}) => client.command(name, { installation, ...parameters });
    if (type === "cockpit.asked" && data.text?.trim()) {
      const { guide, tools } = workTools({ command, conversation: data.conversation, ask: data.ask });
      const result = await runAgent({
        client: ai, model, task: { text: data.text, answers: [] },
        facts: [`The owner is in ${data.meeting ? "a meeting" : data.conversation ? "a conversation" : "no conversation"}.`],
        abilities: [{ guide, tools: tools.filter(({ name }) => ALLOWED.includes(name)) }],
      });
      await command("assist.card", { reply_to: data.ask, ...(data.meeting ? { meeting: data.meeting } : {}), ...(data.conversation ? { conversation: data.conversation } : {}), markdown: cardMarkdown(result.answer, result.attachments) });
    }
  };
}
