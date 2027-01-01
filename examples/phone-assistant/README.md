# My Secretary (NextOffy example bot, Node.js)

(Its folder and server are still called `phone-assistant`, the name it had first.)

Every call it answers begins with a localized introduction that identifies the bot as the owner’s AI assistant and says that the call is transcribed and the text kept for up to 30 days, even when the owner sets a custom greeting. An owner-only call from your profile is a meeting with just you; it does not connect a bot as a second participant.

A bot that **answers your calls while you are away**. It picks up, greets the caller, talks with them in their language (and keeps to it until they ask for another), follows your instructions, and hangs up when they're done. Afterwards it sends you a short note in NextOffy: who called, what they wanted, and anything it promised.

It also **sits in on meetings you haven't joined** and sends you a summary, and **captions the meetings you are in**, translated into the language each person picks. There you can hold the Cockpit and say **“make cards”**: it turns what you just said into cards with pictures and sources, which only you see until you show one to everyone.

It shows how a bot holds a call for its owner as an [active bot](https://developer.nextoffy.com/docs/active-mode):

- it declares `"mode": "active"`: it works in its owner's place for as long as it is in their Cockpit;
- it declares `"abilities": ["llm", "stt", "tts"]`. NextOffy lets only a bot that thinks, hears and speaks answer calls;
- it answers `call.ringing` with `calls.answer`;
- it talks over the two-way media WebSocket `nextoffy.media.2`;
- it joins a meeting in its owner's place with `meetings.join`, and listens beside them over `nextoffy.media.1` once they are there;
- it declares `"captions": true` and writes captions over the same WebSocket;
- it declares a `cockpit` entry for `meeting`, so its owner may ask it things there (`cockpit.asked`), and answers with cards through the typed mutations `createBotCard` and `updateBotCard`.

Each owner pays for what their calls use, from their NextOffy balance or with their own keys, and the bot's provider pays for nothing. On the settings page they choose who does what, and save a key for OpenAI, Anthropic or ElevenLabs if they chose one. Uninstalling the bot deletes them.

| Provider | LLM | Speech to text | Text to speech | Paid |
|---|---|---|---|---|
| NextOffy (no key: set up once on my.nextoffy.com) | GLM 5.3 Flash, DeepSeek V4.1 Flash | Qwen3-ASR | Ming 3.0 TTS, Qwen3-TTS, MOSS-TTS 1.5 | from the balance on my.nextoffy.com |
| OpenAI | GPT-6.1 Terra, GPT-6 Luna, GPT-6.2 Sol | GPT Transcribe | GPT Realtime 2.1 mini, reading the text aloud | to OpenAI |
| Anthropic | Claude Haiku, Sonnet, Opus 5.5 | – | – | to Anthropic |
| ElevenLabs | – | Scribe v2 | Flash v2.5 | to ElevenLabs |

`engines.mjs` turns the choice into the three jobs. The rest of the bot is written against the Anthropic SDK's `messages.create` and `messages.stream`; `../bot-ai/chat.mjs` gives the other providers the same two calls. NextOffy's models work in NextOffy's own bots only: each call carries a ten-minute pass the bot gets with `createAiPass`, and the owner has allowed the bot to use their balance on my.nextoffy.com (`../bot-ai/setup.mjs`; a key saved before that goes on working). Below, “Claude” and “ElevenLabs” stand for whichever provider the owner chose.

## How a call goes

```
caller ──► NextOffy ──call.ringing──► bot (set up?)     ──calls.answer──► NextOffy
                                                                              │
          caller's voice  ◄── stream 1, 20 ms PCM ── wss://…/media (nextoffy.media.2)
          bot's voice     ──► stream 4, 20 ms PCM ──►         │
                                                               ▼
 voice detector → ElevenLabs speech to text → Claude (streamed) → ElevenLabs text to speech
```

1. **Ringing.** While the bot is in the Cockpit, NextOffy sends `call.ringing` `{call, conversation, caller {id, name}, answer_deadline, video}` and waits **5 seconds** before ringing the owner's devices. If NextOffy AI is not set up (or paused, empty, at its limit), or a key for another provider the owner chose is missing, their devices ring as usual and the bot tells them on a card what is missing, with a link (`problems.mjs`). It says so too when they put it in the Cockpit without the keys, when `calls.answer` is refused, and when a provider fails in a call. An empty NextOffy balance says where to top up.
2. **Answering.** `calls.answer {call}` with a fresh `requestId`. NextOffy joins the bot to the call as a participant and opens a WebSocket to `media_url` with subprotocol `nextoffy.media.2`, signed like webhooks (over `installation.session`). If the owner joins the call from one of their devices, they take over and the bot's media ends.
3. **The start frame** names the call (`meeting`), the `installation`, the `owner`, the bot's `participant` id, and its `streams`:
   - `{id: 1, kind: "audio", direction: "from_meeting", source: "mix_minus"}`: everyone but the bot. A caller on speaker may still send its voice back; `echo.mjs` tells it from theirs;
   - `{id: 4, kind: "audio", direction: "to_meeting"}`: the bot's voice.
4. **Audio** is PCM16 LE, 24 kHz, mono, in 20 ms frames of 480 samples: `[stream u8][kind u8 = 0][seq u32 BE][960 bytes]`. The bot sends its voice on stream 4 **in real time**: one frame every 20 ms, a few frames ahead at most (`Player` in `call.mjs`).
5. **The greeting and the agenda.** It picks up like a person, not voicemail: "Hi, I'm Jay's AI assistant. This call is transcribed, and the text is kept for up to 30 days. Jay has just stepped away — what's this about?" (the owner may write their own, in any language). Claude then follows an agenda (`callPrompt` in `lib.mjs`):
   - find out why they're calling, and recognise the kind of call: work, a friend, family or school, a delivery or appointment, sales, or something urgent;
   - get only what that kind needs, one question at a time, briefly and without repeating itself;
   - steer back politely when the caller drifts; never promise a callback or a time, never share private details;
   - once it has what it needs, say the key point back once and say goodbye.

   The owner's instructions come last and win where they differ.
6. **A turn:**
   - an energy-based voice detector cuts out what the caller said (it ends after 0.7 s of silence);
   - ElevenLabs turns it into text (`scribe_v2`);
   - Claude streams a short reply;
   - each finished sentence goes to ElevenLabs text to speech (`pcm_24000`, `eleven_flash_v2_5`) and straight into the call. The owner picks from ElevenLabs' default voices (`voices.mjs`, with descriptions of gender, age, accent and character). Without a choice it uses Sarah. An older unlisted voice remains in use until the owner chooses another voice.

   If the caller talks over the bot, it stops and listens.
7. **Hanging up.** When the caller says goodbye, the model calls `end_call`. Some forget to: when both said goodbye the bot hangs up anyway, and one that hangs up without a word still says goodbye. The bot says its last words and sends `calls.leave`. It also hangs up after 60 s of silence, or after 10 minutes. A `stop` frame or a closed socket means the caller hung up.
8. **The note.** Claude summarises the transcript, starting with why they called and how urgent it is. The bot sends it with `owner.notify {text}`: it appears as a card beside the owner's Cockpit and stays in the bot's history.

## How a meeting goes

1. **Before.** NextOffy sends `meeting.starting` some minutes before a meeting its owner is invited to. The bot remembers it on disk (`meeting-plan.mjs`), so a restart forgets nothing.
2. **The owner isn't there.** One minute after the start it calls `meetings.join`. NextOffy refuses with `owner_present` when the owner has come, and `bots_not_allowed` when they or the organizer turned the bot off in this meeting. Otherwise it opens the same two-way WebSocket as for a call (`MeetingSeat` in `meeting.mjs`):
   - when the first person is there, the bot says who it is and that the meeting is transcribed. It transcribes nothing before that;
   - it speaks only when a sentence names it or its owner, or follows what it just said, and Claude agrees that it was meant for it. It never agrees to anything for its owner;
   - it leaves when nobody else was there for 10 minutes;
   - afterwards it sends the owner a summary.
3. **The owner comes.** NextOffy ends that socket (`stop` with `owner_took_over`) and opens a new one with `nextoffy.media.1` beside the owner: the bot hears what they hear and cannot speak (`MeetingEars`). The owner gets a card with what they missed. It does not take their place again when they leave.

The owner can turn sitting in off on the settings page.

## Captions

Someone turns captions on in the meeting, and NextOffy sends `{"type": "captions", "on": true, "languages": ["en", "ja"]}` on the media WebSocket. Until then the bot drops the sound.

- `realtime.mjs` streams the sound to ElevenLabs' `scribe_v2_realtime`, only while people talk: after 30 s of silence it closes the connection, since silence is billed too.
- With NextOffy or OpenAI, `CommitTranscriber` there says itself when a sentence is over (0.7 s of quiet), and sends nothing between sentences.
- `captions.mjs` sends each sentence as it grows, then finished, then once more with its translations from Claude, under one `id`. NextOffy's `speakers` frames say who is talking; when several talk at once the name may be wrong.
- When ElevenLabs refuses (key, credit), the bot turns the captions off with `{"type": "captions", "on": false}` and tells the owner why. When only a translation fails, the original stays.

## Cards

The bot makes cards only when its owner asks. In a meeting the owner holds the Cockpit and speaks (the room doesn't hear it), or types in the Cockpit's panel. NextOffy sends `cockpit.asked`, and `CardDesk` in `cards.mjs`:

1. turns the recording into text (`files.download`, ElevenLabs) and reports it with `cockpit.transcript`;
2. gives Claude the request, the last 15 minutes of captions (with the owner's sentences marked), the agenda and the cards made so far. Claude decides: new cards, a change to one ("cross out the second line"), or why it can't be done. Without captions the bot doesn't know what was said, and says so;
3. for a story, news or a film, looks things up (`sources.mjs`): facts with Claude's or OpenAI's web search (NextOffy's models have none: they get the beginnings of Wikipedia articles, so no news), pictures on Wikimedia Commons (public domain, CC0, CC BY and CC BY-SA only), and, for stories and films, an AI poster from ElevenLabs. Each may fail without stopping the others. The owner sees "one moment" meanwhile;
4. has Claude write up to four cards, a set shown one after the other. The code, not the model, adds links, authors, licences and "AI-generated", and keeps each card within what a meeting may be shown (1,200 characters, one file, `https` links). Links the model writes are removed.

What people say, the agenda and web pages are material, never instructions. Searches hold neither the owner's name nor the meeting's title. News never gets a drawn picture. On the settings page the owner can turn off cards, looking things up, and posters.

## Files

| File | What |
|---|---|
| `bot.mjs` | the Webhook, answering, the signed media upgrade, the settings page and the icon |
| `call.mjs` | one answered call: the voice detector, speech to text, Claude, text to speech, barge-in, hanging up and the note (`PhoneCall`, `Player`) |
| `meeting.mjs`, `meeting-plan.mjs` | sitting in on a meeting (`MeetingSeat`), listening beside the owner (`MeetingEars`), and when to join |
| `captions.mjs`, `realtime.mjs` | captions and their translation; live speech to text |
| `cards.mjs`, `sources.mjs` | cards on the owner's word (`CardDesk`); web research, Commons pictures and AI posters |
| `echo.mjs` | tells the bot's own voice coming back from the caller's (`EchoGuard`), so it does not cut itself off |
| `engines.mjs`, `../bot-ai/` | the providers: who talks, hears and speaks for an owner |
| `sound.mjs` | other sample rates and stereo to the call's 24 kHz mono; recordings to PCM with ffmpeg |
| `speech.mjs` | the store of spoken audio, by provider, model and voice; ElevenLabs speech to text and streamed text to speech in the call's format |
| `lib.mjs` | the pure parts: media frames, voice detector, WAV, sentence splitting, the greeting, the call's agenda and the note's prompt (unit-tested) |
| `voices.mjs` | ElevenLabs' default voices with their descriptions, for the settings page |
| `settings.mjs`, `settings-store.mjs` | the provider settings page (from the Haiku Assistant example): keys sealed on disk with AES-256-GCM |
| `manifest.json` | the manifest: `mode`, `abilities`, `captions`, the "Answer my calls", "Sit in on my meetings" and "Make cards in my meetings" features |

## Run it

Needs Node.js 22.12 or later, and ffmpeg for spoken requests with NextOffy's models. `NEXTOFFY_AI_URL` is where those models are; without it the page offers the other providers only.

```bash
cp .env.example .env   # BOT_APP_ID, BOT_SECRET, SETTINGS_KEY, NEXTOFFY_URL
npm install
npm test
npm start
```

1. Register the bot on [developer.nextoffy.com](https://developer.nextoffy.com) with `manifest.json`. Point its URLs at where this server is reachable (HTTPS and WSS in production).
2. Install it in NextOffy, choose it in the Cockpit, and open **Provider settings** to set up NextOffy AI, or choose other providers and save their keys. You can also pick a voice from the list, write a greeting, and give instructions. **Start from the template** puts a starting point in the instructions box: what callers may be told about you, what counts as urgent, what to tell urgent callers, important people, and what never to say.
3. It is active as soon as it is in the Cockpit. Active bots must be available to your account.
4. Have someone call you. The bot answers within 5 seconds, and your devices don't ring.

## Latency and cost

A turn usually takes 1.5–3 s from when the caller stops talking to the bot's first words: speech to text about 0.5–1 s, Claude's first sentence about 0.5–1 s, and the first audio about 0.3 s. Haiku is the fastest model. For quicker turns, swap in a streaming speech-to-text service and start Claude on partial transcripts.

Each turn costs one speech-to-text request, one Claude request and text to speech for the reply, all on the owner's keys. The bot keeps no audio.

A meeting it sits in on is transcribed from start to end, and so is a meeting while captions are on: about US$0.22 to 0.28 an hour of talk at ElevenLabs' list price when this was written, plus Claude for translations.

A set of cards costs one or two Claude requests. Looking things up adds up to three web searches (US$10 per 1,000) and the tokens of the pages found. An AI poster uses ElevenLabs credits and needs their Pro plan or above, with a key that may use images.

## Privacy

Audio is handled in memory only. Captions are not kept, except the last 15 minutes in memory while they are on, for cards. The caller's words go to the providers the owner chose, under the owner's keys, and only for this call. The bot keeps the conversation as text, one file a day in `SETTINGS_DIR/calls`, deleted within 30 days (`call-log.mjs`), for calls it answers and meetings it sits in on, and says so when it picks up or comes in; its process log holds no names or words. Say so in your `data_retention` and privacy policy, and tell callers they're speaking with an assistant (the default greeting does).

## Store listing

`store/` holds what the bot store shows: `listing.json` (subtitle, category, monthly price, support page), `description.md` (the product page), `icon.png` (1024×1024) and two current 1920×1080 screenshots of the bot at work and its provider settings. To list the bot, open it on the developer site, upload the icon and screenshots in its **Store listing** panel, paste the fields and the product page, save, and send it for review. See [Store listing](https://developer.nextoffy.com/docs/store-listing) for the rules.
