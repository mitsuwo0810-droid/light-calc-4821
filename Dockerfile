FROM node:22-alpine

ENV NODE_ENV=production
EXPOSE 8080/tcp

LABEL maintainer="Mercury Workshop"
LABEL summary="Lightweight calculator app"
LABEL description="Calculator app based on Scramjet-App"

WORKDIR /app

RUN corepack enable
COPY ["package.json", "pnpm-lock.yaml", "./"]
RUN pnpm install --frozen-lockfile --prod

COPY public ./public
COPY private ./private
COPY src ./src

USER node
ENTRYPOINT ["node"]
CMD ["src/index.js"]
