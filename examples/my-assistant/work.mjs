// The owner's chats and work in NextOffy: reading the conversation they asked
// in, a reply for them to send, their calendar, tasks, workspaces, meetings.

import { inZone } from "./clock.mjs";
import { tool } from "./tool.mjs";

const guide = `When the owner asks what to answer or for a reply in a chat, read the conversation, call prepare_reply once with a concise draft in the language of that conversation, and show the same text in your answer. Never invent commitments, and never say it was sent.`;

/** `command` reads as the installation; `ask` is the question a draft answers. */
export function workTools({ command, conversation, ask, zone }) {
  const date = { type: "string", description: "YYYY-MM-DD" };
  return {
    guide: conversation ? guide : "",
    tools: [
      ...(conversation ? [
        tool("read_current_conversation", "Read recent messages in the conversation where the owner asked the question.", {}, [],
          async () => ({ data: await command("conversations.read", { conversation, limit: 15 }) })),
        tool("prepare_reply", "Leave one reply draft in this conversation for the owner to send, edit or discard. Use it only when the owner asks for a reply. It never sends the message.",
          { text: { type: "string" } }, ["text"], replyDrafter({ command, conversation, ask })),
      ] : []),
      tool("list_calendar", "Find visible calendar events, meetings and reminders for a date range; until is exclusive. owner_starts and owner_ends, when given, are the owner's local times: use those in the answer.",
        { from: date, until: date, search: { type: "string" } }, ["from", "until"], async ({ from, until, search }) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Error("Calendar dates must use YYYY-MM-DD.");
          return { data: inZone(await command("calendar.list", { from, until, ...(typeof search === "string" ? { search } : {}) }), zone) };
        }),
      tool("list_tasks", "List tasks the owner can access in a workspace.", { workspace: { type: "string" } }, ["workspace"], async ({ workspace }) => {
        if (typeof workspace !== "string" || !workspace) throw new Error("A workspace ID is required.");
        return { data: await command("tasks.list", { workspace }) };
      }),
      tool("list_workspaces", "List the owner's accessible workspaces.", {}, [], async () => ({ data: await command("workspaces.list", {}) })),
      tool("list_meetings", "List meetings visible to the owner, optionally within a workspace.", { workspace: { type: "string" } }, [],
        async ({ workspace }) => ({ data: await command("meetings.list", typeof workspace === "string" ? { workspace } : {}) })),
    ],
  };
}

/** The owner asked for a reply: check the text and leave it as a draft that
 * answers their question (`ask`). At most one for each question. */
export function replyDrafter({ command, conversation, ask }) {
  let made = false;
  return async ({ text }) => {
    const reply = typeof text === "string" ? text.trim() : "";
    if (made) throw new Error("A draft was already prepared.");
    if (!reply || reply.length > 2000) throw new Error("A draft must contain 1 to 2000 characters.");
    const result = await command("suggestions.create", { kind: "message", ask, conversation, text: reply });
    if (!result.suggestion?.id) throw new Error("The draft was not created.");
    made = true;
    return { data: { draft: "waiting for the owner" } };
  };
}
