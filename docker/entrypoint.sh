#!/bin/sh
# Container entry point.
#
# Hosting platforms usually mount a persistent volume owned by root. The server
# itself should not run as root, so when the container starts as root this hands
# the storage directories to the unprivileged "node" user and then drops to it.
# Started as any other user (some platforms insist), it runs the command as is.
set -e

if [ "$(id -u)" = "0" ]; then
  for dir in "${DATA_DIR:-/app/data}" "${UPLOAD_DIR:-}"; do
    case "$dir" in
      /*) ;;        # absolute paths only; the server resolves a relative one inside /app
      *) continue ;;
    esac
    mkdir -p "$dir"
    if [ "$(stat -c %U "$dir")" != "node" ]; then
      chown -R node:node "$dir"
    fi
  done
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi

exec "$@"
