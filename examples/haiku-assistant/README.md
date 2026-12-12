# Haiku Assistant: a NextOffy bot with Claude Haiku

A small Node.js bot that drafts chat replies and coaches you in meetings with **Claude Haiku 5.5**
(`claude-haiku-5-5`).

NextOffy delivers signed events to the bot's Webhook. The bot runs commands through GraphQL. For each
message someone sends to the person who installed it, the bot reads the
recent conversation (`conversations.read`), asks Claude for a short reply
(`low` effort; `SKIP` when no reply is needed) and creates a draft with
`suggestions.create` for the owner to send, edit or discard.

**Coach me in meetings** (scope `meetings.video`): when its owner joins a
meeting and shares its media, NextOffy opens the bot's media channel
(`nextoffy.media.1`, `/media`) and sends it the live H.264 stage video plus
optional sampled JPEG pictures. The bot asks for a JPEG every
`PICTURE_INTERVAL_S` seconds (10), and NextOffy sends one at once when
someone else is on stage. The bot shows Claude a new speaker's picture at
once and the same speaker's again after `COACH_GAP_MS` (20 s); for a shared
screen, slide or document Claude writes a short note (a title, the key
figures, a question to ask) that the bot shows its owner only
(`assist.card`); camera views are skipped (`SKIP`). One look costs about
600 input and 120 output tokens.

**Bot in the Bot Ball** (scopes `meetings.join`, `meetings.listen`, `meetings.video`): Haiku listens beside its owner, hears the room's mix and receives the stage video. Its answer cards are private to the owner.

## Ask about the stage

1. Join a video meeting, even one with just you. Open the Bot Ball, select Haiku, and enable **Audio** and **Video**.
2. To show your surroundings, use the iPhone's **Switch camera** button, then use **Show my camera** in the Bot Ball to put your video on stage. Haiku can also look at another participant or a shared screen already on stage.
3. Ask **“Where is this?”**, **“What building is this?”**, or **“这是哪里？”** in the Bot Ball. Haiku requests a fresh H.264 keyframe from your installation's media connection, decodes it to JPEG with ffmpeg, and sends that image with your question to Claude. The reply card includes the same screenshot. If the stage has no fresh frame, Haiku asks you to make the stage visible and try again.

Explicit requests such as “Take a picture” or “Record a 3 second video” still take a photo or clip of the stage. Haiku can record the live H.264 and the room's sound with ffmpeg and upload the result. When stage video is unavailable, those capture requests can ask NextOffy through `owner.capture`.

| File | |
|---|---|
| `bot.mjs` | the Webhook, GraphQL and media connections, and the Claude calls (official `@anthropic-ai/sdk`, images as base64 JPEG) |
| `lib.mjs` | signature check, prompts, reply and note clean-up, picture frames, photo/clip requests and their cards |
| `video.mjs` | parsing the live H.264 stage frames |
| `stage.mjs` | decoding a fresh H.264 keyframe into the screenshot used for a question and its card |
| `clip.mjs` | recording clips from the media channel: frames since the last keyframe, the room's sound, the MP4 (ffmpeg) |
| `still.mjs` | one JPEG frame of a clip (ffmpeg on the PATH) |
| `settings.mjs` | the provider settings page: redeems NextOffy's one-time code, a signed session cookie, CSRF, security headers, the form |
| `settings-store.mjs` | each installation's own keys and model, sealed with AES-256-GCM (installation and field as additional data) |
| `speech.mjs` | ElevenLabs speech-to-text (voice questions) and text-to-speech (a spoken answer on the card) with the owner's own keys |
| `manifest.json` | the bot's manifest, with its bot ball entries (`copilot`) and icon |
| `scripts/register-local.mjs` | local setup: create, approve and install the bot, write its secret |
| `.env.example` | Configuration template. Copy it to the git-ignored `.env` |

## Provider settings

The bot's settings page (`settings_url`, here `/settings` on the bot's own HTTP server) is where each owner sets what the provider keeps for them: their own **Anthropic API key and model** (otherwise the server's key and `claude-haiku-5-5`), an **ElevenLabs speech-to-text key** (voice questions; without one the bot asks for it) and an **ElevenLabs text-to-speech key** and voice (a spoken answer added to the card; bots never speak in meetings).

1. In NextOffy, the bot's **Provider settings ↗** opens `/settings?nextoffy_code=…&installation=…` in the browser.
2. The bot redeems the code (GraphQL `redeemBotSettings` with HTTP Basic `BOT_APP_ID:BOT_SECRET`) and learns the installation and who came (id, name).
3. It sets a signed cookie (30 minutes, that installation only) and redirects to `/settings`, dropping the code.
4. Keys are sealed on disk (`SETTINGS_DIR`, `SETTINGS_KEY`) and shown back only as `••••last4`; forms carry a CSRF token; responses send a strict CSP, `no-referrer`, `no-store` and `DENY` framing.

Set `BOT_APP_ID`, `SETTINGS_KEY` and `NEXTOFFY_URL` (see `.env.example`). In production the page must be served over https.

## Run it

Use Node.js 22.12 or later. Install `ffmpeg` on the bot server for stage screenshots and clips.

1. Create a draft in [Your bots](https://developer.nextoffy.com/bots) using
   `manifest.json`. Point `webhook_url` at your public HTTPS `/events` endpoint and
   `media_url` at `wss://…/media`. Supply your privacy policy before publishing. You can leave out
   `settings_url` unless you enable provider settings.
2. Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY`, `BOT_APP_ID`,
   and `BOT_SECRET`. For production provider settings, set
   `NEXTOFFY_URL=https://nextoffy.com`.
3. Run `npm ci` and `npm start`. Install the draft for yourself from its
   developer page. Open the Bot Ball to wake it and try a chat question or
   share meeting media with it.

For local NextOffy and developer platform checkouts, the manifest's loopback
URLs work with the dev stacks. The optional `scripts/register-local.mjs`
helper uses Chrome and Playwright from a sibling `nextoffice` checkout and
requires a local reviewer account. Start with a copy of `.env.example`.

See the [Quickstart](https://developer.nextoffy.com/docs/quickstart) for the
full walkthrough and [Delegation](https://developer.nextoffy.com/docs/delegation)
for the separate capabilities protocol.

## Checks

```bash
npm test
```

Set `BOT_PRIVATE_KEY_FILE` and `BOT_WEBHOOK_DB` in production. Haiku uses
Ed25519 assertions for GraphQL, stores pending Webhook events encrypted before
acknowledging them, and retains only delivery IDs after processing. Its
`suggestions.create` call creates a draft and never sends a chat message.

Build the container from the examples repository root with
`docker build -f examples/haiku-assistant/Dockerfile -t haiku-assistant .`.
