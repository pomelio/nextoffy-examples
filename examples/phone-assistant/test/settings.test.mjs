import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { TEMPLATE, changesFrom, greetingTemplate, cookieValue, csrfToken, readSession, renderPage, sessionKey, settingsHandler, signSession } from "../settings.mjs";
import { VOICES } from "../voices.mjs";
import { SettingsStore } from "../settings-store.mjs";

const INSTALLATION = "0193f2c5-0b1e-7f00-8c61-2d4e9a7b3c10";

test("the form sets keys, voice, greeting and instructions", () => {
  const form = new URLSearchParams({
    anthropic_key: " sk-ant-1 ",
    elevenlabs_key: "el-2",
    model: "claude-sonnet-5-5",
    voice: "bad voice!",
    greeting: " 你好，我是 Jay 的助理。 ",
    instructions: "x".repeat(3000),
  });
  const changes = changesFrom(form);
  assert.equal(changes.anthropic_key, "sk-ant-1");
  assert.equal(changes.elevenlabs_key, "el-2");
  assert.equal(changes.model, "claude-sonnet-5-5");
  assert.equal("voice" in changes, false);
  assert.equal(changes.greeting, "你好，我是 Jay 的助理。");
  assert.equal(changes.instructions.length, 2000);
  // Empty key fields keep the saved keys; an empty greeting removes it.
  assert.deepEqual(changesFrom(new URLSearchParams({ anthropic_key: "", greeting: "" })), { greeting: null });
  assert.deepEqual(changesFrom(new URLSearchParams({ remove: "elevenlabs_key" })), { elevenlabs_key: null });
  assert.deepEqual(changesFrom(new URLSearchParams({ remove: "greeting" })), {});
});

test("the voice is one of the listed voices, or the owner's own id", () => {
  const voice = (fields) => changesFrom(new URLSearchParams(fields)).voice;
  assert.equal(voice({ voice: "cjVigY5qzO86Huf0OWal", voice_custom: "ignored" }), "cjVigY5qzO86Huf0OWal");
  assert.equal(voice({ voice: "" }), null);
  assert.equal(voice({ voice: "custom", voice_custom: " myClone_1 " }), "myClone_1");
  // An id not on the list counts only through "your own voice id".
  assert.equal("voice" in changesFrom(new URLSearchParams({ voice: "unlistedVoice" })), false);
  assert.equal("voice" in changesFrom(new URLSearchParams({ voice: "custom", voice_custom: "bad voice!" })), false);
  assert.equal("voice" in changesFrom(new URLSearchParams({ voice: "custom", voice_custom: "" })), false);
});

test("the page lists the voices with ElevenLabs' descriptions", () => {
  const key = sessionKey("secret");
  const session = readSession(key, signSession(key, { installation: INSTALLATION, user: "u", name: "Jay" }, 1000), 1000);
  const html = renderPage({ session, csrf: "c", values: { voice: "cjVigY5qzO86Huf0OWal" } });
  assert.equal(VOICES.length, 21);
  for (const voice of VOICES) assert.match(html, new RegExp(`value="${voice.id}"`));
  assert.match(html, /<option value="cjVigY5qzO86Huf0OWal" selected>Eric — Male, middle-aged, American: Smooth, Trustworthy<\/option>/);
  assert.match(html, /<optgroup label="Female">/);
  assert.match(html, /Voice descriptions \(gender, age and accent\)/);
  assert.match(html, /A smooth tenor pitch from a man in his 40s/);
  // A voice of their own shows in its own field.
  const own = renderPage({ session, csrf: "c", values: { voice: "myClone_1" } });
  assert.match(own, /<option value="custom" selected>/);
  assert.match(own, /name="voice_custom" autocomplete="off" value="myClone_1"/);
  const chinese = renderPage({ lang: "zh", session, csrf: "c", values: { voice: "cjVigY5qzO86Huf0OWal" } });
  assert.match(chinese, /<optgroup label="男声">/);
  assert.match(chinese, /Eric — 男声, 中年, 美式/);
  assert.match(chinese, /声音介绍（性别、年龄和口音）/);
});

test("the template button fills the instructions without saving", async () => {
  const key = sessionKey("secret");
  const cookie = signSession(key, { installation: INSTALLATION, user: "u", name: "Jay" }, 1000);
  const session = readSession(key, cookie, 1000);
  const saved = [];
  const store = { get: async () => ({ greeting: "Hello" }), update: async (_, changes) => saved.push(changes) };
  const handle = settingsHandler({ store, appId: "a", secret: "secret", nextoffyUrl: "https://nextoffy.test", now: () => 1000_000 });
  const body = new URLSearchParams({ csrf: csrfToken(key, session), template: "1", voice: "SAz9YHcvj6GT2YYXdXww", anthropic_key: "sk-typed" }).toString();
  const request = Object.assign([Buffer.from(body)], {
    url: "/settings",
    method: "POST",
    headers: { cookie: `phone_settings=${cookie}`, "accept-language": "en" },
  });
  let status;
  let html = "";
  const response = { writeHead: (code) => (status = code), end: (text) => (html = text) };
  assert.equal(await handle(request, response), true);
  assert.equal(status, 200);
  assert.deepEqual(saved, []);
  const box = html.slice(html.indexOf('<textarea id="instructions"'), html.indexOf("</textarea>", html.indexOf('<textarea id="instructions"')));
  assert.match(box, /About me: I&#39;m usually/);
  assert.match(box, /Never tell callers:/);
  assert.match(TEMPLATE.zh, /什么算急事/);
  assert.match(html, /<option value="SAz9YHcvj6GT2YYXdXww" selected>/);
  assert.match(html, /The templates are in the greeting and instructions boxes/);
  // A greeting they already had stays; an empty one gets the template.
  assert.match(html, /<textarea id="greeting"[^>]*>Hello<\/textarea>/);
  const empty = settingsHandler({ store: { get: async () => ({}), update: async () => assert.fail("saved") }, appId: "a", secret: "secret", nextoffyUrl: "https://nextoffy.test", now: () => 1000_000 });
  let filled = "";
  const again = Object.assign([Buffer.from(body)], { url: "/settings", method: "POST", headers: { cookie: `phone_settings=${cookie}`, "accept-language": "zh-CN" } });
  await empty(again, { writeHead: () => {}, end: (text) => (filled = text) });
  assert.match(filled, /<textarea id="greeting"[^>]*>你好，我是 Jay 的助理。Jay 刚好走开了——请问有什么事？<\/textarea>/);
  assert.match(greetingTemplate("en", "Jay"), /^Hi, this is Jay's assistant\. Jay has just stepped away/);
  assert.doesNotMatch(html, /sk-typed/);
  assert.equal(cookieValue(`phone_settings=${cookie}`), cookie);
});

test("the page never shows a saved key", () => {
  const key = sessionKey("secret");
  const session = readSession(key, signSession(key, { installation: INSTALLATION, user: "u", name: "Jay" }, 1000), 1000);
  const html = renderPage({
    session,
    csrf: csrfToken(key, session),
    values: { anthropic_key: "sk-ant-very-secret-1234", elevenlabs_key: "el-secret-5678", instructions: "<b>away</b>" },
  });
  assert.doesNotMatch(html, /very-secret|el-secret/);
  assert.match(html, /••••1234/);
  assert.match(html, /••••5678/);
  assert.match(html, /&lt;b&gt;away&lt;\/b&gt;/);
  assert.match(renderPage({ lang: "zh", session, csrf: "c" }), /电话助理设置/);
});

test("saved settings are sealed on disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "phone-settings-"));
  try {
    const store = new SettingsStore({ dir, key: randomBytes(32) });
    await store.update(INSTALLATION, { anthropic_key: "sk-ant-plain", instructions: "Back on Monday" });
    const file = await readFile(join(dir, `${INSTALLATION}.json`), "utf8");
    assert.doesNotMatch(file, /sk-ant-plain|Back on Monday/);
    assert.equal((await store.get(INSTALLATION)).instructions, "Back on Monday");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
