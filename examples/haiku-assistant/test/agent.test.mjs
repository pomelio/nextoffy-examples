import assert from "node:assert/strict";
import { test } from "node:test";
import { cardMarkdown, runAgent } from "../agent.mjs";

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
    client, model: "test", question: "What is on my calendar?", context: "anywhere",
    handlers: { list_calendar: async () => { throw new Error("scope_missing"); } },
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
    client, model: "test", question: "Find workspaces", context: "anywhere",
    handlers: { list_workspaces: async () => { calls++; return { data: [] }; } },
  }), /tool-use limit/);
  assert.equal(calls, 8);
});

test("a message produces a draft only when the model calls the draft tool", async () => {
  const { runDraftAgent } = await import("../agent.mjs");
  let count = 0;
  const make = (content) => ({ messages: { create: async () => ({ stop_reason: "tool_use", content }) } });
  await runDraftAgent({
    client: make([{ type: "tool_use", id: "draft", name: "prepare_reply", input: { text: "I will check." } }]),
    model: "test", text: "Can you check?", author: "Ava", read: async () => ({}),
    draft: async (text) => { assert.equal(text, "I will check."); count++; },
  });
  assert.equal(count, 1);
  await runDraftAgent({
    client: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "No reply needed." }] }) } },
    model: "test", text: "Thanks", author: "Ava", read: async () => ({}), draft: async () => { count++; },
  });
  assert.equal(count, 1);
});
