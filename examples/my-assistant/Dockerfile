# Build from the nextoffy-examples repository root.
FROM node:24-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /bot
COPY examples/my-assistant/package.json examples/my-assistant/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY examples/my-assistant/*.mjs examples/my-assistant/icon.png examples/my-assistant/privacy.html ./
COPY examples/my-assistant/settings-locales.json ./
COPY examples/bot-ai/*.mjs /bot-ai/
COPY examples/bot-graphql/client.mjs examples/bot-graphql/webhook.mjs /bot-graphql/
USER node
CMD ["node", "bot.mjs"]
