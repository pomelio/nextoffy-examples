// The whole bot: a message to send, and the city it asks for.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { PendingCards } from "../cards.mjs";
import { SettingsStore } from "../settings-store.mjs";

test("messages and the weather, from the question to the answered card", { timeout: 30_000 }, async (t) => {
  const app = "test-app", secret = "test-secret", installation = randomUUID(), key = Buffer.alloc(32, 7);
  const dir = await mkdtemp(join(tmpdir(), "assistant-commands-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await new SettingsStore({ dir, key }).update(installation, { talk_provider: "anthropic", anthropic_key: "sk-ant-test" });
  const keyFile = join(dir, "apple.p8");
  await writeFile(keyFile, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }));
  // Apple, as the bot's own process sees it.
  const preload = `data:text/javascript,${encodeURIComponent(`const real = fetch; globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "object" && "url" in input ? input.url : input);
    if (!url.hostname.endsWith("apple.com")) return real(input, init);
    return Response.json(url.pathname === "/v1/token" ? { accessToken: "t", expiresInSeconds: 1800 }
      : url.pathname === "/v1/geocode" ? { results: url.searchParams.get("q") === "Sydney" ? [{ coordinate: { latitude: -33.87, longitude: 151.21 }, country: "Australia", countryCode: "AU", name: "Sydney" }] : [] }
      : { currentWeather: { conditionCode: "Clear", temperature: 21 } });
  };`)}`;
  const commands = [];
  const mock = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    const send = (answer) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
    if (req.url.startsWith("/v1/messages")) {
      const last = body.messages.at(-1).content;
      const use = (...calls) => send({ id: "m", type: "message", role: "assistant", stop_reason: "tool_use", content: calls.map(([name, input], at) => ({ type: "tool_use", id: `u${at}`, name, input })) });
      const city = { question: "Which city are you in?", choices: ["Sydney"] };
      if (Array.isArray(last) && last[0].type === "tool_result") {
        if (last[0].is_error) return use(["ask_owner", { ...city, question: "Which city and country?" }]);
        return send({ id: "m", type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: `# Weather\n\n${JSON.parse(last.at(-1).content).now.temperature}` }] });
      }
      if (last.endsWith("nearly there")) return use(["prepare_text_message", { to: "John", body: "I'm nearly there." }]);
      const named = last.split("They said: ")[1];
      if (named) return use(["save_home_city", { city: last.split("They said: ").at(-1) }], ["get_weather", {}]);
      if (last.includes("ten minutes")) {
        assert.match(last, /1\. \{"kind":"message","what":"message","to":"John","body":"I'm nearly there\."\}/);
        return use(["withdraw_card", { number: 1 }], ["prepare_text_message", { to: "John", body: "Ten minutes." }]);
      }
      return last.includes("own city: not known") ? use(["ask_owner", city]) : use(["get_weather", {}]);
    }
    if (body.query.includes("exchangeBotToken")) return send({ data: { exchangeBotToken: { accessToken: installation, expiresAt: "2100-01-01T00:00:00Z" } } });
    if (!body.query.includes("botCommand")) return send({ data: { botInstallation: { profile: { displayName: "Ann", timeZone: "Australia/Sydney" } } } });
    commands.push({ name: body.variables.command, params: body.variables.parameters });
    return send({ data: { botCommand: { card: randomUUID() } } });
  });
  mock.listen(0, "127.0.0.1"); await once(mock, "listening");
  t.after(() => { mock.closeAllConnections(); mock.close(); });
  const origin = `http://127.0.0.1:${mock.address().port}`;
  const bot = spawn(process.execPath, ["--import", preload, new URL("../bot.mjs", import.meta.url).pathname], { env: {
    PATH: process.env.PATH, BOT_PORT: "0", BOT_APP_ID: app, BOT_SECRET: secret, SETTINGS_KEY: key.toString("base64"), SETTINGS_DIR: dir,
    ANTHROPIC_BASE_URL: origin, NEXTOFFY_URL: origin, APPLE_TEAM_ID: "T", APPLE_SERVICE_ID: "s", APPLE_KEY_ID: "K", APPLE_KEY_FILE: keyFile,
  }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => bot.kill());
  const lines = createInterface({ input: bot.stdout }); t.after(() => lines.close());
  let port; for await (const line of lines) { const found = /My Assistant on http:\/\/127\.0\.0\.1:(\d+)/.exec(line); if (found) { port = found[1]; break; } }
  bot.stdout.resume();
  const logged = async () => readFile(join(dir, "logs", `${new Date().toISOString().slice(0, 10)}.log`), "utf8").catch(() => "");
  const deliver = async (type, data, count) => {
    const event = JSON.stringify({ installation, id: randomUUID(), type, at: new Date().toISOString(), data });
    const seconds = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${seconds}.${event}`).digest("hex");
    const response = await fetch(`http://127.0.0.1:${port}/events`, { method: "POST", body: event, headers: { "x-nextoffy-app": app, "x-nextoffy-signature": `t=${seconds},v1=${signature}` } });
    assert.equal(response.status, 204);
    await t.waitFor(() => assert.equal(commands.length, count), { timeout: 8000 });
    return commands.at(-1);
  };
  const cardShown = async (kind, times) => t.waitFor(async () => assert.equal((await logged()).split(`a card waits: ${kind}`).length - 1, times), { timeout: 4000 });
  const waiting = async () => (await import("node:fs/promises")).readdir(join(dir, "cards", installation));
  const ask = (text, count) => deliver("cockpit.asked", { ask: randomUUID(), context: "anywhere", text }, count);

  const message = await ask("Text John that I'm nearly there", 1);
  assert.match(message.params.markdown, /"compose":"message"/);
  await cardShown("message", 1);
  const [first] = await waiting();
  // Said again, another way: the same card, with the new text.
  const changed = await ask("No, tell him ten minutes", 2);
  assert.equal(changed.name, "assist.card_update");
  assert.equal(changed.params.card, first.replace(".json", ""));
  assert.match(changed.params.markdown, /"default":"Ten minutes\."/);
  await cardShown("message", 2);
  assert.deepEqual(await waiting(), [first]);
  const done = await deliver("card.submitted", { card: changed.params.card, action: "open", values: {}, outcome: "sent" }, 3);
  assert.equal(done.name, "assist.card_update");
  assert.match(done.params.markdown, /^# Sent to John/);

  const city = await ask("What's the weather?", 4);
  assert.match(city.params.markdown, /^# Which city are you in\?[^]*"id":"answer-1","label":"Sydney"/);
  await cardShown("ask", 1);
  const card = (await waiting())[0].replace(".json", "");
  // An answer is said, or is a button: the same card goes on.
  const again = await ask("Sidnee", 5);
  assert.equal(again.name, "assist.card_update");
  assert.match(again.params.markdown, /^# Which city and country\?/);
  const weather = await deliver("card.submitted", { card, action: "answer-1", values: {}, outcome: null }, 6);
  assert.equal(weather.params.card, card);
  assert.match(weather.params.markdown, /^# Weather\n\n21°C\n\n\[Apple Weather\]/);
  const next = await ask("What's the weather?", 7);
  assert.match(next.params.markdown, /^# Weather\n\n21°C/);
  assert.doesNotMatch(await logged(), /John|Sydney|nearly/);
});

test("a card its owner closed is over", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cards-")), installation = randomUUID();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cards = new PendingCards({ dir, key: Buffer.alloc(32, 7) });
  const closed = randomUUID();
  await cards.put(installation, closed, { kind: "message", to: "John" });
  assert.deepEqual((await cards.recent(installation)).map(({ card }) => card), [closed]);
  assert.deepEqual(await cards.recent(installation, { screen: [randomUUID()] }), []);
  assert.equal((await cards.recent(installation, { screen: [closed] })).length, 1);
});
