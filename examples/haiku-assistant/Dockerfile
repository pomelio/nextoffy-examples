# Build from the nextoffy-examples repository root.
FROM node:24-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /bot
COPY examples/haiku-assistant/package.json examples/haiku-assistant/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY examples/haiku-assistant/*.mjs examples/haiku-assistant/icon.png examples/haiku-assistant/privacy.html ./
COPY examples/haiku-assistant/settings-locales.json ./
COPY examples/phone-assistant/call.mjs examples/phone-assistant/lib.mjs examples/phone-assistant/speech.mjs examples/phone-assistant/voices.mjs /phone-assistant/
COPY examples/phone-assistant/call-locales.json /phone-assistant/
COPY examples/bot-graphql/client.mjs examples/bot-graphql/webhook.mjs /bot-graphql/
USER node
CMD ["node", "bot.mjs"]
