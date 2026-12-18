#!/bin/sh
# Makes clean copies of Actual's databases for the backup to pick up. Copying a
# database file while Actual is writing to it can give a broken copy.
# Backrest runs this before each backup. Any failure exits non-zero, which
# cancels the backup so the problem shows up.
set -eu

src=${1:-/volume1/app-data/actualbudget/data}
dest=${2:-/actual-copies}

rm -rf "$dest/new"
mkdir -p "$dest/new"

count=0
for db in "$src"/server-files/*.sqlite "$src"/user-files/*.sqlite; do
  [ -f "$db" ] || continue
  name=${db#"$src"/}
  mkdir -p "$dest/new/$(dirname "$name")"
  sqlite3 -bail -cmd ".timeout 30000" "$db" ".backup '$dest/new/$name'"
  result=$(sqlite3 "$dest/new/$name" "PRAGMA integrity_check;")
  if [ "$result" != "ok" ]; then
    echo "The copy of $name is damaged" >&2
    exit 1
  fi
  count=$((count + 1))
done

if [ "$count" -eq 0 ]; then
  echo "No Actual databases found in $src" >&2
  exit 1
fi

# Only replace the last good copies once all the new ones are done
rm -rf "$dest/latest"
mv "$dest/new" "$dest/latest"
echo "Copied $count Actual databases"

# Here rather than as another hook in Backrest, so there's nothing to set there
copy-wealthfolio
