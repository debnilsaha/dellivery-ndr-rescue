FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data/pg
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY config ./config
COPY data ./data
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
CMD ["node", "src/server.ts"]
