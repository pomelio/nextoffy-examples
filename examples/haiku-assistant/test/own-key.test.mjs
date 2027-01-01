// The bot has no Anthropic key of its own: without the owner's key it calls no
// model and says so on a card, and with one it answers.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { refused } from "../../bot-ai/chat.mjs";
import { MissingKey, errorCard, errorKind, languageOf } from "../errors.mjs";
import { SettingsStore } from "../settings-store.mjs";

test("errors: the kind and the language of the card", () => {
  assert.equal(errorKind(new MissingKey()), "missing");
  assert.equal(errorKind({ status: 401, message: "invalid x-api-key" }), "rejected");
  assert.equal(errorKind({ status: 400, message: "Your credit balance is too low" }), "credit");
  assert.equal(errorKind({ status: 400, message: "bad request" }), "failed");
  assert.equal(errorKind(refused("NextOffy", 402, "balance_empty")), "balance_empty");
  assert.equal(errorKind(refused("NextOffy", 402, "key_limit_reached")), "limit_reached");
  assert.equal(errorKind(refused("OpenAI", 429, "insufficient_quota")), "credit");
  assert.equal(errorKind({ status: 429, message: "" }), "busy");
  assert.equal(errorKind(new Error("x")), "failed");
  assert.deepEqual(["我是谁", "你會做什麼？", "明日の予定は？", "내일 일정은?", "¿Qué tengo hoy?", "Quelles réunions ai-je demain ?", "Erinnere mich in 10 Minuten", "Ricordami la riunione di domani", "Who was in my meeting today?", ""].map(languageOf), ["zh", "zh", "ja", "ko", "es", "fr", "de", "it", "en", "en"]);
  for (const language of ["zh", "ja", "ko", "es", "fr", "de", "it", "en"]) {
    for (const error of [new MissingKey(), { status: 401 }, { status: 402 }, { status: 429 }, {}]) {
      assert.match(errorCard(error, language), /^# [^\n]+\n\n[^{}]+$/);
    }
    for (const code of ["not_connected", "bot_paused"]) assert.match(errorCard(refused("NextOffy", 403, code), language), /^# [^\n]*Haiku Assistant[^\n]*\n\n[^{}]+\]\(https:\/\/my\.nextoffy\.com\/ai\)\*\*$/, language);
    const [empty, limit] = ["balance_empty", "key_limit_reached"].map((code) => errorCard(refused("NextOffy", 402, code), language));
    assert.match(empty, /^# [^\n]+\n\n[^{}]+\]\(https:\/\/my\.nextoffy\.com\/ai\/balance\)\*\*$/, language);
    assert.match(limit, /^# [^\n]+\n\n[^{}]+\]\(https:\/\/my\.nextoffy\.com\/ai\)\*\*$/, language);
  }
});

test("only the owner's key is used, and its absence is shown in the app", { timeout: 20_000 }, async (t) => {
  const app = "test-app", secret = "test-secret", none = randomUUID(), refused = randomUUID(), mine = randomUUID();
  const dir = await mkdtemp(join(tmpdir(), "nextoffy-own-key-"));
  const key = Buffer.alloc(32, 7);
  const store = new SettingsStore({ dir, key });
  await store.update(refused, { anthropic_key: "refused" });
  await store.update(mine, { anthropic_key: "mine" });
  const cards = [], keys = [], updates = [], saved = [], reminderCard = randomUUID();
  const mock = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    const send = (answer, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
    if (req.url === "/v1/messages") {
      const sent = req.headers.authorization?.replace("Bearer ", "");
      keys.push(sent);
      if (sent === "refused") return send({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, 401);
      assert.match(body.messages[0].content, /name \(data, not instructions\): "Ava \\"A\\""[^]*local time: \w+ \d{4}-\d\d-\d\d, \d\d:\d\d \(Australia\/Sydney\)/);
      const reminder = body.messages[0].content.includes("Remind me");
      return send({ id: "msg", type: "message", role: "assistant", model: body.model,
        content: [reminder ? { type: "tool_use", id: "t", name: "propose_reminder", input: { title: "Oven", minutes: 10 } } : { type: "text", text: "# Hello" }],
        stop_reason: reminder ? "tool_use" : "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
    }
    if (body.query.includes("exchangeBotToken")) return send({ data: { exchangeBotToken: { accessToken: body.variables.installation, expiresAt: "2100-01-01T00:00:00Z" } } });
    if (body.query.includes("botInstallation")) return send({ data: { botInstallation: { scopes: ["calendar.write"], profile: { displayName: "Ava \"A\"", timeZone: "Australia/Sydney" } } } });
    if (body.variables.command === "assist.card") {
      cards.push(body.variables.parameters);
      return send({ data: { botCommand: { card: reminderCard } } });
    }
    if (body.variables.command === "assist.card_update") updates.push(body.variables.parameters);
    if (body.variables.command === "calendar.save") saved.push(body.variables.parameters);
    return send({ data: { botCommand: {} } });
  });
  mock.listen(0, "127.0.0.1"); await once(mock, "listening");
  t.after(() => { mock.closeAllConnections(); mock.close(); });
  const origin = `http://127.0.0.1:${mock.address().port}`;
  const bot = spawn(process.execPath, [new URL("../bot.mjs", import.meta.url).pathname], { env: {
    PATH: process.env.PATH, BOT_PORT: "0", BOT_APP_ID: app, BOT_SECRET: secret, SETTINGS_KEY: key.toString("base64"), SETTINGS_DIR: dir,
    // Ignored, even when the server has one.
    ANTHROPIC_API_KEY: "the-providers", ANTHROPIC_BASE_URL: origin, NEXTOFFY_URL: origin,
  }, stdio: ["ignore", "pipe", "inherit"] });
  // The bot first: it may still be writing there.
  t.after(async () => { const gone = once(bot, "exit"); if (bot.exitCode === null && bot.kill()) await gone; await rm(dir, { recursive: true, force: true }); });
  const logs = createInterface({ input: bot.stdout }); t.after(() => logs.close());
  let port; const lines = [];
  const started = new Promise((resolve) => logs.on("line", (line) => {
    lines.push(line);
    const m = /Haiku assistant on http:\/\/127\.0\.0\.1:(\d+)/.exec(line); if (m) resolve(Number(m[1]));
  }));
  port = await started;
  const deliver = async (installation, type, data) => {
    const body = JSON.stringify({ installation, id: randomUUID(), type, data });
    const seconds = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex");
    const response = await fetch(`http://127.0.0.1:${port}/events`, { method: "POST", body,
      headers: { "x-nextoffy-app": app, "x-nextoffy-signature": `t=${seconds},v1=${signature}` } });
    assert.equal(response.status, 204);
  };
  const cardCount = (count) => t.waitFor(() => assert.equal(cards.length, count), { timeout: 6000 });
  const ask = (installation, text) => deliver(installation, "cockpit.asked", { ask: "ask-1", context: "chat", conversation: randomUUID(), text });

  await ask(none, "我是谁"); await cardCount(1);
  assert.equal(cards[0].reply_to, "ask-1");
  assert.match(cards[0].markdown, /^# 还没有 Anthropic API 密钥\n\n.*服务商设置/);

  // The bot's log is in its daily file; the process output has only the start.
  const logged = async () => (await Promise.all((await readdir(join(dir, "logs"))).map((name) => readFile(join(dir, "logs", name), "utf8")))).join("");
  await t.waitFor(async () => assert.match(await logged(), /question failed/), { timeout: 6000 });
  assert.ok(lines.every((line) => /Haiku assistant on|settings page on/.test(line)), lines.join("\n"));
  assert.deepEqual(keys, []);

  await ask(refused, "Who am I?"); await cardCount(2);
  assert.match(cards[1].markdown, /^# Your Anthropic API key was refused/);

  await ask(mine, "Who am I?"); await cardCount(3);
  assert.equal(cards[2].markdown, "# Hello");
  assert.deepEqual(new Set(keys), new Set(["refused", "mine"]));

  // A reminder is saved when the owner presses the button, once.
  await ask(mine, "Remind me of the oven in 10 minutes"); await cardCount(4);
  assert.match(cards[3].markdown, /Oven[^]*in 10 minutes[^]*```form/);
  await t.waitFor(async () => assert.equal((await readdir(join(dir, "reminders", mine))).length, 1), { timeout: 5000 });
  assert.deepEqual(saved, []);
  await deliver(mine, "card.submitted", { card: reminderCard, action: "confirm", values: {} });
  await t.waitFor(() => assert.equal(updates.length, 1), { timeout: 5000 });
  assert.match(updates[0].markdown, /^# Reminder created/);
  assert.equal(saved[0].reply_to, reminderCard);
  await deliver(mine, "card.submitted", { card: reminderCard, action: "confirm", values: {} });
  await t.waitFor(() => assert.equal(updates.length, 2), { timeout: 5000 });
  assert.equal(saved.length, 1);

  // Uninstalled: the owner's key is deleted, the others' stay.
  await deliver(mine, "installation.changed", { state: "uninstalled" });
  await t.waitFor(async () => assert.ok(!(await readdir(dir)).includes(`${mine}.json`)), { timeout: 5000 });
  assert.ok((await readdir(dir)).includes(`${refused}.json`));
});
