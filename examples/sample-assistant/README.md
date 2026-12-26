# Sample Assistant

Try an AI-driven passive NextOffy Bot (`"mode": "passive"`): it works when its owner asks from the Bot Ball. Claude can read the current conversation, answer with a card and, asked for a reply, leave a draft. It receives signed
Webhook events, creates drafts and cards through GraphQL, and counts
audio frames on the separate meeting media WebSocket.

Create a draft from [manifest.json](manifest.json) and install it on your
test account. For hosted NextOffy, give the manifest a public HTTPS
`/events` endpoint and a public WSS `/media` endpoint. The loopback URLs
are for a local NextOffy server.

Set `ANTHROPIC_API_KEY`, `BOT_APP_ID` and `BOT_SECRET` on the Bot server. The example uses the shared Haiku agent module in this repository. Set `NEXTOFFY_URL` for
the NextOffy server you use. Run `npm ci` and `npm start`. Wake the Bot Ball
in a chat, ask "Write a reply for me", then check the card and the pending draft.
With Audio enabled, join and leave a test meeting to see the media count.

Use the [Webhook and command reference](https://developer.nextoffy.com/docs/webhooks)
for event signatures and the [media protocol](https://developer.nextoffy.com/docs/media-channel)
for frames and session lifecycle.
