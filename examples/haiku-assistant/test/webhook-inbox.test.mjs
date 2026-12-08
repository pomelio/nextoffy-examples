import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);

test("encrypted pending messages survive a restart and are not drafted twice", async () => {
  const dir = await mkdtemp(join(tmpdir(), "haiku-inbox-"));
  const file = join(dir, "inbox.sqlite");
  const source = `
    const event = { id: "1.0", installation: "test", type: "message.posted",
      data: { text: "private-recovery-test-message" } };
    let resolve;
    const done = new Promise((r) => { resolve = r; });
    const inbox = webhookInbox({
      file: process.argv[1], secret: "test-secret",
      handleEvent: async (received, markDraftRequested) => {
        assert.equal(received.data.text, event.data.text);
        markDraftRequested();
        console.log("draft write");
        resolve();
      },
      onError: (error) => { throw error; },
    });
    await inbox.accept(event);
    if (process.argv[2] === "crash") process.exit(0);
    if (process.argv[2] === "resume") await done;
    await inbox.accept(event);
    await pause(30);
  `;
  const script = `
    import assert from "node:assert/strict";
    import { setTimeout as pause } from "node:timers/promises";
    import { webhookInbox } from ${JSON.stringify(new URL("../webhook-inbox.mjs", import.meta.url))};
    ${source}
  `;
  const launch = (mode) => run(process.execPath, ["--input-type=module", "-e", script, file, mode], { timeout: 5000 });
  try {
    assert.equal((await launch("crash")).stdout, "");
    assert.ok(!(await readFile(file)).includes("private-recovery-test-message"));
    assert.equal((await launch("resume")).stdout, "draft write\n");
    assert.equal((await launch("retry")).stdout, "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
