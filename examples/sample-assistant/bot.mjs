import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { botClient } from "../bot-graphql/client.mjs";
import { verifySignature, webhookHandler } from "../bot-graphql/webhook.mjs";

const { BOT_APP_ID: appId, BOT_SECRET: secret } = process.env;
if (!appId || !secret) throw new Error("Set BOT_APP_ID and BOT_SECRET");
const client = botClient({ appId, secret, origin: process.env.NEXTOFFY_URL ?? "http://localhost:53173" });

async function onEvent({ type, installation, data }) {
  const command = (name, parameters) => client.command(name, { installation, ...parameters });
  switch (type) {
    case "message.posted":
      if (data.text?.trim()) {
        await command("messages.send", {
          conversation: data.conversation,
          reply_to: data.message,
          text: "Thanks for the message. I'll get back to you.",
        });
      }
      break;
    case "meeting.owner_joined":
      await command("assist.card", {
        meeting: data.meeting,
        markdown: "# Sample Assistant\n\nI can receive meeting audio while Audio is on.",
      });
      break;
    case "copilot.asked":
      await command("assist.card", {
        reply_to: data.ask,
        ...(data.meeting ? { meeting: data.meeting } : {}),
        ...(data.conversation ? { conversation: data.conversation } : {}),
        markdown: [
          "# Sample answer",
          "",
          `You asked: **“${String(data.text).slice(0, 200)}”**. This sample uses no AI.`,
          "",
          "```form",
          JSON.stringify({
            fields: [{ id: "note", kind: "text", label: "Anything to add?", placeholder: "Optional" }],
            actions: [
              { id: "thanks", label: "Thanks", style: "primary" },
              { id: "later", label: "Not now", submit: false },
            ],
          }),
          "```",
        ].join("\n"),
      });
      break;
    case "card.submitted":
      await command("assist.card_update", {
        card: data.card,
        markdown: `# Thanks\n\nGot your answer (${data.action}).`,
      });
      break;
  }
}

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
