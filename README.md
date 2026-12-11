# NextOffy Examples

Runnable examples for the NextOffy developer APIs. Use Node.js 22.12 or later
for the JavaScript examples. The bots each have their own dependencies.

| Example | What it shows |
| --- | --- |
| [Sample Assistant](examples/sample-assistant) | Turn a chat event into a draft with Webhooks and GraphQL without a model provider |
| [Haiku Assistant](examples/haiku-assistant) | Draft chat replies, answer Bot Ball questions, and work with shared meeting media |
| [Voice Bot](examples/voice-bot) | Transcribe questions and answer with cards, snapshots, or clips |
| [Phone Assistant](examples/phone-assistant) | Answer the owner's calls with delegation: two-way call audio, speech to text, Claude and text to speech, then a note to the owner |
| [GraphQL](examples/graphql) | Run account queries and create, edit, and remove a private test reminder |
| [MCP](examples/mcp) | Discover tools, read reminders, and write a test reminder as a delegated bot |
| [Bot GraphQL](examples/bot-graphql) | Exchange app credentials for an installation token, inspect the installation, and see how to declare delegated capabilities |

Use a private test account for writes. Keep credentials in the process
environment or a git-ignored `.env` file.

[NextOffy developer documentation](https://developer.nextoffy.com/docs) ·
[Haiku Assistant quickstart](https://developer.nextoffy.com/docs/quickstart)
