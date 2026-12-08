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
