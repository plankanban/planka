#!/bin/bash
#
# Restores an archive written by docker-backup.sh over a running stack.
#
# Usage:
#   ./docker-restore.sh <backup-archive.tgz>
#   BACKUP_PASSPHRASE='…' ./docker-restore.sh <backup-archive.tgz.enc>

# Stop on error, including inside a pipeline: a wrong passphrase has to end it
# here rather than after the extraction has failed halfway
set -eo pipefail

# Set these if your Docker container names differ, which they do when the
# compose file is not in a folder called planka
DOCKER_CONTAINER_POSTGRES="${DOCKER_CONTAINER_POSTGRES:-planka-postgres-1}"
DOCKER_CONTAINER_PLANKA="${DOCKER_CONTAINER_PLANKA:-planka-planka-1}"

# Use provided archive
BACKUP_ARCHIVE="$1"

if [ -z "$BACKUP_ARCHIVE" ]; then
    echo "Usage: $0 <backup-archive.tgz|backup-archive.tgz.enc>"
    exit 1
fi

if [ ! -f "$BACKUP_ARCHIVE" ]; then
    echo "No such file: $BACKUP_ARCHIVE"
    exit 1
fi

# Absolute, because Docker reads a relative bind mount source as the name of a volume
BACKUP_DIR="$(cd "$(dirname "$BACKUP_ARCHIVE")" && pwd)"

case "$BACKUP_ARCHIVE" in
    *.tgz.enc)
        if [ -z "$BACKUP_PASSPHRASE" ]; then
            echo "$BACKUP_ARCHIVE is encrypted. Set BACKUP_PASSPHRASE to restore it."
            exit 1
        fi

        BACKUP_TEMP="$BACKUP_DIR/$(basename "$BACKUP_ARCHIVE" .tgz.enc)"

        echo -n "Decrypting and extracting $BACKUP_ARCHIVE ... "
        openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 \
            -pass env:BACKUP_PASSPHRASE -in "$BACKUP_ARCHIVE" \
            | tar -C "$BACKUP_DIR" -xzf -
        ;;
    *)
        BACKUP_TEMP="$BACKUP_DIR/$(basename "$BACKUP_ARCHIVE" .tgz)"

        echo -n "Extracting tarball $BACKUP_ARCHIVE ... "
        tar -C "$BACKUP_DIR" -xzf "$BACKUP_ARCHIVE"
        ;;
esac
echo "Success!"
echo

# PostgreSQL refuses to drop a database with open connections. Left to carry on
# after that error, psql would load the backup on top of the current data and
# leave a mix of both, so nothing may be connected during the import
echo -n "Stopping PLANKA ... "
docker stop "$DOCKER_CONTAINER_PLANKA" > /dev/null
# From here on a failure leaves PLANKA stopped on purpose: the database or the
# files may be half restored, and starting on them could make it worse
trap 'echo; echo; echo "Restore FAILED. PLANKA ($DOCKER_CONTAINER_PLANKA) was left stopped, as the database and files may be half restored. Fix the cause and run the restore again, or start it as it is with: docker start $DOCKER_CONTAINER_PLANKA" >&2' ERR
# Whatever else is still connected, such as a one-off `docker compose run`
docker exec "$DOCKER_CONTAINER_POSTGRES" psql -U postgres -Atqc \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()" > /dev/null
echo "Success!"
echo

echo -n "Importing postgres database ... "
# Stop at the first error, so that a failed import is reported as one. The dump
# drops and recreates every role, including the one the import is running as,
# which PostgreSQL refuses: those two statements are left out, everything else
# has to succeed.
sed -e '/^DROP ROLE postgres;$/d' -e '/^CREATE ROLE postgres;$/d' "$BACKUP_TEMP/postgres.sql" \
    | docker exec -i "$DOCKER_CONTAINER_POSTGRES" psql -X -q -v ON_ERROR_STOP=1 -U postgres > /dev/null
echo "Success!"
echo

echo -n "Importing data volume ... "
docker run --rm --user root --volumes-from "$DOCKER_CONTAINER_PLANKA" -v "$BACKUP_TEMP:/backup" node:24-alpine sh -c "cp -rf /backup/data/. /app/data && find /app/data -mindepth 1 -exec chown node:node {} +"
echo "Success!"
echo

echo -n "Starting PLANKA ... "
trap - ERR
docker start "$DOCKER_CONTAINER_PLANKA" > /dev/null
echo "Success!"
echo

echo -n "Cleaning up temporary files and directories ... "
rm -r "$BACKUP_TEMP"
echo "Success!"
echo

echo "Restore complete!"
