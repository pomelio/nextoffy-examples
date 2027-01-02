import assert from "node:assert/strict";
import { test } from "node:test";
import { runAgent } from "../agent.mjs";
import { messageCard, messageDone, messageTools } from "../messages.mjs";
import { handlersOf, taskOf } from "./helpers.mjs";

const LANGUAGES = ["en", "zh", "ja", "ko", "es", "fr", "de", "it"];
const formOf = (card) => JSON.parse(/```form\n(.*)\n```$/s.exec(card)[1]);

test("a text message waits on a card that opens it on the owner's device", async () => {
  const question = "给“张三”发短信，告诉他我马上到了";
  const messages = messageTools({ said: question, language: "zh" });
  let turns = 0;
  const client = { messages: { create: async () => {
    turns += 1;
    return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "prepare_text_message", input: { to: "张三", body: " 我马上到了。 " } }] };
  } } };
  const { answer } = await runAgent({ client, model: "m", task: taskOf(question), abilities: [messages] });
  assert.equal(answer, null);
  assert.equal(turns, 1);
  const waiting = messages.waiting();
  assert.deepEqual(waiting.pending, { what: "message", to: "张三", body: "我马上到了。" });
  const card = waiting.markdown(answer);
  assert.match(card, /^# 给张三的短信\n\n还没有发送/);
  assert.deepEqual(formOf(card), {
    fields: [{ id: "to", kind: "text", label: "收件人", default: "张三" }, { id: "body", kind: "textarea", label: "内容", default: "我马上到了。" }],
    actions: [{ id: "open", label: "打开短信", style: "primary", compose: "message" }, { id: "skip", label: "不用了", submit: false }],
  });
});

test("an e-mail has a subject, in every language", async () => {
  const group = messageTools({ said: "Email my son's school that he is ill and stays home" });
  const { prepared } = group;
  const handlers = handlersOf(group);
  assert.equal(group.waiting(), null);
  await assert.rejects(handlers.prepare_email({ to: "my son's school", body: "x" }), /`subject` is missing/);
  await handlers.prepare_email({ to: "my son's school", subject: "Absent today", body: "Hello,\n\nMy son [name] is ill." });
  await assert.rejects(handlers.prepare_text_message({ to: "Ann", body: "Hi" }), /One message at a time/);
  for (const language of LANGUAGES) {
    const card = messageCard(prepared[0], language);
    assert.deepEqual(formOf(card).fields.map(({ id }) => id), ["to", "subject", "body"]);
    assert.equal(formOf(card).actions[0].compose, "email");
    for (const words of [card, ...["sent", "opened", null].map((outcome) => messageDone(prepared[0], outcome, language))]) {
      assert.match(words, /^# .+\n\n/);
      assert.doesNotMatch(words, /undefined|\{to\}/);
    }
  }
});

test("only the owner gives a number or an address", async () => {
  const to = async (question, value) => handlersOf(messageTools({ said: question })).prepare_text_message({ to: value, body: "Hi" });
  await assert.rejects(to("Text Bob", "+61 400 123 456"), /did not give this number/);
  await assert.rejects(to("Text Bob", "Bob <bob@example.com>"), /did not give this number/);
  await to("Text 0400 123-456 that I'm late", "0400123456");
  await to("Mail Bob@Example.com", "bob@example.com");
  await to("Text room 12", "room 12");
});

test("only the device says it was sent", () => {
  assert.match(messageDone({ to: "John" }, "sent", "en"), /^# Sent to John/);
  const opened = messageDone({ to: "John # **x**" }, "opened", "en");
  assert.match(opened, /^# Opened for John x\n\n.*can't see whether it was sent/);
  assert.match(messageDone({ to: "John" }, null, "en"), /^# Not sent/);
});
