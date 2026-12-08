# Sample Assistant

See a signed chat event become a draft reply using only Node.js and the
[Bot GraphQL client](../bot-graphql/client.mjs). No model or provider API
account is required.

Create a draft bot from [manifest.json](manifest.json), then install it for
your private test account. On hosted NextOffy, use your public HTTPS
`/events` endpoint in the manifest and set `NEXTOFFY_URL=https://nextoffy.com`.
The loopback manifest is for local development servers.

Set `BOT_APP_ID` and `BOT_SECRET` on your bot server and run `node bot.mjs`.
Wake the Bot Ball and have a test contact message your account. NextOffy
shows the draft for you to review.
