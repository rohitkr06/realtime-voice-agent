#!/bin/sh
# Backs up the database and call recordings to ./backups. See docs/DEPLOY.md.
# Run on the server, while the app is up. Copy the results to another machine:
# a backup on the same disk doesn't survive losing that disk.
set -eu
umask 077 # the dump holds transcripts and password hashes
cd "$(dirname "$0")/.."
mkdir -p backups

# Asked of the running API, so compose's own .env parsing applies.
MONGODB_URI=$(docker compose exec -T api printenv MONGODB_URI)
DB=$(docker compose exec -T api printenv MONGODB_DB_NAME || echo livekit_voice_agent)
export MONGODB_URI DB

# Written under a temporary name first, so a failed run never looks like a backup.
db_file="backups/mongo-$(date +%Y%m%d-%H%M%S).archive.gz"
docker run --rm -e MONGODB_URI -e DB mongo:8 \
  sh -c 'exec mongodump --quiet --uri="$MONGODB_URI" --db="$DB" --archive --gzip' \
  > backups/mongo.tmp
[ -s backups/mongo.tmp ] || { echo "Empty database dump" >&2; exit 1; }
mv backups/mongo.tmp "$db_file"

# ponytail: one full copy each run, no history. Recordings never change once
# written. Move them to object storage when the copy gets slow (KNOWN_ISSUES S2).
docker compose exec -T api tar -C /app -czf - recordings > backups/recordings.tmp
mv backups/recordings.tmp backups/recordings.tar.gz

# Only now that today's dump exists. Never touches anything but old dumps.
find backups -name 'mongo-*.archive.gz' -mtime +14 -delete
echo "Saved $db_file and backups/recordings.tar.gz"
