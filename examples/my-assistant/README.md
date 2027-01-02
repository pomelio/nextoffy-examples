# My Assistant: a NextOffy bot that does what you say

A small Node.js **passive** bot (`"mode": "passive"`): it does what its owner tells it from the Cockpit and shows the result on a card: the weather, reminders, text messages and e-mails to send, replies in chats, and questions about their day and their meetings. It receives text questions, so each owner's **NextOffy** balance (set up once on my.nextoffy.com, without a key; `../bot-ai/setup.mjs`) or their own **Anthropic** or **OpenAI** key is all it needs (`../bot-ai/chat.mjs` gives all three the same calls, and `NEXTOFFY_AI_URL` is where NextOffy's models are); the bot has none itself, and tells an owner who has set up nothing on a card, with a link. Available on-device dictation on iPhone, iPad and Mac can turn speech into text.

NextOffy delivers signed events to the bot's Webhook. The bot runs commands through GraphQL. It receives no chat
messages of its own accord. Asked in a chat, Claude can read the conversation and answer on a card; asked for a reply,
it also leaves a draft the owner can send, edit or discard.

**Bot in the Cockpit** (scopes `meetings.join`, `meetings.listen`, `meetings.video`): the bot listens beside its owner, hears the room's mix and receives the stage video. Its answer cards are private to the owner.

## Ask about the stage

1. Join a video meeting, even one with just you. Open the Cockpit, select the bot, and enable **Audio** and **Video**.
2. To show your surroundings, use the iPhone's **Switch camera** button, then use **Show my camera** in the Cockpit to put your video on stage. the bot can also look at another participant or a shared screen already on stage.
3. Ask **“Where is this?”**, **“What building is this?”**, or **“这是哪里？”** in the Cockpit. Claude chooses the stage tool, which requests a fresh H.264 keyframe from your installation's media connection and decodes it to JPEG with ffmpeg. Claude then answers using that image. The reply card includes the same screenshot. If the stage has no fresh frame, the bot asks you to make the stage visible and try again.

Explicit requests such as “Take a picture” or “Record a 3 second video” still take a photo or clip of the stage. the bot can record the live H.264 and the room's sound with ffmpeg and upload the result. When stage video is unavailable, the bot reports that it could not capture the stage.

| File | |
|---|---|
| `bot.mjs` | the Webhook, GraphQL and media connections, and the Claude calls (official `@anthropic-ai/sdk`, images as base64 JPEG) |
| `agent.mjs` | the bounded model-driven tool loop for questions, including authorized NextOffy reads and meeting media |
| `tool.mjs` | what a tool is: everything the bot can do is a tool the model calls, in groups with their own guidance |
| `ask.mjs` | one question at a time back to the owner, answered by voice, in their own words, or with a button |
| `work.mjs` | reading the conversation, calendar, tasks, workspaces and meetings; leaving a reply draft |
| `meeting.mjs` | looking at the meeting's stage and recording it |
| `clock.mjs` | the owner's local time: wall times to moments and back, with summer time |
| `reminders.mjs` | reminders: the tools, the confirmation card and carrying it out |
| `messages.mjs` | text messages and e-mails: the tools and the card that opens them on the owner's device |
| `weather.mjs` | the weather from Apple: finding the place, the forecast, saving the owner's own city |
| `cards.mjs` | what a card waits for, sealed on disk until the owner answers, a day at most; changing or dropping it by saying so |
| `lib.mjs` | signature check, the model, the text of a question |
| `video.mjs` | parsing the live H.264 stage frames |
| `stage.mjs` | decoding a fresh H.264 keyframe into the screenshot used for a question and its card |
| `clip.mjs` | recording clips from the media channel: frames since the last keyframe, the room's sound, the MP4 (ffmpeg) |
| `still.mjs` | one JPEG frame of a clip (ffmpeg on the PATH) |
| `errors.mjs` | the cards that tell the owner what went wrong: no key, a refused key, no credit (NextOffy: an empty balance or a limit that is reached, each with a link), too many requests |
| `settings.mjs` | the provider settings page: redeems NextOffy's one-time code, a signed session cookie, CSRF, security headers, the form |
| `settings-store.mjs` | each installation's own keys and model, sealed with AES-256-GCM (installation and field as additional data) |
| `manifest.json` | the bot's manifest, with its Cockpit entries (`cockpit`) and icon |
| `.env.example` | Configuration template. Copy it to the git-ignored `.env` |

## A conversation

The owner talks, and the bot talks back. When something is missing, the model calls `ask_owner` with **one** question, worded as a person would say it ("Sure, who's it for?"), and up to three likely answers as buttons. Whatever they say or type next is the answer, in their own words; the same card goes on to the next question or the result. If they ask for something else instead, the model calls `new_request` and the question is dropped.

A card that waits for a button can be changed the same way: "No, make it twenty minutes". The model sees what is on the waiting cards, takes the old version back (`withdraw_card`) and proposes the new one in its place. It can never press the button: the owner does, or says "yes" to their device, and then exactly what the card showed is done.

The apps read a card's title and first paragraph aloud, so an answer puts what matters there in plain words.

## Model-selected tools

For Cockpit questions, the model can call tools to read the current conversation, leave a reply draft in it, find calendar entries, list workspaces, tasks and meetings, inspect the meeting stage, or record a short stage clip. The server checks the installation's scope and the owner's access on every NextOffy call. Calendar and task reads require the new `calendar.read` and `tasks.read` scopes in the manifest. Existing installations must grant those scopes before these tools work. The bot reports unavailable or refused tools to the model and returns a private card. Answers follow the language of the question.

## Reminders

"Remind me to turn off the oven in 10 minutes": Claude calls `propose_reminder`, the bot shows a card with a button, and only the owner's answer (`card.submitted`) saves it with `calendar.save`, naming that card as `reply_to`. NextOffy's server calls the owner when it is due (and sends a notification; they can turn the call off in the calendar), so a reminder does not depend on this bot running. NextOffy lets a passive bot save reminders only, and change or cancel (`calendar.cancel`) only those it made.

Times are counted to the second, from 10 seconds to a year. Up to 5 minutes run from when the owner confirms the card, which says so; longer ones run from when they asked (the event's `at`). These are written in UTC; NextOffy shows the device's time.

"Every day at 8:00 and 20:00": for each question the bot reads its owner's name and time zone with GraphQL (`botInstallation { profile { displayName timeZone } }`, which needs the `profile.read` scope), and tells the model their local date and time (`clock.mjs`). Claude gives a clock time as `at`; the card shows it with the city of the zone, and the reminder is saved in that zone, so it stays at 8 when the clocks change. It can repeat every so many days or months, or on weekdays, until a day the owner names and for a year at most (only a yearly one has no end); the card shows the last day. When the time zone is not known, or an installation from before has not granted `profile.read`, Claude asks how long from now and says what to do.

What a card proposes waits in `SETTINGS_DIR/cards`, sealed like the settings, for a day. The feature needs `calendar.write`; an installation from before it stays on its old version, and gets a card saying to uninstall and install again.

## Messages and mail

"Text John that I'm on my way": the model calls `prepare_text_message` (or `prepare_email`) and the card's form has an action with `compose: "message"` (or `"email"`). The owner's device opens their own app, filled in; they send there. `to` stays as they said it, and the bot refuses a number or an address the model made up. `card.submitted` then says only `outcome`: `sent`, or `opened` when the app does not tell. One message a card.

## Weather

"What's the weather today?": `get_weather` finds the place with the Apple Maps Server API and reads WeatherKit's REST API; answers are kept for 15 minutes. Without a city in the question it uses the saved one (`home_place`), and without that the model asks for it, saves it (`save_home_city`) and answers. Set `APPLE_TEAM_ID`, `APPLE_SERVICE_ID`, `APPLE_KEY_ID` and `APPLE_KEY_FILE` (see `.env.example`); without them the model has no such tool. Apple asks that its source is named: every weather card links to it.

## Provider settings

The bot's settings page (`settings_url`, here `/settings` on the bot's own HTTP server) is where each owner sets what the provider keeps for them: the **provider, its API key and a model** (a key is required). NextOffy's models can't see pictures: the bot says so when asked about the stage. Nothing else: the bot receives text questions (its manifest declares no `stt` ability; on supported Apple devices, on-device dictation can turn speech into text, while web voice recording requires bot `stt`) and takes no private calls, so the owner's Anthropic key is the only key it can use. A speech-to-text or text-to-speech key saved by an earlier version is shown masked with **Remove** only. Its answers always appear in cards.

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
   developer page and choose an AI provider in its provider settings. Open the Cockpit to wake it and try a chat question or
   share meeting media with it.

For local NextOffy and developer platform checkouts, the manifest's loopback
URLs work with the dev stacks.

See the [Quickstart](https://developer.nextoffy.com/docs/quickstart) for the
full walkthrough and [Active and passive bots](https://developer.nextoffy.com/docs/active-mode)
for the difference between the two modes.

## Checks

```bash
npm test
```

Set `BOT_PRIVATE_KEY_FILE` and `BOT_WEBHOOK_DB` in production. the bot uses
Ed25519 assertions for GraphQL, stores pending Webhook events encrypted before
acknowledging them, and retains only delivery IDs after processing. Its
`suggestions.create` call names the question (`ask`), creates a draft and never sends a chat message.

Build the container from the examples repository root with
`docker build -f examples/my-assistant/Dockerfile -t my-assistant .`.

## Store listing

`store/` holds what the bot store shows: `listing.json` (subtitle, category, monthly price, support page), `description.md` (the product page), `icon.png` (1024×1024), three 1920×1080 screenshots of the bot at work in NextOffy, and `how-it-works.png`, a picture the product page shows. To list the bot, open it on the developer site, upload the icon and screenshots in its **Store listing** panel and the picture as an image, paste the fields and the product page (replace `how-it-works.png` with the picture's `media:` reference), save, and send it for review. See [Store listing](https://developer.nextoffy.com/docs/store-listing) for the rules.
