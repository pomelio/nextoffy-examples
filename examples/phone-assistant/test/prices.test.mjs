import assert from "node:assert/strict";
import { test } from "node:test";

process.env.NEXTOFFY_AI_URL = "http://127.0.0.1:9/ai/v1";
const { priceReader, priceText, PRICES } = await import("../../bot-ai/prices.mjs");
const { TALK } = await import("../../bot-ai/chat.mjs");
const { HEAR, SPEAK } = await import("../engines.mjs");
const { renderPage } = await import("../settings.mjs");

const chat = (id, input, output) => ({ id, kind: "chat", prices: { input_million: input, cached_million: 0, output_million: output, hour: 0 } });
const sound = (id, kind, hour) => ({ id, kind, prices: { input_million: 0, cached_million: 0, output_million: 0, hour } });
const data = [chat("glm-5.4", 0.9, 3.6), chat("glm-5.3-flash", 0.12, 0.42), sound("qwen3-asr", "hearing", 0.108), sound("ming-3-tts", "speech", 0.864)];
const page = (lang, listed, values = {}) => renderPage({ lang, session: { name: "Jay" }, csrf: "c", values, listed });

test("prices are read once in five minutes, and the last ones outlive a failure", async () => {
  let time = 1;
  let calls = 0;
  let up = true;
  const prices = priceReader({
    url: "http://my/ai/v1/", now: () => time,
    fetch: async (address) => {
      calls += 1;
      assert.equal(address, "http://my/ai/v1/prices");
      return up ? { ok: true, json: async () => ({ data }) } : { ok: false, status: 500 };
    },
  });
  const listed = await prices();
  assert.deepEqual(listed["glm-5.4"], { input: 0.9, output: 3.6 });
  assert.deepEqual(listed["qwen3-asr"], { hour: 0.108 });
  await prices();
  assert.equal(calls, 1);
  time += 6 * 60_000;
  up = false;
  assert.equal(await prices(), listed);
  assert.equal(calls, 2);
  assert.equal(await priceReader({ url: "" })(), null);
});

test("the page shows prices, and only the NextOffy models on offer", async () => {
  const listed = await priceReader({ url: "http://my", fetch: async () => ({ ok: true, json: async () => ({ data }) }) })();
  const html = page("en", listed);
  assert.match(html, /<option value="glm-5\.3-flash" selected>GLM 5\.3 Flash — \$0\.12 \/ \$0\.42<\/option>/);
  assert.match(html, /Claude Haiku 5\.5 — \$0\.10 \/ \$0\.50/);
  assert.match(html, /<optgroup label="Ming 3\.0 TTS — \$0\.864 \/ hour">/);
  assert.match(html, /Qwen3-ASR<\/b><\/td><td>NextOffy<\/td><td>\$0\.108 \/ hour/);
  assert.match(html, /live captions \$1\.02 \/ hour/);
  assert.match(html, /≈ \$2\.40 \/ hour/);
  assert.doesNotMatch(html, /moss-tts|deepseek/);
  assert.equal(html.match(/<details class="prices">/g).length, 3);
  // The cheapest comes first.
  assert.ok(html.indexOf("<b>GLM 5.3 Flash") < html.indexOf("<b>GPT-6.1 Terra"));
  // Dropped by the bots: gone even while it is on offer, and who had it gets the first.
  assert.doesNotMatch(html, /glm-5\.4/);
  assert.match(page("en", listed, { nextoffy_model: "glm-5.4" }), /value="glm-5\.3-flash" selected/);
  // One they chose before stays until they choose another.
  assert.match(page("en", listed, { nextoffy_model: "deepseek-v4.1-flash" }), /value="deepseek-v4\.1-flash" selected/);
});

test("without NextOffy's prices the page still works", () => {
  const html = page("en", null);
  assert.match(html, /<option value="glm-5\.3-flash" selected>GLM 5\.3 Flash<\/option>/);
  assert.match(html, /deepseek-v4\.1-flash/);
});

test("every other provider's model has a price, in every language", () => {
  const ids = [...TALK.openai.models, ...TALK.anthropic.models, HEAR.openai.model, HEAR.elevenlabs.model, ...Object.keys(SPEAK.openai.groups), ...Object.keys(SPEAK.elevenlabs.groups)];
  assert.deepEqual(ids.filter((id) => !PRICES[id]), []);
  for (const lang of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
    assert.ok(!/undefined|\{date\}|\{price\}/.test(page(lang, null)), lang);
    assert.ok(priceText("scribe_v2", lang).startsWith("$0.20 / "));
  }
});
