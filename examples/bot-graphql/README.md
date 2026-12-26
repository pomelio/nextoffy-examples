# Bot GraphQL

Use an active installation on a test account. Set `BOT_APP_ID` and
`BOT_INSTALLATION_ID` in the environment. Choose one credential:

- Set `BOT_SECRET` for an app without a registered assertion key.
- Generate an Ed25519 key with `openssl genpkey -algorithm Ed25519 -out bot-key.pem`,
  look up the public JWK's `x` value, then
  [register the public key](https://developer.nextoffy.com/docs/http-api#register-an-assertion-key).
  Set `BOT_PRIVATE_KEY_FILE` to the private key's path and keep the file outside version control.

```sh
node installation.mjs
```

The script calls `exchangeBotToken` and queries `botInstallation` at
`POST /graphql`. Set `NEXTOFFY_URL` to your local server's public origin if you
are testing locally.

[client.mjs](client.mjs) signs assertions and caches tokens per installation.
Use its `command` method for Bot mutations. Pass `request_id` with a UUID
for a write by an active bot and reuse it after an ambiguous failure.

[webhook.mjs](webhook.mjs) receives signed events. The Haiku and Voice Bot
examples use it with GraphQL and a separate WebSocket for media.

[The active bot manifest](active.manifest.example.json) (`"mode": "active"`) declares calls,
meetings and private calendar writes. Replace the example endpoints and
privacy policy URL with your own. Implement the bidirectional media
protocol before offering calls or joins. The bot works in
its owner's place for as long as it is in their bot ball. See
[Active and passive bots](https://developer.nextoffy.com/docs/active-mode).

New manifests require an HTTPS `webhook_url`. Use `media_url` to receive or
send real-time meeting or call media. Return HTTP 2xx after accepting a
signed event and deduplicate retries by installation and event ID.
[Webhook events and command reference](https://developer.nextoffy.com/docs/webhooks)
