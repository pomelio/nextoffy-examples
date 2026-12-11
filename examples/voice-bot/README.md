# Voice Bot (NextOffy example bot, Node.js)

A bot you talk to. In NextOffy, choose it in the bot ball, tap the ball to **wake** it, then **hold the ball** (or press the record button in the box beside it) and speak. Release, then press **Send**. The bot:

1. downloads the recording (`files.download`) and turns it into text with **its own** speech to text: Whisper on this machine, or ElevenLabs. The vendor runs and pays for it; the person who installs the bot only buys the bot;
2. tells NextOffy what it understood (`copilot.transcript`, shown under the voice message in the owner's history);
3. works out what the owner wants with Claude Haiku (structured output), with simple rules as a fallback;
4. for "拍摄一张照片" / "take a photo": asks NextOffy for a photo of the meeting's stage (`owner.capture`). The bot sees what its owner sees in a meeting, never their own camera: outside a meeting NextOffy answers `not_in_meeting` and the bot says to join one. The owner's NextOffy in the room takes it while the bot is awake. The bot waits for `owner.captured`, describes the photo with Claude and answers with a Markdown card showing it, with **Take another** / **Done**;
5. for "请录制三秒视频" / "record a 3 second video": the same with a clip of the stage and the room's sound (`owner.capture {kind: "video", seconds}`, 1 to 30 seconds; the owner's voice too when the audio channel is on; the owner sees a countdown and may stop it sooner). It describes one frame (ffmpeg, `still.mjs`) and answers with a card playing the clip, with **Record another** / **Done**;
6. for anything else: answers with a Markdown card.

Asleep, the bot gets nothing: no events, no audio, no camera. Everything the owner and the bot exchange is kept in the owner's NextOffy history (`/bot-history`) until they delete it; the bot itself keeps nothing.

## Files

| File | What |
|---|---|
| `bot.mjs` | HTTPS Webhook, GraphQL client and media channel, the question → transcript → intent → photo/answer flow |
| `stt.mjs` | speech to text: `ffmpeg` → 16 kHz mono, Whisper (`@huggingface/transformers`, ONNX on the CPU) or ElevenLabs |
| `intent.mjs` | Claude Haiku: intent (structured output) and photo descriptions |
| `still.mjs` | one JPEG frame of a clip (ffmpeg), for the description |
| `lib.mjs` | the pure parts: signature, provider choice, ffmpeg arguments, rule fallback, card Markdown (unit-tested) |
| `manifest.json` | the bot's manifest: scopes, the bot ball entries (`copilot`), its icon |

## Run it locally

Needs Node.js 22.12 or later and `ffmpeg` on the PATH.

```bash
cp .env.example .env   # BOT_APP_ID, BOT_SECRET, ANTHROPIC_API_KEY, STT_PROVIDER
npm ci
npm test
npm start
```

- `STT_PROVIDER=local` (default): Whisper `onnx-community/whisper-base` (about 150 MB, downloaded to `MODEL_CACHE` on first use; a few seconds for a short question on a laptop CPU). Set `WHISPER_LANGUAGE` to the language your users speak (default `chinese`): it transcribes and never translates.
- `STT_PROVIDER=elevenlabs`: `ELEVENLABS_API_KEY` and `ELEVENLABS_MODEL` (default `scribe_v2`).

Register the manifest in the developer platform. For production, set
`webhook_url` to your public HTTPS `/events` endpoint and `media_url` to `wss://…/media` and use an icon
you host (PNG, JPEG, WebP or GIF; NextOffy refuses SVG). Install the draft for yourself, choose it in the bot ball, wake it
and talk.

The examples keep recent webhook event IDs in memory. Store and deduplicate
events durably in a production worker before replying to the webhook.
