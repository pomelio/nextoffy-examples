## Never miss what a call was about

When you can't pick up, Phone Assistant answers for you. It is an AI assistant: it first tells the caller it is your AI assistant, talks with them in their language, follows the instructions you gave it and hangs up when they are done. A moment later you get a short note in NextOffy: who called and what they wanted.

![How Phone Assistant works](how-it-works.png)

## What it does

### Answers your calls

- **Only when you say so.** It answers only while **Calls** delegation is on in your bot ball. Turn it off and your calls ring as usual. Delegation is currently limited to private test accounts.
- **In the caller's language.** It listens with speech-to-text, thinks with Claude and replies with a natural voice. Its default greeting comes in English, Chinese (simplified and traditional), Japanese and Spanish.
- **Your way.** Write your own greeting and instructions after the AI introduction, for example "Take a message for anything about invoices" or "Tell family I'll call back after 6pm". Pick the voice it speaks with.
- **A note after every call.** Who called, what it was about and anything they asked you to do, in a private note only you see.

## Before you start

- **Your own keys.** It uses your own Anthropic (Claude) and ElevenLabs keys. You open its settings page from NextOffy, but the page is the developer's own website (phoneassistant.52.65.4.240.sslip.io): the keys you enter go to the developer's server, not to NextOffy, and are kept there encrypted until you remove them. Calls are billed to those accounts.
- **Price.** Try it free for 7 days, then subscribe monthly at the price shown on this page. AI and voice usage is not included: Anthropic and ElevenLabs charge your own accounts for it.

## Your data

- Audio and video are handled in memory and never stored by the bot.
- During a call, speech goes to ElevenLabs (speech-to-text and text-to-speech) and the conversation to Anthropic, all under your keys and only for that call.
- Your keys, voice, greeting and instructions are kept encrypted until you remove them. Operational logs, including what was said, are kept for up to 30 days.

Read the full [privacy policy](https://phoneassistant.52.65.4.240.sslip.io/privacy).

## Questions

Report a problem or ask for a feature on [GitHub](https://github.com/pomelio/nextoffy-examples/issues).
