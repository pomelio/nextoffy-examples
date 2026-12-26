// What the owner is told when a call cannot be answered, and what is deleted
// when they uninstall the bot.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

import { Notices, missedText, missingKeys, missingText, refusedText, savedText, serviceText } from "../problems.mjs";
import { SettingsStore } from "../settings-store.mjs";

test("every language names what is missing or failed, with nothing left to fill in", () => {
  assert.deepEqual(missingKeys({}), ["Anthropic (Claude)", "ElevenLabs"]);
  assert.deepEqual(missingKeys({ anthropic_key: "a", elevenlabs_key: "b" }), []);
  for (const language of ["en", "zh", "zh-CN", "zh-TW", "ja", "es", undefined]) {
    const all = [
      missingText(language, missingKeys({})), savedText(language, ["ElevenLabs"]), missedText(language, ["ElevenLabs"], "Ann"), refusedText(language, ""),
      ...[401, 402, 429, 500, undefined].map((status) => serviceText(language, { service: "ElevenLabs", status })),
    ];
    for (const text of all) assert.doesNotMatch(text, /[{}]|undefined/);
  }
  assert.match(missingText("zh-CN", ["ElevenLabs"]), /没有保存 ElevenLabs 的 API key.*服务商设置/);
  assert.match(serviceText("en", { service: "ElevenLabs", status: 401 }), /refused your API key \(401\)/);
});

test("the same notice is not repeated within ten minutes; a failed one may be", async () => {
  let now = 0, broken = true;
  const sent = [];
  const notices = new Notices({ now: () => now, send: async (_, text) => { if (broken) throw new Error("asleep"); sent.push(text); } });
  assert.equal(await notices.tell("i", "missed", "a"), false);
  broken = false;
  assert.equal(await notices.tell("i", "missed", "b"), true);
  assert.equal(await notices.tell("i", "missed", "c"), false);
  assert.equal(await notices.tell("other", "missed", "d"), true);
  now = 10 * 60_000;
  assert.equal(await notices.tell("i", "missed", "e"), true);
  notices.forget("i", "missed");
  assert.equal(await notices.tell("i", "missed", "f"), true);
  assert.deepEqual(sent, ["b", "d", "e", "f"]);
});

test("the bot: a missing key is told in the app, and uninstalling deletes the keys", { timeout: 20_000 }, async (t) => {
  const app = "test-app", secret = "test-secret", installation = randomUUID(), able = randomUUID();
  const dir = await mkdtemp(join(tmpdir(), "phone-problems-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = Buffer.alloc(32, 7);
  const store = new SettingsStore({ dir, key });
  await store.update(installation, { anthropic_key: "mine", language: "zh" });
  await store.update(able, { anthropic_key: "mine", elevenlabs_key: "mine" });
  await mkdir(join(dir, "greetings", installation), { recursive: true });
  await writeFile(join(dir, "greetings", installation, "x.pcm"), "x");

  const commands = [];
  const mock = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    const send = (answer) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
    if (body.query.includes("exchangeBotToken")) return send({ data: { exchangeBotToken: { accessToken: "token", expiresAt: "2100-01-01T00:00:00Z" } } });
    const { command, parameters } = body.variables;
    commands.push({ command, ...parameters });
    if (command === "calls.answer") return send({ errors: [{ message: "delegation_required" }] });
    return send({ data: { botCommand: {} } });
  });
  mock.listen(0, "127.0.0.1"); await once(mock, "listening");
  t.after(() => { mock.closeAllConnections(); mock.close(); });

  const bot = spawn(process.execPath, [new URL("../bot.mjs", import.meta.url).pathname], { env: {
    PATH: process.env.PATH, BOT_PORT: "0", BOT_APP_ID: app, BOT_SECRET: secret, SETTINGS_DIR: dir, SETTINGS_KEY: key.toString("base64"),
    NEXTOFFY_URL: `http://127.0.0.1:${mock.address().port}`,
  }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => bot.kill());
  const lines = createInterface({ input: bot.stdout }); t.after(() => lines.close());
  const port = await new Promise((resolve) => lines.on("line", (line) => {
    const m = /Phone Assistant on http:\/\/127\.0\.0\.1:(\d+)/.exec(line); if (m) resolve(m[1]);
  }));
  const deliver = async (to, type, data) => {
    const body = JSON.stringify({ installation: to, id: randomUUID(), type, data });
    const seconds = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex");
    const response = await fetch(`http://127.0.0.1:${port}/events`, { method: "POST", body, headers: { "x-nextoffy-app": app, "x-nextoffy-signature": `t=${seconds},v1=${signature}` } });
    assert.equal(response.status, 204);
  };
  const count = (n) => t.waitFor(() => assert.equal(commands.length, n), { timeout: 5000 });

  await deliver(installation, "installation.changed", { state: "active", delegation: ["calls"] });
  await count(1);
  assert.equal(commands[0].command, "owner.notify");
  assert.match(commands[0].text, /没有保存 ElevenLabs 的 API key/);
  assert.doesNotMatch(commands[0].text, /Anthropic/);

  await deliver(installation, "call.ringing", { call: randomUUID(), caller: { name: "Ann" } });
  await count(2);
  assert.match(commands[1].text, /^Ann 来电，我没能接听/);

  // With both keys it tries; when NextOffy refuses, the owner hears about it.
  await deliver(able, "call.ringing", { call: randomUUID(), caller: { name: "Ann" } });
  await count(4);
  assert.deepEqual(commands.slice(2).map(({ command }) => command), ["calls.answer", "owner.notify"]);
  assert.match(commands[3].text, /Ann called, but I could not pick up/);

  await deliver(installation, "installation.changed", { state: "uninstalled", delegation: [] });
  const gone = (path) => access(path).then(() => false, () => true);
  await t.waitFor(async () => assert.ok(await gone(join(dir, `${installation}.json`)) && await gone(join(dir, "greetings", installation))), { timeout: 5000 });
  assert.equal(await gone(join(dir, `${able}.json`)), false);
});
