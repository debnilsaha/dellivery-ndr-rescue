FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data/pg
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY config ./config
COPY data ./data
VOLUME /data
EXPOSE 3000
# Hosted disks are mounted owned by root: hand /data to the node user, then drop root before starting.
CMD ["sh", "-c", "mkdir -p /data && chown node:node /data && exec setpriv --reuid=node --regid=node --init-groups node src/server.ts"]
