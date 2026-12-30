FROM node:bookworm-slim
ENV NODE_ENV=production

WORKDIR /app

COPY ["package.json", "pnpm-lock.yaml", "./"]
COPY vendor ./vendor
COPY patches ./patches

RUN npm install -g pnpm@10.33.0 && pnpm install --prod --frozen-lockfile

COPY . .

CMD [ "node", "src/server.js" ]
