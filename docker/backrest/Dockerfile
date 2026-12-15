# Pinned, as this is the one service that must not break quietly. To upgrade,
# change the version: https://github.com/garethgeorge/backrest/releases
FROM ghcr.io/garethgeorge/backrest:v1.15.1

# For copy-actual.sh
RUN apk add --no-cache sqlite
COPY copy-actual.sh /usr/local/bin/copy-actual
RUN chmod +x /usr/local/bin/copy-actual
