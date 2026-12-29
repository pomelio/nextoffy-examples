// The bot's engines against NextOffy's real models. It costs a few cents and
// needs a key and a pass, so it is not part of `npm test`; nextoffy-my's test
// `a_bot_uses_the_real_models` runs it (ffmpeg must be installed).

import { spawnSync } from "node:child_process";

import { translate } from "../captions.mjs";
import { engines } from "../engines.mjs";
import { FRAME_BYTES, SAMPLE_RATE, callPrompt, wav } from "../lib.mjs";
import { phoneTurn } from "../phone-agent.mjs";
import { research } from "../sources.mjs";

const { NEXTOFFY_KEY, NEXTOFFY_PASS } = process.env;
const ai = engines({ pass: async () => NEXTOFFY_PASS });
const own = (more) => ({ talk_provider: "nextoffy", hear_provider: "nextoffy", speak_provider: "nextoffy", nextoffy_key: NEXTOFFY_KEY, language: "en", ...more });
const signal = AbortSignal.timeout(100_000);
let bad = 0;
// A key may have eight calls open; a live transcription is one of them.
let free = 5;
const waiting = [];
async function check(name, work) {
  if (free > 0) free -= 1;
  else await new Promise((resolve) => waiting.push(resolve));
  const from = performance.now();
  try {
    const [fine, detail] = await work();
    if (!fine) bad += 1;
    console.log(`${fine ? "ok  " : "BAD "} ${name}: ${detail} (${Math.round(performance.now() - from)} ms)`);
  } catch (error) {
    bad += 1;
    console.log(`BAD  ${name}: ${error.stack}`);
  } finally {
    if (waiting.length) waiting.shift()();
    else free += 1;
  }
}
async function say(text, voice) {
  const from = performance.now();
  const parts = [];
  let first = 0;
  for await (const part of ai.speak("i", own({ nextoffy_voice: voice })).speak({ text, signal })) {
    first ||= performance.now() - from;
    parts.push(part);
  }
  return { pcm: Buffer.concat(parts), first: Math.round(first) };
}

const LINE = "Please tell him the invoice for order seven is wrong.";
let spoken = Buffer.alloc(0);
await Promise.all([
  ...["ming-3-tts/emma", "qwen3-tts/ryan", "moss-tts-1.5/claire"].map((voice) => check(`speak and hear, ${voice}`, async () => {
    const { pcm, first } = await say(LINE, voice);
    if (voice.startsWith("ming")) spoken = pcm;
    const heard = await ai.hear("i", own()).transcribe({ pcm, language: "en", signal });
    return [/invoice/i.test(heard.text) && heard.language === "en", `first sound ${first} ms, ${(pcm.length / 2 / SAMPLE_RATE).toFixed(1)} s, “${heard.text}”`];
  })),
  check("speak and hear Chinese", async () => {
    const { pcm } = await say("请告诉他，明天下午三点我来接他。", "ming-3-tts/lingkai");
    const heard = await ai.hear("i", own()).transcribe({ pcm, signal });
    return [heard.language === "zh" && /三点|3点|3:00/.test(heard.text), `“${heard.text}”`];
  }),
]);
await Promise.all([
  check("a WebM recording", async () => {
    const webm = spawnSync("ffmpeg", ["-loglevel", "error", "-i", "pipe:0", "-c:a", "libopus", "-f", "webm", "pipe:1"], { input: wav(spoken, SAMPLE_RATE) }).stdout;
    const text = await ai.hear("i", own()).transcribeFile({ bytes: webm, type: "audio/webm", signal });
    return [/invoice/i.test(text), `“${text}”`];
  }),
  check("live captions", async () => {
    const lines = [];
    let partials = 0;
    const ears = ai.hear("i", own()).live({ onPartial: () => (partials += 1), onFinal: (text, language) => lines.push(`${language}: ${text}`), onFailure: (error) => lines.push(`failed: ${error.message}`) });
    const sound = Buffer.concat([spoken, Buffer.alloc(SAMPLE_RATE * 2), spoken, Buffer.alloc(SAMPLE_RATE * 4)]);
    for (let at = 0; at + FRAME_BYTES <= sound.length; at += FRAME_BYTES) {
      ears.push(sound.subarray(at, at + FRAME_BYTES));
      await new Promise((resolve) => setTimeout(resolve, 19));
    }
    for (let i = 0; i < 50 && lines.length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    ears.stop();
    return [lines.length >= 2 && lines.every((line) => /^en: /.test(line)) && /invoice/i.test(lines.join()), `${partials} partials, ${JSON.stringify(lines)}`];
  }),
  ...["glm-5.4", "glm-5.3-flash", "deepseek-v4.1-flash"].flatMap((model) => {
    const talk = ai.talk("i", own({ nextoffy_model: model }));
    const turn = async (messages) => {
      let text = "";
      for await (const part of phoneTurn({ ...talk, system: callPrompt({ ownerName: "Alex", callerName: "Sam", language: "en", greeted: "Hi, I'm Alex's AI assistant. What's this about?" }), messages, signal })) text += part;
      return text.trim();
    };
    return [
      check(`${model}: a first turn`, async () => {
        const text = await turn([{ role: "user", content: "Can Alex come over tomorrow afternoon to look at the boiler?" }]);
        return [text.length > 5 && !text.includes("[[END]]"), text];
      }),
      check(`${model}: the goodbye`, async () => {
        const text = await turn([{ role: "user", content: "Can Alex come over tomorrow at three?" }, { role: "assistant", content: "So you'd like Alex to come over tomorrow at three. Anything else?" }, { role: "user", content: "No, that's all. Thanks, bye!" }]);
        // Without a hang-up or a word, call.mjs says goodbye and hangs up itself.
        return [text.includes("[[END]]") || /bye|day|care/i.test(text), text];
      }),
      check(`${model}: a translation`, async () => {
        const made = await translate({ ...talk, signal, text: "We meet on Monday at nine.", languages: ["zh-CN", "ja"], before: [] });
        return [/周一|星期一/.test(made["zh-CN"] ?? "") && /月曜/.test(made.ja ?? ""), JSON.stringify(made)];
      }),
      check(`${model}: facts from Wikipedia`, async () => {
        const asked = [];
        const { pages, notes } = await research({ ...talk, question: "When did the Sydney Harbour Bridge open?", signal, fetch: (url, options) => {
          asked.push(`${new URL(url).hostname}: ${new URL(url).searchParams.get("gsrsearch")}`);
          return fetch(url, options);
        } });
        return [pages.length > 0 && /1932/.test(notes), `${asked.join(", ")} -> ${pages.map((page) => page.title).join(", ")}`];
      }),
    ];
  }),
]);
console.log(bad === 0 ? "all fine" : `${bad} failed`);
process.exit(bad ? 1 : 0);
