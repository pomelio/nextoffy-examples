# Bot HTTPS API

Set `BOT_APP_ID`, `BOT_SECRET`, and `BOT_INSTALLATION_ID` in the environment.
Use an active installation of your bot on your private test account.

```sh
node installation.mjs
```

The script exchanges app credentials at `/bots/token` and calls
`GET /bots/v1/installation` with the resulting short-lived token. It prints
the installation response and keeps the token in memory.

[The delegation manifest](delegation.manifest.example.json) declares calls,
meetings, and private calendar writes. Replace the example endpoints and policy
URL with your own. Implement event delivery and the delegated media protocol
before offering calls or joins. The installation's owner enables each area
separately. See [Delegation](https://developer.nextoffy.com/docs/delegation)
and [HTTPS API and MCP](https://developer.nextoffy.com/docs/http-api).
