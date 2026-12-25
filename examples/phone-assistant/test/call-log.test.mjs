import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { CallLog } from "../call-log.mjs";

test("what was said is kept by day and gone within 30 days", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "call-log-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = new CallLog({ dir });
  assert.equal(await log.sweep(), 0);
  const start = Date.parse("2026-12-01T00:00:00Z");
  await Promise.all([log.write("caller: hello\nthere", start), log.write("assistant: hi", start + 1000)]);
  assert.equal(await readFile(join(dir, "calls", "2026-12-01.log"), "utf8"), "00:00:00 caller: hello there\n00:00:01 assistant: hi\n");
  await log.write("caller: later", start + 5 * 86_400_000);
  await writeFile(join(dir, "calls", "other.txt"), "not ours");
  assert.equal(await log.sweep(start + 28 * 86_400_000), 0);
  // A sweep a day: the last chance before a line is 30 days old.
  assert.equal(await log.sweep(start + 29 * 86_400_000), 1);
  assert.deepEqual((await readdir(join(dir, "calls"))).sort(), ["2026-12-06.log", "other.txt"]);
});
