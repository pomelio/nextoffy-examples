# NextOffy Examples

Runnable examples for the NextOffy developer APIs. Use Node.js 22.12 or later
for the JavaScript examples. The bots each have their own dependencies.

| Example | What it shows |
| --- | --- |
| [Sample Assistant](examples/sample-assistant) | A passive bot: answer a question with a card and a reply draft through Webhooks and GraphQL |
| [My Assistant](examples/my-assistant) | A passive bot that does what its owner says: weather, reminders, texts and e-mails to send, replies, and questions about their day and meetings |
| [Voice Bot](examples/voice-bot) | A passive bot: transcribe questions and answer with cards, snapshots, or clips |
| [My Secretary](examples/phone-assistant) | An active bot: answer the owner's calls and sit in on meetings in their place, with two-way audio, speech to text, Claude and text to speech, then a note to the owner; live captions with translation in meetings they are in |
| [GraphQL](examples/graphql) | Run account queries and create, edit, and remove a private test reminder |
| [MCP](examples/mcp) | Discover tools, read reminders, and write a test reminder as an active bot |
| [Bot AI](examples/bot-ai) | One client for NextOffy, OpenAI and Anthropic chat models, and the settings-page part to choose between them; used by the two assistants |
| [Bot GraphQL](examples/bot-graphql) | Exchange app credentials for an installation token, inspect the installation, and see how to declare an active bot |

Use a private test account for writes. Keep credentials in the process
environment or a git-ignored `.env` file.

[NextOffy developer documentation](https://developer.nextoffy.com/docs) ·
[My Assistant quickstart](https://developer.nextoffy.com/docs/quickstart)
