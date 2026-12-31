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

test("the form selects listed voices and preserves an older unlisted voice", () => {
  const voice = (fields) => changesFrom(new URLSearchParams(fields)).voice;
  assert.equal(voice({ voice: "cjVigY5qzO86Huf0OWal" }), "cjVigY5qzO86Huf0OWal");
  assert.equal(voice({ voice: "" }), null);
  assert.equal("voice" in changesFrom(new URLSearchParams({ voice: "previous" })), false);
  assert.equal("voice" in changesFrom(new URLSearchParams({ voice: "unlistedVoice" })), false);
  assert.equal("voice" in changesFrom(new URLSearchParams({ voice: "custom", voice_custom: "myClone_1" })), false);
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
  assert.doesNotMatch(html, /voice_custom|Your own voice id/);
  // Previously saved voices continue working until a listed voice is chosen.
  const own = renderPage({ session, csrf: "c", values: { voice: "myClone_1" } });
  assert.match(own, /<option value="previous" selected>Previously selected voice<\/option>/);
  assert.doesNotMatch(own, /myClone_1|voice_custom|Your own voice id/);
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
  assert.match(filled, /<textarea id="greeting"[^>]*>你好，我是 Jay 的 AI 助理。 通话会转成文字，最多保存 30 天。 Jay 刚好走开了——请问有什么事？<\/textarea>/);
  assert.match(greetingTemplate("en", "Jay"), /^Hi, I'm Jay's AI assistant\. This call is transcribed, and the text is kept for up to 30 days\. Jay has just stepped away/);
  assert.doesNotMatch(html, /sk-typed/);
  assert.equal(cookieValue(`phone_settings=${cookie}`), cookie);
});

test("the signed account language takes precedence over the browser and is saved", async () => {
  const key = sessionKey("secret");
  const cookie = signSession(key, { installation: INSTALLATION, user: "u", name: "Jay", language: "zh-CN" }, 1000);
  const session = readSession(key, cookie, 1000);
  assert.equal(session.language, "zh-CN");
  const saved = [];
  const store = { get: async () => ({}), update: async (_, changes) => { saved.push(changes); return changes; } };
  const handle = settingsHandler({ store, appId: "a", secret: "secret", nextoffyUrl: "https://nextoffy.test", now: () => 1000_000 });
  let html = "";
  const response = { writeHead: () => {}, end: (text) => (html = text) };
  await handle({ url: "/settings", method: "GET", headers: { cookie: `phone_settings=${cookie}`, "accept-language": "en-US" } }, response);
  assert.match(html, /My Secretary 设置/);
  const body = new URLSearchParams({ csrf: csrfToken(key, session), greeting: "My custom greeting" }).toString();
  const post = Object.assign([Buffer.from(body)], { url: "/settings", method: "POST", headers: { cookie: `phone_settings=${cookie}`, "accept-language": "en-US" } });
  await handle(post, response);
  assert.equal(saved[0].language, "zh");
  assert.equal(saved[0].greeting, "My custom greeting");
  // Saved, but a key is missing: a warning, not a bare "Saved".
  assert.match(html, /class="note warning">已保存，但还不能接电话和参加会议：缺少 Anthropic \(Claude\) 和 ElevenLabs 的 API key/);
});

test("all profile languages render the corresponding provider settings", async () => {
  const key = sessionKey("secret");
  for (const [locale, heading] of [["zh-CN", "My Secretary 设置"], ["zh-TW", "My Secretary 设置"], ["ja", "My Secretary の設定"], ["ko-KR", "My Secretary 설정"], ["es", "Configuración de My Secretary"], ["fr-CA", "Réglages de My Secretary"], ["de", "Einstellungen von My Secretary"], ["it", "Impostazioni di My Secretary"], ["en", "My Secretary settings"]]) {
    const cookie = signSession(key, { installation: INSTALLATION, user: "u", name: "Jay", language: locale }, 1000);
    const handle = settingsHandler({ store: { get: async () => ({}) }, appId: "a", secret: "secret", nextoffyUrl: "https://n", now: () => 1000_000 });
    let html = "";
    await handle({ url: "/settings", method: "GET", headers: { cookie: `phone_settings=${cookie}`, "accept-language": "en-US" } }, { writeHead: () => {}, end: (text) => (html = text) });
    assert.ok(html.includes(heading));
  }
});

test("the boxes about cards are on until they are unticked", () => {
  const of = (fields) => changesFrom(new URLSearchParams(fields));
  const { cards, cards_web, cards_posters } = of({ meetings_shown: "1", cards: "on" });
  assert.deepEqual([cards, cards_web, cards_posters], [null, "off", "off"]);
  assert.equal("cards" in of({ save: "1" }), false);
  for (const lang of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
    const html = renderPage({ lang, session: { name: "A" }, csrf: "c", values: { cards_web: "off" } });
    assert.match(html, /name="cards" value="on" checked/);
    assert.match(html, /name="cards_web" value="on">/);
    assert.ok(!html.includes("undefined"), lang);
  }
});

test("sitting in on meetings is on until it is unticked", () => {
  const of = (fields) => changesFrom(new URLSearchParams(fields)).meetings;
  assert.equal(of({ meetings_shown: "1" }), "off");
  assert.equal(of({ meetings_shown: "1", meetings: "on" }), null);
  assert.equal(of({}), undefined);
  const page = (values) => renderPage({ session: { name: "Jay" }, csrf: "c", values });
  assert.match(page({}), /name="meetings" value="on" checked/);
  assert.match(page({ meetings: "off" }), /name="meetings" value="on">/);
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
  assert.match(renderPage({ lang: "zh", session, csrf: "c" }), /My Secretary 设置/);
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

test("a provider for talking, hearing and speaking, each with its models", () => {
  const session = { installation: INSTALLATION, user: "u", name: "Jay" };
  const page = (values, lang = "en") => renderPage({ lang, session, csrf: "c", values });
  assert.doesNotMatch(page({}), /_provider" value="nextoffy"|name="nextoffy_key"/, "not offered where its models can't be reached");
  assert.equal("talk_provider" in changesFrom(new URLSearchParams({ talk_provider: "nextoffy" })), false);
  process.env.NEXTOFFY_AI_URL = "http://127.0.0.1:1/ai/v1";
  try {
    for (const lang of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
      const html = page({ nextoffy_key: "noa_secret_1234" }, lang);
      assert.doesNotMatch(html, /undefined|\{link\}|noa_secret/, lang);
      for (const job of ["talk", "hear", "speak"]) assert.match(html, new RegExp(`name="${job}_provider" value="nextoffy" checked`));
      assert.match(html, /href="https:\/\/my\.nextoffy\.com\/ai"/);
    }
    assert.match(page({ anthropic_key: "a" }), /name="talk_provider" value="anthropic" checked/);
    assert.deepEqual(changesFrom(new URLSearchParams({
      talk_provider: "openai", hear_provider: "anthropic", speak_provider: "nextoffy",
      openai_model: "gpt-6-luna", nextoffy_model: "made-up", nextoffy_voice: "qwen3-tts/ryan", openai_voice: "ryan", nextoffy_key: " noa_1 ",
    })), { talk_provider: "openai", speak_provider: "nextoffy", openai_model: "gpt-6-luna", nextoffy_voice: "qwen3-tts/ryan", nextoffy_key: "noa_1" });
    // A provider has one key, typed where the page asks for it first.
    assert.deepEqual(changesFrom(new URLSearchParams({
      talk_provider: "openai", hear_provider: "nextoffy", speak_provider: "nextoffy",
      talk_openai_key: "sk-2", talk_nextoffy_key: "left over", hear_nextoffy_key: "noa_2", speak_nextoffy_key: "", speak_elevenlabs_key: "left over",
    })), { talk_provider: "openai", hear_provider: "nextoffy", speak_provider: "nextoffy", openai_key: "sk-2", nextoffy_key: "noa_2" });
  } finally {
    delete process.env.NEXTOFFY_AI_URL;
  }
});

test("the first time one button is enough; a key for NextOffy is not asked for", async () => {
  process.env.NEXTOFFY_AI_URL = "http://127.0.0.1:1/ai/v1";
  try {
    const key = sessionKey("secret");
    const open = async (values, state, { path = "/settings", language = "en" } = {}) => {
      const cookie = signSession(key, { installation: INSTALLATION, user: "u1", name: "Jay", language }, 1000);
      const store = { get: async () => values, update: async (_, changes) => changes };
      const handle = settingsHandler({ store, appId: "app", secret: "secret", nextoffyUrl: "https://n", now: () => 1000_000, prices: async () => null, balance: async () => state });
      const page = { response: { writeHead(status) { this.status = status; }, end(text) { this.body = text; } } };
      await handle({ url: path, method: "GET", headers: { cookie: `phone_settings=${cookie}` } }, page.response);
      assert.equal(page.response.status, 200);
      assert.doesNotMatch(page.response.body, /undefined|\{\w+\}(?![;}])(?=<)|<script/);
      return page.response.body;
    };
    for (const language of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
      const first = await open({}, "not_connected", { language });
      assert.match(first, /class="button" href="https:\/\/my\.nextoffy\.com\/ai(\/connect\/[^"]+)?"/);
      assert.ok(first.includes('href="/settings?own=1"') && !first.includes("<form"), language);
      for (const state of ["ready", "paused", "balance_empty", "limit_reached", null]) {
        const page = await open({}, state, { language });
        assert.ok(page.includes("<form") && !page.includes("nextoffy_key"), `${language} ${state}`);
        assert.equal(page.includes('class="ai-ready"'), state === "ready");
        assert.equal(page.includes('class="ai-state"'), Boolean(state) && state !== "ready");
        // Straight from setting it up: choose the models and save.
        assert.equal(page.includes('<p class="note">✓'), state === "ready", `${language} ${state}`);
      }
      assert.ok(!(await open({ talk_provider: "nextoffy" }, "ready", { language })).includes('class="note"'), language);
    }
    const own = await open({}, "not_connected", { path: "/settings?own=1" });
    assert.match(own, /name="talk_provider" value="openai" checked/);
    assert.match(await open({ anthropic_key: "a" }, "not_connected"), /name="talk_provider" value="anthropic" checked/);
    // A key saved earlier goes on working and can be removed.
    const saved = await open({ nextoffy_key: "noa_secret_1234" }, null);
    assert.ok(saved.includes('name="remove" value="nextoffy_key"') && !saved.includes('class="ai-state"'));
  } finally {
    delete process.env.NEXTOFFY_AI_URL;
  }
});

test("a save that works says what to do first and leads back to NextOffy", async () => {
  process.env.NEXTOFFY_AI_URL = "http://127.0.0.1:1/ai/v1";
  try {
    const key = sessionKey("secret");
    const save = async (language, state, form) => {
      const value = signSession(key, { installation: INSTALLATION, user: "u1", name: "Jay", language }, 1000);
      const store = { get: async () => ({}), update: async (_, changes) => changes };
      const handle = settingsHandler({ store, appId: "app", secret: "secret", nextoffyUrl: "https://n", now: () => 1000_000, prices: async () => null, balance: async () => state });
      const body = new URLSearchParams({ csrf: csrfToken(key, readSession(key, value, 1000)), ...form }).toString();
      const request = Object.assign((async function* () { yield Buffer.from(body); })(), { url: "/settings", method: "POST", headers: { cookie: `phone_settings=${value}` } });
      const response = { writeHead(status) { this.status = status; }, end(text) { this.body = text; } };
      await handle(request, response);
      assert.equal(response.status, 200);
      return response.body;
    };
    const all = { talk_provider: "nextoffy", hear_provider: "nextoffy", speak_provider: "nextoffy", save: "1" };
    for (const language of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
      const done = await save(language, "ready", all);
      assert.match(done, /<div class="note"><b>✓ [^<]+<\/b>.+<li>.+<a class="button" href="https:\/\/n">[^<]+<\/a>/, language);
      assert.ok(!(await save(language, "balance_empty", all)).includes('href="https://n"'), language);
    }
    assert.ok(!(await save("en", "ready", { remove: "openai_key" })).includes('href="https://n"'));
  } finally {
    delete process.env.NEXTOFFY_AI_URL;
  }
});
