#!/usr/bin/env node
// A NextOffy voice bot (docs/bot-platform.md, "The Cockpit by voice").
//
// Explicit owner questions are handled by the model using authorized tools.
// Stage images are captured only when the owner asks for them.

import { botClient } from "../bot-graphql/client.mjs";
import { webhookHandler } from "../bot-graphql/webhook.mjs";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import { WebSocketServer } from "ws";

import { photoCard, problemCard, refusalText, verifySignature, videoCard } from "./lib.mjs";
import { stillOf } from "./still.mjs";
import { describePhoto, runVoiceAgent } from "./intent.mjs";
import { transcribe } from "./stt.mjs";

const PORT = Number(process.env.BOT_PORT ?? 53720);
const SECRET = process.env.BOT_SECRET;
if (!SECRET) throw new Error("Set BOT_SECRET to the app signing secret");
/** How long to wait for the owner's camera. */
const CAPTURE_WAIT_MS = 25_000;
// NextOffy takes PNG, JPEG, WebP or GIF icons (icon.svg is the source;
// icon.png is it rendered at 256 × 256).
const ICON = readFileSync(new URL("./icon.png", import.meta.url));

const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

/** Photo and clip requests waiting for `owner.captured`, by request id. */
const captures = new Map();

function eventHandler(call) {
  /** A file the owner shared with the bot (its recording, a photo). */
  async function download(installation, file) {
    const { url } = await call("files.download", { installation, file });
    const response = await fetch(url);
    if (!response.ok) throw new Error(`download answered ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  async function card(installation, markdown, where) {
    return call("assist.card", { installation, markdown, ...where });
  }

  /** Ask for a photo or a clip (`seconds`) through the owner's camera, then
   * show it on a card. */
  async function capture(installation, where, question, shot) {
    const video = shot.kind === "video";
    let request;
    try {
      ({ request } = await call("owner.capture", { installation, ...shot }));
    } catch (error) {
      log(`${shot.kind} refused: ${error.message}`);
      await card(
        installation,
        problemCard(video ? "No video" : "No photo", refusalText(error.message, false, video)),
        where,
      ).catch(() => undefined);
      return;
    }
    // A clip takes its length, then the upload.
    const wait = CAPTURE_WAIT_MS + (video ? shot.seconds * 1000 + 15_000 : 0);
    const captured = await new Promise((resolve) => {
      captures.set(request, resolve);
      setTimeout(() => {
        if (captures.delete(request)) resolve({ error: "timeout" });
      }, wait);
    });
    if (!captured.file) {
      log(`no ${shot.kind}: ${captured.error}`);
      await card(
        installation,
        problemCard(
          video ? "No video" : "No photo",
          `Nothing was ${video ? "recorded" : "taken"}: the stage may have no picture yet. Try again in the meeting.`,
        ),
        where,
      ).catch(() => undefined);
      return;
    }
    let description = null;
    try {
      const bytes = await download(installation, captured.file);
      const picture = video ? await stillOf(bytes, Math.min(1, (captured.seconds ?? shot.seconds) / 2)) : bytes;
      if (picture) description = await describePhoto(picture, question, log, shot.kind);
    } catch (error) {
      log(`could not look at the ${shot.kind}: ${error.message}`);
    }
    const markdown = video
      ? videoCard({ file: captured.file, seconds: shot.seconds, description })
      : photoCard({ file: captured.file, description });
    const shown = await card(installation, markdown, where);
    log(`${shot.kind} card ${shown.card}`);
  }

  /** A question from the owner's Cockpit (voice, text or both). */
  async function onAsked(event) {
    const installation = event.installation;
    const { ask, meeting, conversation, audio } = event.data;
    const where = { reply_to: ask, ...(meeting ? { meeting } : {}), ...(conversation ? { conversation } : {}) };
    let text = String(event.data.text ?? "").trim();
    if (audio?.file) {
      try {
        const heard = await transcribe(await download(installation, audio.file), audio.content_type);
        log(`heard: ${heard.slice(0, 120)}`);
        await call("cockpit.transcript", { installation, ask, text: heard || "…" });
        text = [text, heard].filter(Boolean).join("\n");
      } catch (error) {
        log(`speech to text failed: ${error.message}`);
        await card(installation, problemCard("Sorry", "I could not understand the recording. Please try again or type it."), where).catch(() => undefined);
        return;
      }
    }
    if (!text) {
      await card(installation, problemCard("Sorry", "I heard nothing. Please try again."), where).catch(() => undefined);
      return;
    }
    try {
      const result = await runVoiceAgent({ text, capture: (shot) => capture(installation, where, text, shot) });
      if (!result.captured) await card(installation, /^#\s/.test(result.answer) ? result.answer : `# Answer\n\n${result.answer}`, where);
    } catch (error) {
      log(`model failed: ${error.message}`);
      await card(installation, problemCard("Unable to answer", "The assistant could not complete this request. Please try again."), where).catch(() => undefined);
    }
  }

  return (event) => {
    if (event.type === "cockpit.asked") void onAsked(event).catch((error) => log(`question failed: ${error.message}`));
    else if (event.type === "owner.captured") {
      const resolve = captures.get(event.data.request);
      if (resolve) {
        captures.delete(event.data.request);
        resolve(event.data);
      }
    } else log(`event ${event.type}`);
  };
}

/** The media channel beside the owner in a meeting: the bot only listens. */
function listen(socket) {
  let frames = 0;
  socket.on("message", (data, isBinary) => {
    if (isBinary) {
      frames += 1;
      return;
    }
    try {
      const message = JSON.parse(String(data));
      if (message.type === "start") log(`beside the owner in "${message.title ?? ""}"`);
      if (message.type === "stop") log(`left the meeting (${message.reason ?? ""}); heard ${frames} frames`);
    } catch {
      // Ignore.
    }
  });
}

const appId = process.env.BOT_APP_ID;
const privateKeyPath = process.env.BOT_PRIVATE_KEY_FILE;
const privateKey = privateKeyPath ? readFileSync(privateKeyPath) : undefined;
const { command: call } = botClient({
  appId, secret: SECRET, privateKey, origin: process.env.NEXTOFFY_URL ?? "http://localhost:53173",
});
const receiveEvent = webhookHandler({
  appId,
  verify: (signature, body) => verifySignature(SECRET, signature, body),
  onEvent: eventHandler(call),
  onError: (error) => log(`event handler failed: ${error.message}`),
});

const server = createServer(async (request, response) => {
  if (await receiveEvent(request, response)) return;
  if (request.url === "/icon.png" || request.url === "/voice/icon.png") {
    response.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" }).end(ICON);
    return;
  }
  response.writeHead(404).end("Not found\n");
});
const media = new WebSocketServer({ noServer: true, handleProtocols: (protocols) => (protocols.has("nextoffy.media.1") ? "nextoffy.media.1" : false) });

server.on("upgrade", (request, socket, head) => {
  const installations = String(request.headers["x-nextoffy-installations"] ?? "");
  if ((request.url ?? "").startsWith("/media")) {
    const session = String(request.headers["x-nextoffy-session"] ?? "");
    if (!verifySignature(SECRET, request.headers["x-nextoffy-signature"], `${installations}.${session}`)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    media.handleUpgrade(request, socket, head, listen);
    return;
  }
  socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
});

server.listen(PORT, "127.0.0.1", () => {
  log(`voice bot on http://127.0.0.1:${PORT}/events (speech to text: ${process.env.STT_PROVIDER ?? "local"})`);
});
