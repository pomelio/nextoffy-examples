// One frame of a clip of the meeting's stage, for Claude to describe.

import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { stillArgs } from "./lib.mjs";

/** A JPEG `at` seconds into the clip (`null` if ffmpeg could not read it). */
export async function stillOf(bytes, at) {
  const folder = await mkdtemp(join(tmpdir(), "haiku-assistant-"));
  const input = join(folder, "clip");
  try {
    await writeFile(input, bytes);
    return await new Promise((resolve) => {
      const ffmpeg = spawn("ffmpeg", stillArgs(input, at), { stdio: ["ignore", "pipe", "ignore"] });
      const chunks = [];
      ffmpeg.stdout.on("data", (chunk) => chunks.push(chunk));
      ffmpeg.on("error", () => resolve(null));
      ffmpeg.on("close", (code) => {
        const jpeg = Buffer.concat(chunks);
        resolve(code === 0 && jpeg.length > 0 ? jpeg : null);
      });
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
