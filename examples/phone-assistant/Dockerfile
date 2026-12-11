# Build from the nextoffy-examples repository root:
#   docker build -f examples/phone-assistant/Dockerfile -t phone-assistant .
FROM node:24-bookworm-slim
WORKDIR /bot
COPY examples/phone-assistant/package.json examples/phone-assistant/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir -p /bot/data && chown node:node /bot/data
COPY examples/phone-assistant/*.mjs examples/phone-assistant/icon.png ./
COPY examples/bot-graphql/client.mjs examples/bot-graphql/webhook.mjs /bot-graphql/
USER node
CMD ["node", "bot.mjs"]
