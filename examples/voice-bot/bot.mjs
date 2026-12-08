#!/usr/bin/env node
// A NextOffy voice bot (docs/bot-platform.md, "Voice copilot").
//
// Its owner wakes it from the bot ball and talks to it: a voice recording
// (or typed text) arrives as `copilot.asked`. The bot downloads the
// recording (`files.download`), turns it into text with its own speech to
// text (Whisper on this machine, or ElevenLabs; see stt.mjs), tells
// NextOffy what it understood (`copilot.transcript`), and works out what
// the owner wants with Claude Haiku (intent.mjs). "拍摄一张照片" / "take a
// photo": it asks NextOffy for a photo of the meeting's stage the owner sees
// (`owner.capture`), waits for `owner.captured`, describes the photo and
// answers with a Markdown card showing it, with "Take another" and "Done".
// "请录制三秒视频" / "record a 3 second video": the same with a clip
// (`owner.capture {kind: "video", seconds}`), described from one frame.
// Anything else: a Markdown card with the answer. Everything is in the
// owner's history in NextOffy; the bot itself keeps nothing.
//
//   cp .env.example .env    # BOT_SECRET, ANTHROPIC_API_KEY, STT_PROVIDER
//   npm install && npm start

import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import { WebSocketServer } from "ws";

import { languageOf, photoCard, problemCard, refusalText, verifySignature, videoCard } from "./lib.mjs";
import { stillOf } from "./still.mjs";
import { describePhoto, understand } from "./intent.mjs";
import { transcribe } from "./stt.mjs";

const PORT = Number(process.env.BOT_PORT ?? 53720);
const SECRET = process.env.BOT_SECRET;
if (!SECRET) throw new Error("Set BOT_SECRET to the app signing secret");
/** How long to wait for the owner's camera. */
const CAPTURE_WAIT_MS = 25_000;
const ICON = readFileSync(new URL("./icon.svg", import.meta.url));

const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

/** Photo and clip requests waiting for `owner.captured`, by request id. */
const captures = new Map();
/** Cards with "Take another" / "Record another", by card id: what to do again. */
const captureCards = new Map();

/** One control channel from NextOffy. */
function serve(socket) {
  let nextId = 1;
  const pending = new Map();
  const send = (message) => socket.send(JSON.stringify(message));
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ jsonrpc: "2.0", id, method, params });
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`${method} timed out`));
      }, 20_000);
    });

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
  async function capture(installation, where, language, shot) {
    const zh = language === "zh";
    const video = shot.kind === "video";
    let request;
    try {
      ({ request } = await call("owner.capture", { installation, ...shot }));
    } catch (error) {
      log(`${shot.kind} refused: ${error.message}`);
      await card(
        installation,
        problemCard(zh ? (video ? "录不了视频" : "拍不了照片") : video ? "No video" : "No photo", refusalText(error.message, zh, video)),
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
          zh ? (video ? "没有录到" : "没有拍到") : video ? "No video" : "No photo",
          zh
            ? `没有${video ? "录到视频" : "拍到照片"}：舞台上可能还没有画面。请在会议里再试一次。`
            : `Nothing was ${video ? "recorded" : "taken"}: the stage may have no picture yet. Try again in the meeting.`,
        ),
        where,
      ).catch(() => undefined);
      return;
    }
    let description = null;
    try {
      const bytes = await download(installation, captured.file);
      const picture = video ? await stillOf(bytes, Math.min(1, (captured.seconds ?? shot.seconds) / 2)) : bytes;
      if (picture) description = await describePhoto(picture, language, log, shot.kind);
    } catch (error) {
      log(`could not look at the ${shot.kind}: ${error.message}`);
    }
    const markdown = video
      ? videoCard({ file: captured.file, seconds: shot.seconds, description, language })
      : photoCard({ file: captured.file, description, language });
    const shown = await card(installation, markdown, where);
    captureCards.set(shown.card, { installation, where, language, shot });
    log(`${shot.kind} card ${shown.card}`);
  }

  /** A question from the owner's bot ball (voice, text or both). */
  async function onAsked(event) {
    const installation = event.installation;
    const { ask, meeting, conversation, audio } = event.data;
    const where = { reply_to: ask, ...(meeting ? { meeting } : {}), ...(conversation ? { conversation } : {}) };
    let text = String(event.data.text ?? "").trim();
    if (audio?.file) {
      try {
        const heard = await transcribe(await download(installation, audio.file), audio.content_type);
        log(`heard: ${heard.slice(0, 120)}`);
        await call("copilot.transcript", { installation, ask, text: heard || "…" });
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
    const language = languageOf(text);
    const intent = await understand(text, log);
    if (intent.action === "take_photo") return capture(installation, where, language, { kind: "photo" });
    if (intent.action === "record_video") return capture(installation, where, language, { kind: "video", seconds: intent.seconds });
    await card(installation, intent.markdown, where).catch((error) => log(`the answer was not shown: ${error.message}`));
  }

  socket.on("message", (data) => {
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (message.method === "event") {
      const event = message.params;
      send({ jsonrpc: "2.0", method: "ack", params: { installation: event.installation, seq: event.seq } });
      if (event.type === "copilot.asked") void onAsked(event).catch((error) => log(`question failed: ${error.message}`));
      else if (event.type === "owner.captured") {
        const resolve = captures.get(event.data.request);
        if (resolve) {
          captures.delete(event.data.request);
          resolve(event.data);
        }
      } else if (event.type === "card.submitted") {
        const again = captureCards.get(event.data.card);
        if (again && event.data.action === "again") void capture(again.installation, again.where, again.language, again.shot);
      } else log(`event ${event.type}`);
    } else if (message.method === "welcome") {
      log(`welcome: ${message.params.installations.length} installation(s)`);
    } else if (message.method === "goodbye") {
      log(`goodbye: ${message.params?.reason ?? ""}`);
    } else if (message.id !== undefined && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  });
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

const server = createServer((request, response) => {
  if (request.url === "/icon.svg" || request.url === "/voice/icon.svg") {
    response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" }).end(ICON);
    return;
  }
  response.writeHead(426).end("WebSocket only\n");
});
const control = new WebSocketServer({ noServer: true, handleProtocols: (protocols) => (protocols.has("nextoffy.bot.1") ? "nextoffy.bot.1" : false) });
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
  if (!verifySignature(SECRET, request.headers["x-nextoffy-signature"], installations)) {
    socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    log("refused a connection with a bad signature");
    return;
  }
  control.handleUpgrade(request, socket, head, (ws) => {
    const ids = installations.split(",").filter(Boolean);
    log(`NextOffy connected (${ids.length} installation(s))`);
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { protocol: "nextoffy.bot/1", installations: ids.map((id) => ({ id })) } }));
    serve(ws);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  log(`voice bot on ws://127.0.0.1:${PORT}/nextoffy (speech to text: ${process.env.STT_PROVIDER ?? "local"})`);
});
