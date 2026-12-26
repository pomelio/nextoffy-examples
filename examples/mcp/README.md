# MCP calendar examples

Set `NEXTOFFY_MCP_TOKEN` in the process environment. Use a [personal OAuth
access token](https://developer.nextoffy.com/docs/mcp-reference#oauth-for-personal-clients)
with Calendar selected, or a [Bot installation token](../bot-graphql) with
`calendar.read` for the read example.

```sh
node calendar.mjs 2027-01-04 2027-01-11
```

The write example requires an active Bot's installation with `calendar.save` declared,
`calendar.write` granted, and the Bot in its owner's bot ball. Pick a
future date, and set `NEXTOFFY_TIME_ZONE` if needed. The sample creates a private
reminder with alerts disabled.

```sh
node save-reminder.mjs 2027-01-04T09:30
```

If a response is lost, retain the printed UUID and pass it as
`NEXTOFFY_REQUEST_ID` when retrying with the same arguments. Remove the test
reminder in NextOffy when finished.
