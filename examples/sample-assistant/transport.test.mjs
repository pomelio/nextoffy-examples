import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { WebSocket } from "ws";

const app = "sample-app";
const secret = "only-used-by-the-local-test";
const installation = "installation-1";

function headers(payload) {
  const time = Math.floor(Date.now() / 1000);
  const mac = createHmac("sha256", secret).update(`${time}.${payload}`).digest("hex");
  return { "X-NextOffy-App": app, "X-NextOffy-Signature": `t=${time},v1=${mac}` };
}

test("signed Webhooks invoke GraphQL and the WebSocket carries meeting media", { timeout: 10_000 }, async (t) => {
  const calls = [];
  let receivedCommand;
  const command = new Promise((resolve) => { receivedCommand = resolve; });
  const graph = createServer(async (request, response) => {
    if (request.url === "/v1/messages") {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: "test", stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: "tool_test", name: "prepare_reply", input: { text: "Friday works." } }] }));
      return;
    }
    const chunks = [];
    for await (const part of request) chunks.push(part);
    const input = JSON.parse(Buffer.concat(chunks));
    calls.push({ path: request.url, authorization: request.headers.authorization, input });
    const data = calls.length === 1
      ? { exchangeBotToken: { accessToken: "test-token", expiresAt: new Date(Date.now() + 60_000).toISOString() } }
      : { botCommand: { suggestion: { id: "draft", status: "pending" } } };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data }));
    if (calls.length === 2) receivedCommand();
  });
  graph.listen(0, "127.0.0.1");
  t.after(() => graph.close());
  await once(graph, "listening");
  const child = spawn(process.execPath, ["bot.mjs"], {
    cwd: new URL(".", import.meta.url),
    env: { ...process.env, ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${graph.address().port}`, BOT_APP_ID: app, BOT_SECRET: secret, BOT_PORT: "0", NEXTOFFY_URL: `http://127.0.0.1:${graph.address().port}` },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill());
  const log = createInterface({ input: child.stdout });
  t.after(() => log.close());
  const [line] = await once(log, "line");
  const port = line.match(/port (\d+)/)?.[1];
  assert.ok(port, line);
  const http = `http://127.0.0.1:${port}`;
  const body = JSON.stringify({
    id: "42.0", seq: 42, type: "message.posted", installation,
    data: { text: "Can we meet on Friday?", message: "message-1", conversation: "chat-1" },
  });
  const post = (extra) => fetch(`${http}/events`, { method: "POST", headers: extra, body });
  assert.equal((await post({ "X-NextOffy-App": app })).status, 401);
  assert.equal((await post(headers(body))).status, 204);
  await command;
  assert.equal((await post(headers(body))).status, 204);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ path }) => path === "/graphql"));
  assert.equal(calls[0].input.variables.installation, installation);
  assert.equal(calls[1].authorization, "Bearer test-token");
  assert.equal(calls[1].input.variables.command, "suggestions.create");

  const ws = `ws://127.0.0.1:${port}`;
  const legacy = new WebSocket(`${ws}/nextoffy`);
  const [upgradeRequest, rejected] = await once(legacy, "unexpected-response");
  assert.equal(rejected.statusCode, 404);
  rejected.resume();
  upgradeRequest.destroy();

  const session = "meeting-session";
  const media = new WebSocket(`${ws}/media`, "nextoffy.media.1", {
    headers: { ...headers(`${installation}.${session}`), "X-NextOffy-Installations": installation, "X-NextOffy-Session": session },
  });
  t.after(() => media.terminate());
  await once(media, "open");
  media.send(new Uint8Array([1, 0, 0, 0]));
  media.send(JSON.stringify({ type: "stop" }));
  const [count] = await once(log, "line");
  assert.equal(count, "Media stopped after 1 audio frames");
  media.close();
  await once(media, "close");
});
