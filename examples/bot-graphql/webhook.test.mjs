import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import test from "node:test";
import { verifySignature, webhookHandler } from "./webhook.mjs";

test("a retry is ignored while two events in one outbox sequence are delivered", async () => {
  const secret = "test-secret";
  const received = [];
  const handle = webhookHandler({
    appId: "test-app",
    verify: (header, body) => verifySignature(secret, header, body, 100),
    onEvent: (event) => received.push(event.id),
  });

  async function request(id, valid = true) {
    const body = JSON.stringify({ id, seq: 3, installation: "test-installation", type: "test" });
    const tag = createHmac("sha256", secret).update(`100.${body}`).digest("hex");
    const incoming = Object.assign(Readable.from([Buffer.from(body)]), {
      method: "POST",
      url: "/events",
      headers: { "x-nextoffy-app": "test-app", "x-nextoffy-signature": `t=100,v1=${valid ? tag : "0".repeat(64)}` },
    });
    let status;
    await handle(incoming, {
      writeHead: (value) => {
        status = value;
        return { end() {} };
      },
    });
    return status;
  }

  assert.equal(await request("3.0"), 204);
  assert.equal(await request("3.0"), 204);
  assert.equal(await request("3.1"), 204);
  assert.equal(await request("3.2", false), 401);
  assert.deepEqual(received, ["3.0", "3.1"]);
});

test("a signed ping is acknowledged and never reaches the bot", async () => {
  const secret = "test-secret";
  const received = [];
  const accepted = [];
  const handle = webhookHandler({
    appId: "test-app",
    verify: (header, body) => verifySignature(secret, header, body, 100),
    onEvent: (event) => received.push(event.id),
    accept: async (event) => accepted.push(event.id),
  });
  async function ping(valid) {
    const body = JSON.stringify({ seq: 0, id: "ping.1", type: "ping", at: "2026-12-16T00:00:00Z", installation: "made-up", owner: "made-up", data: {} });
    const tag = createHmac("sha256", secret).update(`100.${body}`).digest("hex");
    const incoming = Object.assign(Readable.from([Buffer.from(body)]), {
      method: "POST",
      url: "/events",
      headers: { "x-nextoffy-app": "test-app", "x-nextoffy-signature": `t=100,v1=${valid ? tag : "0".repeat(64)}` },
    });
    let status;
    await handle(incoming, { writeHead: (value) => ((status = value), { end() {} }) });
    return status;
  }
  assert.equal(await ping(true), 204);
  assert.equal(await ping(false), 401);
  assert.deepEqual(received, []);
  assert.deepEqual(accepted, []);
});
