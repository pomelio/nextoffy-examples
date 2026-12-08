# GraphQL examples

Open the [GraphQL Browser](https://developer.nextoffy.com/docs/graphql-browser)
with your NextOffy account. Paste the operation and, where applicable, its
matching variables file into the editor. Choose a future date for the test reminder.

1. Run [the account query](account-and-workspaces.graphql) or
   [list reminders](reminders.graphql) with [date variables](reminders.variables.json).
2. Run [SaveReminder](save-reminder.graphql) with [create variables](save-reminder.variables.json).
   The reminder is private and has no alerts.
3. To edit it, rerun SaveReminder with the updated `input`, the returned `id`
   and `occurrence`, and `"scope": "THIS"` in the variables.
4. Run [RemoveTestReminder](remove-test-reminder.graphql) with that `id` and
   `occurrence` to clean up.

[account.mjs](account.mjs) runs a read-only query from Node.js. Set
`NEXTOFFY_SESSION_TOKEN` to a NextOffy account session obtained through your
native sign-in client, then run `node account.mjs`.
