import assert from "node:assert/strict";
import { test } from "node:test";
import { runAgent, spoken } from "../agent.mjs";
import { askTools, chosen, questionCard, questionSkipped } from "../ask.mjs";
import { cardTools, describe } from "../cards.mjs";
import { handlersOf, standIns, taskOf } from "./helpers.mjs";

const formOf = (card) => JSON.parse(/```form\n(.*)\n```$/s.exec(card)[1]);

test("a question waits on a card, and keeps what it was for", async () => {
  const task = taskOf("给他发短信");
  const group = askTools({ task, language: "zh" });
  assert.equal(group.waiting(), null);
  const { ask_owner: ask } = handlersOf(group);
  assert.equal((await ask({ question: " 发给谁？\n" })).final, true);
  await assert.rejects(ask({ question: "内容？" }), /One question/);
  const { kind, pending, markdown } = group.waiting();
  assert.equal(kind, "ask");
  assert.deepEqual(pending, { question: "发给谁？", choices: [], task });
  assert.match(markdown(), /^# 发给谁？\n\n直接说出你的回答。\n\n/);
  assert.deepEqual(formOf(markdown()), { actions: [{ id: "skip", label: "算了", submit: false }] });
  assert.equal(spoken({ text: "给他发短信", answers: [{ question: "发给谁？", answer: "张三" }] }), "What they said:\n给他发短信\n\nYou asked: 发给谁？\nThey said: 张三");
});

test("likely answers are buttons, and none of them is primary", async () => {
  const group = askTools({ task: taskOf("x"), language: "en" });
  await handlersOf(group).ask_owner({ question: "Which?", choices: ["Tea", "Tea", " Eggs ", "Milk", "Bread"] });
  const { pending, markdown } = group.waiting();
  assert.deepEqual(formOf(markdown()).actions, [{ id: "answer-1", label: "Tea" }, { id: "answer-2", label: "Eggs" }, { id: "answer-3", label: "Milk" }, { id: "skip", label: "Never mind", submit: false }]);
  assert.equal(chosen(pending, "answer-2"), "Eggs");
  for (const other of ["answer-4", "answer-0", "skip"]) assert.equal(chosen(pending, other), null);
});

test("it stops asking after six answers", () => {
  const answers = Array(6).fill({ question: "?", answer: "!" });
  assert.deepEqual(askTools({ task: taskOf("x", answers), language: "en" }).tools, []);
});

test("every language has its words", () => {
  for (const language of ["en", "zh", "ja", "ko", "es", "fr", "de", "it", "xx"]) {
    for (const card of [questionCard({ question: "?", choices: [] }, language), questionSkipped(language)]) {
      assert.match(card, /^# .+\n\n/);
      assert.doesNotMatch(card, /undefined/);
    }
  }
});

test("the prompt speaks only of the tools that are there", async () => {
  const seen = [];
  const client = { messages: { create: async (request) => (seen.push(request), { stop_reason: "end_turn", content: [{ type: "text", text: "Hi" }] }) } };
  await runAgent({ client, model: "m", task: taskOf("x"), facts: ["Context: anywhere."],
    abilities: [{ guide: "No weather here.", tools: [] }, { ...standIns({ one: async () => ({}) }), guide: "Use one." }] });
  assert.match(seen[0].system, /Use one\.$/);
  assert.doesNotMatch(seen[0].system, /No weather/);
  assert.deepEqual(seen[0].tools, [{ name: "one", description: "one", input_schema: { type: "object" } }]);
  assert.equal(seen[0].messages[0].content, "Context: anywhere.\n\nWhat they said:\nx");
});

test("a card that waits is taken back together with its new version", async () => {
  const card = { card: "c", at: 1, kind: "message", language: "en", to: "Bob", body: "On my way" };
  const group = cardTools({ cards: [card] });
  assert.equal(describe([]), "");
  assert.match(describe([card]), /1\. \{"kind":"message","to":"Bob","body":"On my way"\}$/);
  const use = (id, name, input) => ({ type: "tool_use", id, name, input });
  let requests = 0;
  const client = { messages: { create: async () => (requests++, { stop_reason: "tool_use", content: [use("1", "withdraw_card", { number: 1 }), use("2", "again", {})] }) } };
  const { answer } = await runAgent({ client, model: "m", task: taskOf("make it ten minutes"), abilities: [group, standIns({ again: async () => ({ final: true }) })] });
  assert.equal(answer, null);
  assert.equal(requests, 1);
  assert.deepEqual(group.withdrawn, [card]);
  await assert.rejects(handlersOf(group).withdraw_card({ number: 2 }), /no such card/);
});

test("something else instead of an answer is a request of its own", async () => {
  const next = taskOf("What's the weather?");
  const group = askTools({ task: { ...taskOf("Text Bob", [{ question: "What?", answer: "What's the weather?" }]), next }, language: "en" });
  assert.equal(group.turned(), false);
  await handlersOf(group).ask_owner({ question: "What?" });
  assert.equal(JSON.stringify(group.waiting().pending).includes("next"), false);
  assert.equal((await handlersOf(group).new_request({})).final, true);
  assert.equal(group.turned(), true);
  assert.equal(handlersOf(askTools({ task: taskOf("x"), language: "en" })).new_request, undefined);
});

test("a question the model only wrote down can be answered too", () => {
  const group = askTools({ task: taskOf("Remind me about something"), language: "en" });
  assert.equal(group.asks("# Reminder\n\nIt is set."), false);
  assert.equal(group.asks(`${"word ".repeat(60)}?`), false);
  assert.equal(group.waiting(), null);
  assert.equal(group.asks("Sure!\nWhat should I remind you about?"), true);
  assert.equal(group.waiting().pending.question, "Sure! What should I remind you about?");
});
