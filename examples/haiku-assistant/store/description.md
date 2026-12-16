## A quick, private helper for your chats and meetings

Haiku Assistant is an AI assistant built on Claude Haiku. It prepares replies to the messages you get, answers your questions about your day and helps you in meetings. Everything it says to you is a private card or a draft that only you see. It never sends anything for you.

![How Haiku Assistant helps](how-it-works.png)

## What it does

### Drafts your replies

When a message arrives, it reads the recent conversation and prepares a reply. The draft waits above your message box: **Send** it, **Edit** it, or **Discard** it.

### Answers questions about your work

Open the bot ball and ask "What's on tomorrow?" or "Which tasks are due this week?". It reads the calendar entries, tasks, workspaces and meetings you allowed it to see and answers on a private card.

### Helps in meetings

- Ask about what the meeting shows: "Summarise this slide", "What does the chart say?".
- Ask it to take a photo or a short clip (up to 30 seconds) of the stage. They go to your NextOffy bot history.
- Point your camera at something and ask "What am I looking at?" or "Read this sign for me".

### Talks with you in a private call

Start a private voice or video call with it from your profile and ask your questions out loud. It answers on private cards. Share your camera or screen and ask about what you show, and it looks at a picture of it.

## Before you start

- **Voice questions** need your own ElevenLabs key for speech-to-text, added on its settings page. Typed questions work without it.
- **Your own Claude key** is optional: add an Anthropic key and choose a model on its settings page, and your requests use it.
- **Price.** Try it free for 7 days, then **$1.00 a month**. Cancel any time in the bot store.

## Your data

- Messages and the recent conversation go to Anthropic's API to draft a reply; the calendar entries, tasks and meetings needed for an answer go there too.
- Audio, pictures and video are handled in memory. A picture goes to Anthropic only when you ask about it.
- Voice questions go to ElevenLabs under your own key.
- Photos and clips you ask for are kept in your NextOffy bot history until you delete them. Operational logs are kept for up to 30 days, and your own keys encrypted until you remove them.

Read the full [privacy policy](https://haikuassistant.52.65.4.240.sslip.io/privacy).

## Questions

Report a problem or ask for a feature on [GitHub](https://github.com/pomelio/nextoffy-examples/issues).
