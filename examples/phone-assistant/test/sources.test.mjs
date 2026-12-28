// Finding material, against stand-ins for Commons, Claude and ElevenLabs.
import assert from "node:assert/strict";
import { test } from "node:test";

import { drawPoster, findPictures, freeLicence, loadPicture, pictureType, research, secure } from "../sources.mjs";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test("only licences that let others see it", () => {
  for (const good of ["Public domain", "CC0", "CC BY 4.0", "CC BY-SA 3.0", "PD-old"]) assert.ok(freeLicence(good), good);
  for (const bad of ["", "CC BY-NC 4.0", "CC BY-ND 2.0", "CC BY-NC-SA 3.0", "Fair use", "GFDL", undefined]) assert.ok(!freeLicence(bad), String(bad));
  assert.equal(secure("http://example.org/a"), "https://example.org/a");
  assert.equal(secure("javascript:alert(1)"), null);
  assert.equal(secure("https://user:pw@example.org"), null);
});

test("pictures come with author and licence, or not at all", async () => {
  const page = (index, about, more = {}) => ({ index, title: `File:Ship ${index}.jpg`, imageinfo: [{ thumburl: `https://upload.wikimedia.org/${index}.jpg`, descriptionurl: `https://commons.wikimedia.org/${index}`, mime: "image/jpeg", width: 1000, height: 800, extmetadata: Object.fromEntries(Object.entries(about).map(([key, value]) => [key, { value }])), ...more }] });
  let asked;
  const found = await findPictures("red cliffs", { fetch: async (url, init) => {
    asked = { url: new URL(url), agent: init.headers["user-agent"] };
    return json({ query: { pages: [
      page(3, { LicenseShortName: "CC BY 4.0" }),
      page(2, { LicenseShortName: "CC BY-NC 4.0", Artist: "B" }),
      page(1, { LicenseShortName: "CC BY-SA 4.0", Artist: "<a href='x'>Ann &amp; Co</a>", ImageDescription: "<p>Ships</p>" }),
      page(4, { LicenseShortName: "Public domain", Restrictions: "trademarked" }),
      page(5, { LicenseShortName: "Public domain" }, { width: 100 }),
    ] } });
  } });
  assert.deepEqual(found.map(({ author, licence, about, title }) => ({ author, licence, about, title })), [{ author: "Ann & Co", licence: "CC BY-SA 4.0", about: "Ships", title: "Ship 1" }]);
  assert.equal(asked.url.hostname, "commons.wikimedia.org");
  assert.match(asked.url.searchParams.get("gsrsearch"), /red cliffs/);
  assert.match(asked.agent, /^meeting-cards\//);
});

test("loads real pictures from Commons only", async () => {
  const of = (body, headers) => loadPicture({ file: "https://upload.wikimedia.org/a.png" }, { fetch: async () => new Response(body, { headers }) });
  assert.equal((await of(PNG)).type, "image/png");
  await assert.rejects(of("<html>"), /not a picture/);
  await assert.rejects(of(PNG, { "content-length": "99999999" }), /too large/);
  await assert.rejects(loadPicture({ file: "https://example.org/a.png" }, { fetch: async () => new Response(PNG) }), /unexpected address/);
  assert.equal(pictureType(Buffer.from("GIF89a")), null);
  assert.equal((await loadPicture({ file: "https://thumb.wikimedia.org/a.png" }, { fetch: async () => new Response(PNG) })).type, "image/png");
  await assert.rejects(findPictures("x", { fetch: async () => json({ error: { code: "ratelimited" } }) }), /ratelimited/);
  const busy = [json({ error: { code: "cirrussearch-too-busy-error" } }), json({ query: { pages: [] } })];
  assert.deepEqual(await findPictures("x", { fetch: async () => busy.shift(), retryMs: 1 }), []);
  assert.equal(busy.length, 0);
});

test("research gives notes with pages, continues a paused turn, and nothing without pages", async () => {
  const requests = [];
  const page = { url: "http://news.example.org/a", title: "A", page_age: "December 1, 2026" };
  const replies = [
    { stop_reason: "pause_turn", content: [{ type: "web_search_tool_result", content: [{ url: "https://www.b.example/b", title: "B" }, page] }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "It rained.", citations: [{ url: page.url }] }] },
  ];
  const client = { messages: { create: async (request) => (requests.push(structuredClone(request)), replies.shift()) } };
  const found = await research({ client, model: "m", options: {}, question: "Rain?", today: new Date("2026-12-28") });
  assert.equal(found.notes, "It rained.");
  assert.deepEqual(found.pages.map(({ site }) => site), ["news.example.org", "b.example"]);
  assert.equal(requests[1].messages[1].role, "assistant");
  assert.equal(requests[0].tools[0].max_uses, 3);
  const bare = { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "web_search_tool_result", content: { error_code: "unavailable" } }, { type: "text", text: "From memory" }] }) } };
  assert.deepEqual(await research({ client: bare, model: "m", options: {}, question: "x" }), { notes: "", pages: [] });
});

test("a poster is asked for, waited for and loaded; a refusal keeps its status", async () => {
  const answers = [json({ id: "p1", status: "pending" }), json({ status: "generating" }), json({ status: "completed", content_url: "https://files.example/x.png" }), new Response(PNG)];
  const seen = [];
  const fetch = async (url, init) => (seen.push([String(url), init]), answers.shift());
  assert.equal((await drawPoster({ key: "k", prompt: "Ships", fetch, pollMs: 1 })).type, "image/png");
  assert.match(JSON.parse(seen[0][1].body).prompt, /^Ships[\s\S]*No real living person/);
  assert.equal(seen[3][1].headers["xi-api-key"], undefined, "the key goes to ElevenLabs only");
  await assert.rejects(drawPoster({ key: "k", prompt: "x", fetch: async () => json({ detail: { status: "paid_plan_required" } }, 402) }), (error) => error.status === 402);
  await assert.rejects(drawPoster({ key: "k", prompt: "x", pollMs: 1, fetch: async (_, init) => (init.method ? json({ id: "p" }) : json({ status: "failed", failure_reason: "moderation" })) }), /moderation/);
});
