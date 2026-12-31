# Haiku Assistant: a NextOffy bot with Claude Haiku

A small Node.js **passive** bot (`"mode": "passive"`): it answers what its owner asks from the bot ball, in chats and meetings, with **Claude Haiku 5.5**
(`claude-haiku-5-5`). It receives text questions, so each owner's **NextOffy** balance (set up once on my.nextoffy.com, without a key; `../bot-ai/setup.mjs`) or their own **Anthropic** or **OpenAI** key is all it needs (`../bot-ai/chat.mjs` gives all three the same calls, and `NEXTOFFY_AI_URL` is where NextOffy's models are); the bot has none itself, and tells an owner who has set up nothing on a card, with a link. Available on-device dictation on iPhone, iPad and Mac can turn speech into text.

NextOffy delivers signed events to the bot's Webhook. The bot runs commands through GraphQL. It receives no chat
messages of its own accord. Asked in a chat, Claude can read the conversation and answer on a card; asked for a reply,
it also leaves a draft the owner can send, edit or discard.

**Bot in the Bot Ball** (scopes `meetings.join`, `meetings.listen`, `meetings.video`): Haiku listens beside its owner, hears the room's mix and receives the stage video. Its answer cards are private to the owner.

## Ask about the stage

1. Join a video meeting, even one with just you. Open the Bot Ball, select Haiku, and enable **Audio** and **Video**.
2. To show your surroundings, use the iPhone's **Switch camera** button, then use **Show my camera** in the Bot Ball to put your video on stage. Haiku can also look at another participant or a shared screen already on stage.
3. Ask **“Where is this?”**, **“What building is this?”**, or **“这是哪里？”** in the Bot Ball. Claude chooses the stage tool, which requests a fresh H.264 keyframe from your installation's media connection and decodes it to JPEG with ffmpeg. Claude then answers using that image. The reply card includes the same screenshot. If the stage has no fresh frame, Haiku asks you to make the stage visible and try again.

Explicit requests such as “Take a picture” or “Record a 3 second video” still take a photo or clip of the stage. Haiku can record the live H.264 and the room's sound with ffmpeg and upload the result. When stage video is unavailable, the bot reports that it could not capture the stage.

| File | |
|---|---|
| `bot.mjs` | the Webhook, GraphQL and media connections, and the Claude calls (official `@anthropic-ai/sdk`, images as base64 JPEG) |
| `agent.mjs` | the bounded model-driven tool loop for questions, including authorized NextOffy reads and meeting media |
| `clock.mjs` | the owner's local time: wall times to moments and back, with summer time |
| `reminders.mjs` | reminders: the tools, the confirmation card, carrying it out, and the sealed proposals |
| `lib.mjs` | signature check, the model, the text of a question |
| `video.mjs` | parsing the live H.264 stage frames |
| `stage.mjs` | decoding a fresh H.264 keyframe into the screenshot used for a question and its card |
| `clip.mjs` | recording clips from the media channel: frames since the last keyframe, the room's sound, the MP4 (ffmpeg) |
| `still.mjs` | one JPEG frame of a clip (ffmpeg on the PATH) |
| `errors.mjs` | the cards that tell the owner what went wrong: no key, a refused key, no credit (NextOffy: an empty balance or a limit that is reached, each with a link), too many requests |
| `settings.mjs` | the provider settings page: redeems NextOffy's one-time code, a signed session cookie, CSRF, security headers, the form |
| `settings-store.mjs` | each installation's own keys and model, sealed with AES-256-GCM (installation and field as additional data) |
| `manifest.json` | the bot's manifest, with its bot ball entries (`copilot`) and icon |
| `scripts/register-local.mjs` | local setup: create, approve and install the bot, write its secret |
| `.env.example` | Configuration template. Copy it to the git-ignored `.env` |

## Model-selected tools

For Bot Ball questions, Claude can call tools to read the current conversation, leave a reply draft in it, find calendar entries, list workspaces, tasks and meetings, inspect the meeting stage, or record a short stage clip. The server checks the installation's scope and the owner's access on every NextOffy call. Calendar and task reads require the new `calendar.read` and `tasks.read` scopes in the manifest. Existing installations must grant those scopes before these tools work. The bot reports unavailable or refused tools to the model and returns a private card. Answers follow the language of the question.

## Reminders

"Remind me to turn off the oven in 10 minutes": Claude calls `propose_reminder`, the bot shows a card with a button, and only the owner's answer (`card.submitted`) saves it with `calendar.save`, naming that card as `reply_to`. NextOffy's server calls the owner when it is due (and sends a notification; they can turn the call off in the calendar), so a reminder does not depend on this bot running. NextOffy lets a passive bot save reminders only, and change or cancel (`calendar.cancel`) only those it made.

Times are counted to the second, from 10 seconds to a year. Up to 5 minutes run from when the owner confirms the card, which says so; longer ones run from when they asked (the event's `at`). These are written in UTC; NextOffy shows the device's time.

"Every day at 8:00 and 20:00": for each question the bot reads its owner's name and time zone with GraphQL (`botInstallation { profile { displayName timeZone } }`, which needs the `profile.read` scope), and tells the model their local date and time (`clock.mjs`). Claude gives a clock time as `at`; the card shows it with the city of the zone, and the reminder is saved in that zone, so it stays at 8 when the clocks change. It can repeat every so many days or months, or on weekdays, until a day the owner names and for a year at most (only a yearly one has no end); the card shows the last day. When the time zone is not known, or an installation from before has not granted `profile.read`, Claude asks how long from now and says what to do.

What a card proposes waits in `SETTINGS_DIR/reminders`, sealed like the settings, for a day. The feature needs `calendar.write`; an installation from before it stays on its old version, and gets a card saying to uninstall and install again.

## Provider settings

The bot's settings page (`settings_url`, here `/settings` on the bot's own HTTP server) is where each owner sets what the provider keeps for them: the **provider, its API key and a model** (a key is required). NextOffy's models can't see pictures: the bot says so when asked about the stage. Nothing else: Haiku receives text questions (its manifest declares no `stt` ability; on supported Apple devices, on-device dictation can turn speech into text, while web voice recording requires bot `stt`) and takes no private calls, so the owner's Anthropic key is the only key it can use. A speech-to-text or text-to-speech key saved by an earlier version is shown masked with **Remove** only. Its answers always appear in cards.

1. In NextOffy, the bot's **Provider settings ↗** opens `/settings?nextoffy_code=…&installation=…` in the browser.
2. The bot redeems the code (GraphQL `redeemBotSettings` with HTTP Basic `BOT_APP_ID:BOT_SECRET`) and learns the installation and who came (id, name).
3. It sets a signed cookie (30 minutes, that installation only) and redirects to `/settings`, dropping the code.
4. Keys are sealed on disk (`SETTINGS_DIR`, `SETTINGS_KEY`) and shown back only as `••••last4`; forms carry a CSRF token; responses send a strict CSP, `no-referrer`, `no-store` and `DENY` framing.

The bot's log is one file a day in `SETTINGS_DIR/logs`, without names, deleted within 30 days (`day-log.mjs`).

Set `BOT_APP_ID`, `SETTINGS_KEY` and `NEXTOFFY_URL` (see `.env.example`). In production the page must be served over https.

## Run it

Use Node.js 22.12 or later. Install `ffmpeg` on the bot server for stage screenshots and clips.

1. Create a draft in [Your bots](https://developer.nextoffy.com/bots) using
   `manifest.json`. Point `webhook_url` at your public HTTPS `/events` endpoint and
   `media_url` at `wss://…/media`. Point
   `settings_url` at `/settings`: owners add their key there. Supply
   your privacy policy before publishing.
2. Copy `.env.example` to `.env` and set `BOT_APP_ID`, `BOT_SECRET`
   and `SETTINGS_KEY`. In production, set `NEXTOFFY_URL=https://nextoffy.com`.
3. Run `npm ci` and `npm start`. Install the draft for yourself from its
   developer page and save your key in its provider settings. Open the Bot Ball to wake it and try a chat question or
   share meeting media with it.

For local NextOffy and developer platform checkouts, the manifest's loopback
URLs work with the dev stacks. The optional `scripts/register-local.mjs`
helper uses Chrome and Playwright from a sibling `nextoffice` checkout and
requires a local reviewer account. Start with a copy of `.env.example`.

See the [Quickstart](https://developer.nextoffy.com/docs/quickstart) for the
full walkthrough and [Active and passive bots](https://developer.nextoffy.com/docs/active-mode)
for the difference between the two modes.

## Checks

```bash
npm test
```

Set `BOT_PRIVATE_KEY_FILE` and `BOT_WEBHOOK_DB` in production. Haiku uses
Ed25519 assertions for GraphQL, stores pending Webhook events encrypted before
acknowledging them, and retains only delivery IDs after processing. Its
`suggestions.create` call names the question (`ask`), creates a draft and never sends a chat message.

Build the container from the examples repository root with
`docker build -f examples/haiku-assistant/Dockerfile -t haiku-assistant .`.

## Store listing

`store/` holds what the bot store shows: `listing.json` (subtitle, category, monthly price, support page), `description.md` (the product page), `icon.png` (1024×1024), three 1920×1080 screenshots of the bot at work in NextOffy, and `how-it-works.png`, a picture the product page shows. To list the bot, open it on the developer site, upload the icon and screenshots in its **Store listing** panel and the picture as an image, paste the fields and the product page (replace `how-it-works.png` with the picture's `media:` reference), save, and send it for review. See [Store listing](https://developer.nextoffy.com/docs/store-listing) for the rules.
