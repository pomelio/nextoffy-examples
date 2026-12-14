import { test } from "node:test";
import assert from "node:assert/strict";
import { makeEventHandler } from "./agent.mjs";

test("the model selects a pending reply draft and cannot send a message", async () => {
  const calls = [];
  const handler = makeEventHandler({
    ai: { messages: { create: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "prepare_reply", input: { text: "Tomorrow works." } }] }) } },
    client: { command: async (name, params) => { calls.push({ name, params }); return { suggestion: { id: "draft" } }; } }, model: "test",
  });
  await handler({ type: "message.posted", installation: "i", data: { text: "Tomorrow?", message: "m", conversation: "c" } });
  assert.deepEqual(calls.map((call) => call.name), ["suggestions.create"]);
  assert.equal(calls[0].params.installation, "i");
  assert.equal(calls[0].params.text, "Tomorrow works.");
});

test("joining a meeting alone does not trigger model calls or cards", async () => {
  const handler = makeEventHandler({ ai: { messages: { create: () => { throw new Error("unexpected model call"); } } }, client: { command: () => { throw new Error("unexpected command"); } }, model: "test" });
  await handler({ type: "meeting.owner_joined", installation: "i", data: {} });
});
