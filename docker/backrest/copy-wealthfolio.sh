#!/bin/sh
# Makes clean copies of Wealthfolio's databases for the backup, for the same
# reason as copy-actual.sh, which runs this when it finishes.
set -eu

src=${1:-/volume1/app-data/wealthfolio}
dest=${2:-/wealthfolio-copies}

rm -rf "$dest/new"

count=0
# One database per profile
for db in "$src"/profiles/*/app.db; do
  [ -f "$db" ] || continue
  name=${db#"$src"/}
  mkdir -p "$dest/new/$(dirname "$name")"
  # With no -wal file, Wealthfolio is stopped. SQLite then can't open the
  # database from a read-only folder unless told that nothing will change it.
  uri="file:$db?mode=ro"
  [ -f "$db-wal" ] || uri="file:$db?immutable=1"
  sqlite3 -bail -cmd ".timeout 30000" "$uri" ".backup '$dest/new/$name'"
  result=$(sqlite3 "$dest/new/$name" "PRAGMA integrity_check;")
  if [ "$result" != "ok" ]; then
    echo "The copy of $name is damaged" >&2
    exit 1
  fi
  count=$((count + 1))
done

if [ "$count" -eq 0 ]; then
  # Fine before Wealthfolio is first used, but not once there have been copies
  if [ -d "$dest/latest" ]; then
    echo "No Wealthfolio databases found in $src" >&2
    exit 1
  fi
  echo "Wealthfolio has no databases yet"
  exit 0
fi

# Says which profile each database belongs to
cp "$src/profiles.json" "$dest/new/"

# Only replace the last good copies once all the new ones are done
rm -rf "$dest/latest"
mv "$dest/new" "$dest/latest"
echo "Copied $count Wealthfolio databases"
