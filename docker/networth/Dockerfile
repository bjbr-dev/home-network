FROM node:22-slim

WORKDIR /app
COPY package.json ./

# @actual-app/api has to match the sync protocol of the Actual server. The
# server runs actual-server:latest, so install the latest API at build time —
# update.sh rebuilds this image (--build) whenever it pulls a new server.
ARG ACTUAL_API_VERSION=latest
RUN npm install --omit=dev --no-audit --no-fund "@actual-app/api@${ACTUAL_API_VERSION}" \
    && npm cache clean --force

COPY src ./src
COPY public ./public

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    CONFIG_FILE=/config/categories.json

EXPOSE 3000
CMD ["node", "src/index.js"]
