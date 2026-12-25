// Haiku Assistant understands typed questions only: it refuses private
// calls and never downloads a voice question, so it needs no speech key.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { WebSocket } from "ws";

test("haiku: no private calls, and voice questions are asked to be typed", { timeout: 20_000 }, async (t) => {
  const app = "test-app", secret = "test-secret", installation = randomUUID();
  const commands = [], requests = [];
  const mock = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    const send = (answer) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
    if (req.url === "/v1/messages") { requests.push(body); return res.writeHead(500).end(); }
    if (body.query.includes("exchangeBotToken")) return send({ data: { exchangeBotToken: { accessToken: installation, expiresAt: "2100-01-01T00:00:00Z" } } });
    commands.push({ name: body.variables.command, params: body.variables.parameters });
    return send({ data: { botCommand: {} } });
  });
  mock.listen(0, "127.0.0.1"); await once(mock, "listening");
  t.after(() => { mock.closeAllConnections(); mock.close(); });
  const origin = `http://127.0.0.1:${mock.address().port}`;
  const bot = spawn(process.execPath, [new URL("../bot.mjs", import.meta.url).pathname], { env: {
    PATH: process.env.PATH, BOT_PORT: "0", BOT_APP_ID: app, BOT_SECRET: secret, SETTINGS_KEY: Buffer.alloc(32, 7).toString("base64"),
    ANTHROPIC_BASE_URL: origin, NEXTOFFY_URL: origin,
  }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => bot.kill());
  const logs = createInterface({ input: bot.stdout }); t.after(() => logs.close());
  let port; for await (const line of logs) { const m = /Haiku assistant on http:\/\/127\.0\.0\.1:(\d+)/.exec(line); if (m) { port = Number(m[1]); break; } }
  assert.ok(port); bot.stdout.resume();
  const seconds = Math.floor(Date.now() / 1000);

  // A private call (media.2) is refused even when correctly signed.
  const session = randomUUID();
  const sig = createHmac("sha256", secret).update(`${seconds}.${installation}.${session}`).digest("hex");
  const ws = new WebSocket(`ws://127.0.0.1:${port}/media`, "nextoffy.media.2", { headers: {
    "x-nextoffy-app": app, "x-nextoffy-session": session, "x-nextoffy-installations": installation,
    "x-nextoffy-signature": `t=${seconds},v1=${sig}`,
  } });
  const [, refused] = await once(ws, "unexpected-response");
  assert.equal(refused.statusCode, 401);
  refused.destroy();

  // A voice-only question: a card asks for a typed one; nothing is downloaded.
  const event = JSON.stringify({ installation, id: "ask-voice", type: "copilot.asked",
    data: { ask: "ask-voice", context: "chat", conversation: randomUUID(), audio: { file: randomUUID(), content_type: "audio/mp4" } } });
  const signature = createHmac("sha256", secret).update(`${seconds}.${event}`).digest("hex");
  const response = await fetch(`http://127.0.0.1:${port}/events`, { method: "POST", body: event,
    headers: { "x-nextoffy-app": app, "x-nextoffy-signature": `t=${seconds},v1=${signature}` } });
  assert.equal(response.status, 204);
  await t.waitFor(() => assert.ok(commands.some(({ name }) => name === "assist.card")), { timeout: 6000 });
  assert.deepEqual(commands.map(({ name }) => name), ["assist.card"]);
  assert.equal(commands[0].params.reply_to, "ask-voice");
  assert.match(commands[0].params.markdown, /type your question/i);
  assert.equal(requests.length, 0);
});
