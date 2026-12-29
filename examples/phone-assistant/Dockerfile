# Build from the nextoffy-examples repository root:
#   docker build -f examples/phone-assistant/Dockerfile -t phone-assistant .
FROM node:24-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /bot
COPY examples/phone-assistant/package.json examples/phone-assistant/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir -p /bot/data && chown node:node /bot/data
COPY examples/phone-assistant/*.mjs examples/phone-assistant/icon.png examples/phone-assistant/privacy.html ./
COPY examples/phone-assistant/settings-locales.json examples/phone-assistant/problem-locales.json ./
COPY examples/phone-assistant/call-locales.json examples/phone-assistant/meeting-locales.json ./
COPY examples/phone-assistant/voice-locales.json examples/phone-assistant/model-voice-locales.json examples/phone-assistant/cards-locales.json ./
COPY examples/bot-ai/*.mjs /bot-ai/
COPY examples/bot-graphql/client.mjs examples/bot-graphql/webhook.mjs /bot-graphql/
USER node
CMD ["node", "bot.mjs"]
