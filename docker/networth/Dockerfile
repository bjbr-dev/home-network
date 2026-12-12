FROM node:22-slim

WORKDIR /app

# Exact versions from package-lock.json. @actual-app/api should stay close
# to the Actual server's version; bump it in package.json when the server
# moves to a new release.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src ./src
COPY public ./public

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    CONFIG_FILE=/config/categories.json

EXPOSE 3000
CMD ["node", "src/index.js"]
