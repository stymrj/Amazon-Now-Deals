FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY bot/ ./bot/
RUN mkdir data && chown node:node data
USER node
CMD ["node", "bot/server.js"]
