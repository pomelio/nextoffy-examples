# Phone Assistant (NextOffy example bot, Node.js)

A bot that **answers your calls while you are away**. It picks up, greets the caller, talks with them in their language, follows your instructions, and hangs up when they're done. Afterwards it sends you a short note in NextOffy: who called, what they wanted, and anything it promised.

It shows how a bot holds a call for its owner with NextOffy's [delegation](https://developer.nextoffy.com/docs/delegation):

- it declares `"abilities": ["llm", "stt", "tts"]`. NextOffy offers Calls delegation only to a bot that thinks, hears and speaks;
- it answers `call.ringing` with `calls.answer`;
- it talks over the two-way media WebSocket `nextoffy.media.2`.

Each owner brings their own keys. They save a Claude (Anthropic) key and an ElevenLabs key on the bot's settings page, so they pay for what their calls use and the provider pays for nothing.

## How a call goes

```
caller ──► NextOffy ──call.ringing──► bot (keys saved?) ──calls.answer──► NextOffy
                                                                              │
          caller's voice  ◄── stream 1, 20 ms PCM ── wss://…/media (nextoffy.media.2)
          bot's voice     ──► stream 4, 20 ms PCM ──►         │
                                                               ▼
 voice detector → ElevenLabs speech to text → Claude (streamed) → ElevenLabs text to speech
```

1. **Ringing.** With Calls delegation on, NextOffy sends `call.ringing` `{call, conversation, caller {id, name}, answer_deadline, video}` and waits **5 seconds** before ringing the owner's devices. If the owner hasn't saved both keys, the bot does nothing and their devices ring as usual.
2. **Answering.** `calls.answer {call}` with a fresh `requestId`. NextOffy joins the bot to the call as a participant and opens a WebSocket to `media_url` with subprotocol `nextoffy.media.2`, signed like webhooks (over `installation.session`). If the owner joins the call from one of their devices, they take over and the bot's media ends.
3. **The start frame** names the call (`meeting`), the `installation`, the `owner`, the bot's `participant` id, and its `streams`:
   - `{id: 1, kind: "audio", direction: "from_meeting", source: "mix_minus"}`: everyone but the bot, so it never hears itself;
   - `{id: 4, kind: "audio", direction: "to_meeting"}`: the bot's voice.
4. **Audio** is PCM16 LE, 24 kHz, mono, in 20 ms frames of 480 samples: `[stream u8][kind u8 = 0][seq u32 BE][960 bytes]`. The bot sends its voice on stream 4 **in real time**: one frame every 20 ms, a few frames ahead at most (`Player` in `call.mjs`).
5. **A turn:**
   - an energy-based voice detector cuts out what the caller said (it ends after 0.7 s of silence);
   - ElevenLabs turns it into text (`scribe_v2`);
   - Claude streams a short reply;
   - each finished sentence goes to ElevenLabs text to speech (`pcm_24000`, `eleven_flash_v2_5`) and straight into the call. The voice is the owner's choice, or else the first default voice their account lists (free ElevenLabs plans can't use library voices through the API).

   If the caller talks over the bot, it stops and listens.
6. **Hanging up.** When the caller says goodbye, Claude ends its reply with `[[END]]`. The bot says its last words and sends `calls.leave`. It also hangs up after 60 s of silence, or after 10 minutes. A `stop` frame or a closed socket means the caller hung up.
7. **The note.** Claude summarises the transcript. The bot shows it as a card beside the owner's bot ball (`owner.notify {text}`), and keeps it in the owner's chats with `owner.note {text}`: NextOffy posts it in a group named after the bot, with only the owner in it.

## Files

| File | What |
|---|---|
| `bot.mjs` | the Webhook, answering, the signed media upgrade, the settings page and the icon |
| `call.mjs` | one answered call: the voice detector, speech to text, Claude, text to speech, barge-in, hanging up and the note (`PhoneCall`, `Player`) |
| `speech.mjs` | ElevenLabs speech to text and streamed text to speech in the call's format |
| `lib.mjs` | the pure parts: media frames, voice detector, WAV, sentence splitting, prompts (unit-tested) |
| `settings.mjs`, `settings-store.mjs` | the provider settings page (from the Haiku Assistant example): keys sealed on disk with AES-256-GCM |
| `manifest.json` | the manifest: `abilities`, `delegation_version`, the "Answer my calls" feature |

## Run it

Needs Node.js 22.12 or later.

```bash
cp .env.example .env   # BOT_APP_ID, BOT_SECRET, SETTINGS_KEY, NEXTOFFY_URL
npm install
npm test
npm start
```

1. Register the bot on [developer.nextoffy.com](https://developer.nextoffy.com) with `manifest.json`. Point its URLs at where this server is reachable (HTTPS and WSS in production).
2. Install it in NextOffy, choose it in the bot ball, and open **Provider settings** to save your Anthropic and ElevenLabs keys. You can also set a voice, a greeting and instructions, for example "I'm travelling until Monday; for anything urgent, ask them to email me."
3. In the bot ball panel, under **Delegation**, turn on **Calls** and choose **Enable delegation**. Delegation must be available to your account.
4. Have someone call you. The bot answers within 5 seconds, and your devices don't ring.

## Latency and cost

A turn usually takes 1.5–3 s from when the caller stops talking to the bot's first words: speech to text about 0.5–1 s, Claude's first sentence about 0.5–1 s, and the first audio about 0.3 s. Haiku is the fastest model. For quicker turns, swap in a streaming speech-to-text service and start Claude on partial transcripts.

Each turn costs one speech-to-text request, one Claude request and text to speech for the reply, all on the owner's keys. The bot keeps no audio.

## Privacy

Audio is handled in memory only. The caller's words go to ElevenLabs and Claude under the owner's keys, and only for this call. The bot logs the conversation for operations. Say so in your `data_retention` and privacy policy, and tell callers they're speaking with an assistant (the default greeting does).
