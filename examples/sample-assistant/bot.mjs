import { createServer } from "node:http";
import { botClient } from "../bot-graphql/client.mjs";
import { verifySignature, webhookHandler } from "../bot-graphql/webhook.mjs";

const { BOT_APP_ID: appId, BOT_SECRET: secret } = process.env;
if (!secret) throw new Error("Set BOT_SECRET to the app signing secret");
const client = botClient({ appId, secret, origin: process.env.NEXTOFFY_URL ?? "http://localhost:53173" });
const receive = webhookHandler({
  appId,
  verify: (signature, body) => verifySignature(secret, signature, body),
  onError: (error) => console.error(error.message),
  async onEvent(event) {
    if (event.type !== "message.posted" || !event.data.text?.trim()) return;
    await client.command("messages.send", {
      installation: event.installation,
      conversation: event.data.conversation,
      reply_to: event.data.message,
      text: "Thanks for the message. I'll get back to you.",
    });
  },
});

const port = Number(process.env.BOT_PORT ?? 53700);
createServer(async (request, response) => {
  if (!(await receive(request, response))) response.writeHead(404).end();
}).listen(port, "127.0.0.1", () => {
  console.log(`Sample Assistant listening for NextOffy events on port ${port}`);
});
