import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";

import {
  SECURITY_HEADERS,
  changesFrom,
  cookieValue,
  csrfToken,
  readSession,
  redeemCode,
  renderPage,
  sessionKey,
  settingsHandler,
  signSession,
} from "../settings.mjs";
import { SettingsStore, mask, open, seal, settingsKey } from "../settings-store.mjs";

const INSTALLATION = "0193f2c5-0b1e-7f00-8c61-2d4e9a7b3c10";
const OTHER = "0193f2c5-0b1e-7f00-8c61-2d4e9a7b3c11";
const APP = "01a21d44-5dad-74ab-8d28-51bb47b49060";

test("sealed values open only for their installation and field", () => {
  const key = randomBytes(32);
  const sealed = seal(key, INSTALLATION, "anthropic_key", "sk-ant-secret");
  assert.equal(open(key, INSTALLATION, "anthropic_key", sealed), "sk-ant-secret");
  assert.throws(() => open(key, OTHER, "anthropic_key", sealed));
  assert.throws(() => open(key, INSTALLATION, "stt_key", sealed));
  assert.throws(() => open(randomBytes(32), INSTALLATION, "anthropic_key", sealed));
  assert.notEqual(seal(key, INSTALLATION, "x", "same").iv, seal(key, INSTALLATION, "x", "same").iv);
  assert.throws(() => settingsKey("short"));
});

test("the store keeps sealed files and never the plain key", async () => {
  const dir = await mkdtemp(join(tmpdir(), "haiku-settings-"));
  try {
    const key = randomBytes(32);
    const store = new SettingsStore({ dir, key });
    await store.update(INSTALLATION, { anthropic_key: "sk-ant-secret-1234", model: "claude-sonnet-5-5", bogus: "x" });
    const file = await readFile(join(dir, `${INSTALLATION}.json`), "utf8");
    assert.ok(!file.includes("sk-ant") && !file.includes("bogus"));
    const fresh = new SettingsStore({ dir, key });
    assert.deepEqual(await fresh.get(INSTALLATION), { anthropic_key: "sk-ant-secret-1234", model: "claude-sonnet-5-5" });
    assert.deepEqual(await fresh.update(INSTALLATION, { anthropic_key: null }), { model: "claude-sonnet-5-5" });
    await assert.rejects(store.get("../etc/passwd"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("keys show only their last four characters", () => {
  assert.equal(mask("sk-ant-abcdefgh1234"), "••••1234");
  assert.equal(mask("short"), "••••");
  assert.equal(mask(""), "");
});

test("sessions are signed and expire", () => {
  const key = sessionKey("nobs_secret");
  const value = signSession(key, { installation: INSTALLATION, user: "u1", name: "Jay" }, 1000);
  assert.equal(readSession(key, value, 1001).installation, INSTALLATION);
  assert.equal(readSession(key, value, 1000 + 30 * 60), null);
  assert.equal(readSession(sessionKey("other"), value, 1001), null);
  const [body, tag] = value.split(".");
  const forged = Buffer.from(JSON.stringify({ i: OTHER, u: "u1", n: "Jay", e: 99999 })).toString("base64url");
  assert.equal(readSession(key, `${forged}.${tag}`, 1001), null);
  assert.equal(readSession(key, `${body}.${tag}.x`, 1001), null);
  assert.equal(cookieValue(`a=1; haiku_settings=${value}; b=2`), value);
  const session = readSession(key, value, 1001);
  assert.notEqual(csrfToken(key, session), csrfToken(key, { value: "other" }));
});

test("a form changes only what was filled in", () => {
  assert.deepEqual(changesFrom(new URLSearchParams("anthropic_key=+sk-new+&model=claude-opus-5-5&tts_voice=")), {
    anthropic_key: "sk-new",
    model: "claude-opus-5-5",
  });
  // Haiku is text-only: a speech key is never taken, only removed.
  assert.deepEqual(changesFrom(new URLSearchParams("stt_key=el-key")), {});
  assert.deepEqual(changesFrom(new URLSearchParams("model=gpt-9&tts_voice=<script>")), {});
  assert.deepEqual(changesFrom(new URLSearchParams("remove=stt_key&stt_key=new")), { stt_key: null });
  assert.deepEqual(changesFrom(new URLSearchParams("remove=model")), {});
  assert.deepEqual(changesFrom(new URLSearchParams("tts_key=new&tts_voice=voice")), {});
  assert.deepEqual(changesFrom(new URLSearchParams("remove=tts_key")), { tts_key: null });
});

test("the page shows masked keys and escapes what it prints", () => {
  const html = renderPage({ session: { name: "<Jay>" }, csrf: "tok", values: { anthropic_key: "sk-ant-abcdefgh9876" } });
  assert.ok(html.includes("••••9876") && !html.includes("sk-ant-abcdefgh9876"));
  assert.ok(html.includes("&lt;Jay&gt;") && !html.includes("<Jay>"));
  assert.ok(html.includes('name="csrf" value="tok"'));
  assert.ok(!html.includes('name="tts_key"') && !html.includes('name="stt_key"') && !html.includes("ElevenLabs"));
  const legacy = renderPage({ session: { name: "Jay" }, csrf: "tok", values: { tts_key: "old-secret-1234", stt_key: "old-speech-5678" } });
  assert.ok(legacy.includes("••••1234") && !legacy.includes("old-secret-1234"));
  assert.ok(legacy.includes("••••5678") && !legacy.includes("old-speech-5678"));
  assert.ok(legacy.includes('name="remove" value="tts_key"') && legacy.includes('name="remove" value="stt_key"'));
  assert.ok(!legacy.includes('name="tts_key"') && !legacy.includes('name="stt_key"'));
});

test("provider settings use the profile language over the browser language", async () => {
  const key = sessionKey("secret");
  for (const [locale, heading] of [["zh-CN", "Haiku 助理设置"], ["zh-TW", "Haiku 助理设置"], ["ja", "Haiku アシスタントの設定"], ["ko", "Haiku Assistant 설정"], ["es", "Configuración de Haiku Assistant"], ["fr", "Réglages de Haiku Assistant"], ["de-AT", "Einstellungen von Haiku Assistant"], ["it", "Impostazioni di Haiku Assistant"], ["en", "Haiku Assistant settings"]]) {
    const cookie = signSession(key, { installation: INSTALLATION, user: "u1", name: "Jay", language: locale }, 1000);
    const store = { get: async () => ({}), update: async (_, changes) => changes };
    const handle = settingsHandler({ store, appId: APP, secret: "secret", nextoffyUrl: "https://n", now: () => 1000_000 });
    const page = exchange("GET", "/settings", { headers: { cookie: `haiku_settings=${cookie}`, "accept-language": "en-US" } });
    await handle(page.request, page.response);
    assert.equal(page.response.status, 200);
    assert.ok(page.response.body.includes(heading));
  }
});

test("the code is redeemed with the app's id and secret", async () => {
  let seen;
  const fetch = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ data: { redeemBotSettings: { installation: INSTALLATION, app: APP, userId: "u1", name: "Jay", language: "zh-CN" } } }), { status: 200 });
  };
  const visitor = await redeemCode({ code: "nosc_x", nextoffyUrl: "https://nextoffy.com/", appId: APP, secret: "nobs_s", fetch });
  assert.equal(visitor.user.name, "Jay");
  assert.equal(visitor.user.language, "zh-CN");
  assert.match(JSON.parse(seen.init.body).query, /name language/);
  assert.equal(seen.url, "https://nextoffy.com/graphql");
  assert.equal(seen.init.headers.Authorization, `Basic ${Buffer.from(`${APP}:nobs_s`).toString("base64")}`);
  assert.deepEqual(JSON.parse(seen.init.body).variables, { code: "nosc_x" });
  const refused = async () => Response.json({ errors: [{ message: "invalid_code" }] });
  await assert.rejects(redeemCode({ code: "x", nextoffyUrl: "https://n", appId: APP, secret: "s", fetch: refused }), /invalid_code/);
  const otherApp = async () => Response.json({ data: { redeemBotSettings: { installation: INSTALLATION, app: "other", userId: "u" } } });
  await assert.rejects(redeemCode({ code: "x", nextoffyUrl: "https://n", appId: APP, secret: "s", fetch: otherApp }));
});

/** A request/response pair for the handler. */
function exchange(method, url, { headers = {}, body = "" } = {}) {
  const request = Readable.from(body ? [Buffer.from(body)] : []);
  Object.assign(request, { method, url, headers });
  const response = new EventEmitter();
  Object.assign(response, {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
      return this;
    },
    end(text = "") {
      this.body = String(text);
    },
  });
  return { request, response };
}

test("open with a code, get a session, save with the CSRF token", async () => {
  const dir = await mkdtemp(join(tmpdir(), "haiku-settings-"));
  try {
    const store = new SettingsStore({ dir, key: randomBytes(32) });
    const fetch = async () => new Response(JSON.stringify({ data: { redeemBotSettings: { installation: INSTALLATION, app: APP, userId: "u1", name: "Jay" } } }), { status: 200 });
    const handle = settingsHandler({ store, appId: APP, secret: "nobs_s", nextoffyUrl: "https://n", fetch });

    const other = exchange("GET", "/icon.svg");
    assert.equal(await handle(other.request, other.response), false);

    const opened = exchange("GET", `/settings?nextoffy_code=nosc_x&installation=${INSTALLATION}`);
    assert.equal(await handle(opened.request, opened.response), true);
    assert.equal(opened.response.status, 303);
    assert.equal(opened.response.headers.location, "/settings");
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(opened.response.headers[name], value);
    const setCookie = opened.response.headers["set-cookie"];
    assert.match(setCookie, /HttpOnly; Secure; SameSite=Lax/);
    const cookie = setCookie.split(";")[0];

    const nobody = exchange("GET", "/settings");
    await handle(nobody.request, nobody.response);
    assert.equal(nobody.response.status, 401);

    const page = exchange("GET", "/settings", { headers: { cookie } });
    await handle(page.request, page.response);
    assert.equal(page.response.status, 200);
    const csrf = /name="csrf" value="([^"]+)"/.exec(page.response.body)[1];

    const forged = exchange("POST", "/settings", { headers: { cookie }, body: "csrf=wrong&anthropic_key=sk-evil" });
    await handle(forged.request, forged.response);
    assert.equal(forged.response.status, 403);
    assert.deepEqual(await store.get(INSTALLATION), {});

    const saved = exchange("POST", "/settings", { headers: { cookie }, body: `csrf=${csrf}&anthropic_key=sk-ant-mine-4321&model=claude-sonnet-5-5` });
    await handle(saved.request, saved.response);
    assert.equal(saved.response.status, 200);
    assert.ok(saved.response.body.includes("••••4321") && !saved.response.body.includes("sk-ant-mine"));
    assert.equal((await store.get(INSTALLATION)).model, "claude-sonnet-5-5");

    const refused = settingsHandler({ store, appId: APP, secret: "nobs_s", nextoffyUrl: "https://n", fetch: async () => new Response("{}", { status: 400 }) });
    const bad = exchange("GET", "/settings?nextoffy_code=used");
    await refused(bad.request, bad.response);
    assert.equal(bad.response.status, 403);
    assert.equal(bad.response.headers["set-cookie"], undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the owner picks a provider and a model; errors name that provider", async () => {
  const { errorCard, MissingKey } = await import("../errors.mjs");
  const page = (values, lang = "en") => renderPage({ lang, session: { name: "Jay" }, csrf: "c", values });
  assert.doesNotMatch(page({}), /_provider" value="nextoffy"/);
  process.env.NEXTOFFY_AI_URL = "http://127.0.0.1:1/ai/v1";
  try {
    for (const lang of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
      const html = page({ nextoffy_key: "noa_secret_1234" }, lang);
      assert.match(html, /name="talk_provider" value="nextoffy" checked/);
      assert.doesNotMatch(html, /undefined|\{link\}|noa_secret/, lang);
      const card = errorCard(Object.assign(new Error("x"), { status: 402, service: "NextOffy" }), lang);
      assert.match(card, /my\.nextoffy\.com/);
      assert.doesNotMatch(card + errorCard(new MissingKey("OpenAI"), lang), /Anthropic|\{|undefined/);
    }
    assert.match(page({ anthropic_key: "a" }), /name="talk_provider" value="anthropic" checked/);
    assert.deepEqual(changesFrom(new URLSearchParams({ talk_provider: "openai", openai_key: " sk-1 ", openai_model: "gpt-6-luna", nextoffy_model: "x" })), { talk_provider: "openai", openai_key: "sk-1", openai_model: "gpt-6-luna" });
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
      const handle = settingsHandler({ store, appId: APP, secret: "secret", nextoffyUrl: "https://n", now: () => 1000_000, prices: async () => null, balance: async () => state });
      const page = exchange("GET", path, { headers: { cookie: `haiku_settings=${cookie}` } });
      await handle(page.request, page.response);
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
      const handle = settingsHandler({ store, appId: APP, secret: "secret", nextoffyUrl: "https://n", now: () => 1000_000, prices: async () => null, balance: async () => state });
      const body = new URLSearchParams({ csrf: csrfToken(key, readSession(key, value, 1000)), ...form }).toString();
      const request = Object.assign((async function* () { yield Buffer.from(body); })(), { url: "/settings", method: "POST", headers: { cookie: `haiku_settings=${value}` } });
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
