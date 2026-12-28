#!/bin/sh
# Builds the server and runs it on port 3200 against a scratch database.  usage: tools/dev.sh DATA_DIR WEB_DIR
set -e
blood check --all-errors
blood build server.main -o "$1/gateway"
[ -f "$1/pid" ] && kill "$(cat "$1/pid")" 2>/dev/null || true
sleep 0.5
PORT=3200 SQLITE_PATH="$1/c.db" WEB_DIR="$2" nohup "$1/gateway" > "$1/log" 2>&1 &
echo $! > "$1/pid"
sleep 1
