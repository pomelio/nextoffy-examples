import assert from "node:assert/strict";
import { test } from "node:test";
import { cardMarkdown, runAgent } from "../agent.mjs";
import { replyDrafter } from "../work.mjs";
import { standIns, taskOf } from "./helpers.mjs";

test("card answers always have a valid title and retain attachments", () => {
  const image = "![Meeting stage](attachment:photo)";
  assert.equal(cardMarkdown("## Landmark\n\nSydney Opera House", [image]),
    `# Landmark\n\nSydney Opera House\n\n${image}`);
  assert.equal(cardMarkdown("# Landmark\nSydney Opera House"), "# Landmark\n\nSydney Opera House");
  assert.equal(cardMarkdown("Sydney Opera House", [image]), `# Answer\n\nSydney Opera House\n\n${image}`);
  assert.equal(cardMarkdown(`## ${"🎵".repeat(205)}\nDescription`).split("\n")[0], `# ${"🎵".repeat(200)}`);
});

test("model selects tools and receives authorization failures", async () => {
  const requests = [];
  const client = { messages: { async create(request) {
    requests.push(request);
    if (requests.length === 1) return {
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "1", name: "list_calendar", input: { from: "2027-01-01", until: "2027-01-02" } }],
    };
    return { stop_reason: "end_turn", content: [{ type: "text", text: "# Access needed\nCalendar access was denied." }] };
  } } };
  const output = await runAgent({
    client, model: "test", task: taskOf("What is on my calendar?"),
    abilities: [standIns({ list_calendar: async () => { throw new Error("scope_missing"); } })],
  });
  assert.match(output.answer, /access was denied/i);
  assert.ok(requests[0].tools.some((tool) => tool.name === "list_calendar"));
  assert.equal(requests[1].messages.at(-1).content[0].is_error, true);
  assert.equal(requests[1].messages.at(-1).content[0].content, "scope_missing");
});

test("tool calls are bounded even when the model loops", async () => {
  const client = { messages: { async create() {
    return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "list_workspaces", input: {} }] };
  } } };
  let calls = 0;
  await assert.rejects(runAgent({
    client, model: "test", task: taskOf("Find workspaces"),
    abilities: [standIns({ list_workspaces: async () => { calls++; return { data: [] }; } })],
  }), /tool-use limit/);
  assert.equal(calls, 8);
});

test("asked for a reply, the model leaves one draft that answers the question", async () => {
  const calls = [];
  let round = 0;
  const use = (id, text) => ({ type: "tool_use", id, name: "prepare_reply", input: { text } });
  const client = { messages: { create: async () => (round++ === 0
    ? { stop_reason: "tool_use", content: [use("1", " I will check. "), use("2", "Again")] }
    : { stop_reason: "end_turn", content: [{ type: "text", text: "# Reply\n\nI will check." }] }) } };
  const command = async (name, params) => { calls.push({ name, params }); return { suggestion: { id: "draft" } }; };
  const { answer } = await runAgent({ client, model: "test", task: taskOf("Write a reply"),
    abilities: [standIns({ prepare_reply: replyDrafter({ command, conversation: "c", ask: "q" }) })] });
  assert.match(answer, /I will check\./);
  assert.deepEqual(calls, [{ name: "suggestions.create", params: { kind: "message", ask: "q", conversation: "c", text: "I will check." } }]);
});

test("a model that cannot see pictures is told so, and the picture stays on the card", async () => {
  const asked = [];
  const answers = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "view_stage", input: {} }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "I can't see it." }] },
  ];
  const client = { messages: { create: async (request) => (asked.push(structuredClone(request)), answers.shift()) } };
  const result = await runAgent({
    client, model: "m", maxTokens: 4000, images: false, task: taskOf("Where is this?"),
    abilities: [standIns({ view_stage: async () => ({ image: Buffer.from("jpeg"), attachment: "![](attachment:1)" }) })],
  });
  assert.equal(asked[0].max_tokens, 4000);
  assert.match(asked[1].messages.at(-1).content[0].content, /cannot see pictures/);
  assert.deepEqual(result.attachments, ["![](attachment:1)"]);
});
