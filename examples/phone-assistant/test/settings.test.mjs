import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { changesFrom, csrfToken, readSession, renderPage, sessionKey, signSession } from "../settings.mjs";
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
