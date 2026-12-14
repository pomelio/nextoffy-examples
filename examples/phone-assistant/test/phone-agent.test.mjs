import { test } from "node:test";
import assert from "node:assert/strict";
import { phoneTurn } from "../phone-agent.mjs";

test("the model selects the end-call tool after speaking", async () => {
  let sent;
  const client = { messages: { stream: (request) => { sent = request; return (async function* () {
    yield { type: "content_block_delta", delta: { type: "text_delta", text: "Goodbye." } };
    yield { type: "content_block_start", content_block: { type: "tool_use", name: "end_call" } };
    yield { type: "message_delta", delta: { stop_reason: "tool_use" } };
  })(); } } };
  const chunks = [];
  for await (const chunk of phoneTurn({ client, model: "test", options: {}, system: "s", messages: [], signal: new AbortController().signal })) chunks.push(chunk);
  assert.deepEqual(chunks, ["Goodbye.", " [[END]]"]);
  assert.equal(sent.tools[0].name, "end_call");
});

test("ordinary speech does not end the call", async () => {
  const client = { messages: { stream: () => (async function* () { yield { type: "content_block_delta", delta: { type: "text_delta", text: "How can I help?" } }; })() } };
  const chunks = [];
  for await (const chunk of phoneTurn({ client, model: "test", options: {}, system: "s", messages: [], signal: new AbortController().signal })) chunks.push(chunk);
  assert.deepEqual(chunks, ["How can I help?"]);
});
