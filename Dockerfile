FROM node:bookworm-slim
ENV NODE_ENV=production

WORKDIR /app

COPY ["package.json", "pnpm-lock.yaml", "./"]
COPY vendor ./vendor
COPY patches ./patches

RUN corepack enable && pnpm install --prod --frozen-lockfile

COPY . .

CMD [ "node", "src/server.js" ]
