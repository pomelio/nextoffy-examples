import { test } from "node:test";
import assert from "node:assert/strict";
import { makeEventHandler } from "./agent.mjs";

test("asked for a reply, it leaves a draft and answers with a card", async () => {
  const calls = [];
  let round = 0;
  const handler = makeEventHandler({
    ai: { messages: { create: async () => (round++ === 0
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "prepare_reply", input: { text: "Tomorrow works." } }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "# Reply\n\nTomorrow works." }] }) } },
    client: { command: async (name, params) => { calls.push({ name, params }); return { suggestion: { id: "draft" } }; } }, model: "test",
  });
  await handler({ type: "copilot.asked", installation: "i", data: { ask: "q", text: "Write a reply", conversation: "c" } });
  assert.deepEqual(calls.map((call) => call.name), ["suggestions.create", "assist.card"]);
  assert.deepEqual(calls[0].params, { installation: "i", kind: "message", ask: "q", conversation: "c", text: "Tomorrow works." });
  assert.equal(calls[1].params.reply_to, "q");
});

test("a message from someone else starts nothing", async () => {
  const handler = makeEventHandler({ ai: { messages: { create: () => { throw new Error("unexpected model call"); } } }, client: { command: () => { throw new Error("unexpected command"); } }, model: "test" });
  await handler({ type: "message.posted", installation: "i", data: { text: "Tomorrow?", message: "m", conversation: "c" } });
});

test("joining a meeting alone does not trigger model calls or cards", async () => {
  const handler = makeEventHandler({ ai: { messages: { create: () => { throw new Error("unexpected model call"); } } }, client: { command: () => { throw new Error("unexpected command"); } }, model: "test" });
  await handler({ type: "meeting.owner_joined", installation: "i", data: {} });
});
