import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import Anthropic from "@anthropic-ai/sdk";
import { makeEventHandler } from "./agent.mjs";
import { botClient } from "../bot-graphql/client.mjs";
import { verifySignature, webhookHandler } from "../bot-graphql/webhook.mjs";

const { BOT_APP_ID: appId, BOT_SECRET: secret } = process.env;
if (!appId || !secret) throw new Error("Set BOT_APP_ID and BOT_SECRET");
const client = botClient({ appId, secret, origin: process.env.NEXTOFFY_URL ?? "http://localhost:53173" });

if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY");
const ai = new Anthropic();
const onEvent = makeEventHandler({ client, ai, model: process.env.ANTHROPIC_MODEL ?? "claude-haiku-5-5" });

const receive = webhookHandler({
  appId,
  verify: (signature, body) => verifySignature(secret, signature, body),
  onError: (error) => console.error(error.message),
  onEvent,
});

const mediaProtocol = "nextoffy.media.1";
const media = new WebSocketServer({
  noServer: true,
  maxPayload: 1024 * 1024,
  handleProtocols: (protocols) => protocols.has(mediaProtocol) ? mediaProtocol : false,
});
media.on("connection", (socket) => {
  let audioFrames = 0;
  socket.on("error", () => socket.terminate());
  socket.on("message", (message, binary) => {
    if (binary) {
      if (message[0] === 1 && message[1] === 0) audioFrames++;
      return;
    }
    try {
      const frame = JSON.parse(String(message));
      if (frame.type === "stop") console.log(`Media stopped after ${audioFrames} audio frames`);
    } catch {
      socket.close(1007, "invalid media message");
    }
  });
});

const server = createServer(async (request, response) => {
  if (!(await receive(request, response))) response.writeHead(404).end();
});
server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/media") return socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
  const installations = request.headers["x-nextoffy-installations"];
  const session = request.headers["x-nextoffy-session"];
  if (request.headers["x-nextoffy-app"] !== appId || !installations || !session ||
      !String(request.headers["sec-websocket-protocol"]).split(",").some((protocol) => protocol.trim() === mediaProtocol) ||
      !verifySignature(secret, request.headers["x-nextoffy-signature"], `${installations}.${session}`)) {
    return socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
  }
  media.handleUpgrade(request, socket, head, (link) => media.emit("connection", link));
});
const port = Number(process.env.BOT_PORT ?? 53700);
server.listen(port, "127.0.0.1", () => {
  console.log(`Sample Assistant listening on port ${server.address().port} for events and meeting media`);
});
