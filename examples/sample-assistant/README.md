# Sample Assistant

Try a NextOffy Bot with no model or provider account. It receives signed
Webhook events, creates draft replies and cards through GraphQL, and counts
audio frames on the separate meeting media WebSocket.

Create a draft from [manifest.json](manifest.json) and install it on your
test account. For hosted NextOffy, give the manifest a public HTTPS
`/events` endpoint and a public WSS `/media` endpoint. The loopback URLs
are for a local NextOffy server.

Set `BOT_APP_ID` and `BOT_SECRET` on the Bot server. Set `NEXTOFFY_URL` for
the NextOffy server you use. Run `npm ci` and `npm start`. Wake the Bot Ball,
send a test message from another account, then check the pending draft.
With Audio enabled, join and leave a test meeting to see the media count.

Use the [Webhook and command reference](https://developer.nextoffy.com/docs/webhooks)
for event signatures and the [media protocol](https://developer.nextoffy.com/docs/media-channel)
for frames and session lifecycle.
