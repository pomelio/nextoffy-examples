## A quick, private helper for your chats and meetings

Haiku Assistant is an AI assistant. Ask it from the Cockpit: it drafts a reply, sets reminders, answers questions about your day and helps you in meetings. It answers and drafts only when you ask; in a meeting it listens only after you wake it and turn on its Audio. Everything it says to you is a private card or a draft that only you see. It never sends anything for you.

![How Haiku Assistant helps](how-it-works.png)

## What it does

### Drafts a reply when you ask

In a chat, ask "Write a reply for me" or "What should I answer?". It reads the recent conversation and prepares a reply. The draft waits above your message box: **Send** it, **Edit** it, or **Discard** it.

### Reminds you

Ask "Remind me to turn off the oven in 10 minutes", "Remind me my period coming in 5 days" or "Remind me to take my pills every day at 8:00 and 20:00". A card shows what it will save; press **Create** and the reminder is in your NextOffy calendar, which alerts you when it is due. Ask to postpone, rename or cancel it, or to repeat it every so many days or months, or on weekdays.

"In 5 days" is the same time of day, 5 days on. Clock times are in the time zone of your NextOffy profile, and the card shows which. The bot changes only the reminders it made. Their words can appear on your lock screen.

### Answers questions about your work

Open the Cockpit and ask "What's on tomorrow?" or "Which tasks are due this week?". It reads the calendar entries, tasks and meetings you allowed it to see (and the names of your workspaces, to find tasks in, which come with the permission to read your tasks) and answers on a private card.

### Helps in meetings

- Wake the bot and turn on its Audio, and it listens beside you in the meeting you join (with Video on, it sees the stage too). It then hears the meeting continuously, not only when you ask, until it falls asleep, you turn Audio off or the meeting ends. The sound is used only for clips you ask for. It is not a participant and never speaks. Everyone sees a **bot** badge on your tile, and you or the meeting's owner can remove it. It joins no meeting without you.
- Ask about what the meeting shows: "Summarise this slide", "What does the chart say?".
- Ask it to take a photo or a short clip (up to 30 seconds) of the stage. They go to your NextOffy bot history.
- Point your camera at something and ask "What am I looking at?" or "Read this sign for me".

## Before you start

- **Text questions.** Type your question, or use available on-device dictation on iPhone, iPad or Mac. Haiku receives the resulting text, takes no private calls and needs no speech key.
- **Choose the AI** on its settings page, which this bot's developer, Jay, runs (haikuassistant.52.65.4.240.sslip.io). **NextOffy** needs no key: allow it once on my.nextoffy.com, set a spending limit, and it is paid from your balance there. Or use your own key from **OpenAI** or **Anthropic** (Claude). **Your own key leaves NextOffy:** it is stored on Jay's server encrypted until you remove it, and used only to call that provider for your questions. NextOffy's models can't see pictures; choose OpenAI or Claude for questions about what a meeting shows. Until you choose, the bot tells you so instead of answering.
- **Price.** A monthly subscription at the price shown on this page, paid from the first day. Cancel at any time. AI usage is not included: it comes from your NextOffy balance, or OpenAI or Anthropic charges you for it.

## Your data

- When you ask in a chat, the recent conversation goes to the AI provider you chose with your question. NextOffy's models run at Vultr in the United States. It reads no messages until you ask. Your name and local time go with each question. The calendar entries, tasks and meetings needed for an answer, and the reminders you ask for, go there too.
- Audio, pictures and video are handled in memory. A picture goes to OpenAI or Anthropic only when you ask about it.
- Photos and clips you ask for are kept in your NextOffy bot history until you delete them. Operational logs are kept for up to 30 days, and your own OpenAI or Anthropic key, if you saved one, encrypted until you remove it.

Read the full [privacy policy](https://haikuassistant.52.65.4.240.sslip.io/privacy).

## Questions

Report a problem or ask for a feature on [GitHub](https://github.com/pomelio/nextoffy-examples/issues).
