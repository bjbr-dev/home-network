# Pinned, as this is the one service that must not break quietly. To upgrade,
# change the version: https://github.com/garethgeorge/backrest/releases
FROM ghcr.io/garethgeorge/backrest:v1.15.1

# For copying databases before each backup
RUN apk add --no-cache sqlite
COPY copy-actual.sh /usr/local/bin/copy-actual
COPY copy-wealthfolio.sh /usr/local/bin/copy-wealthfolio
RUN chmod +x /usr/local/bin/copy-actual /usr/local/bin/copy-wealthfolio
