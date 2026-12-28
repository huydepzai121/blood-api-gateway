#!/bin/sh
# Builds the console into OUT_DIR, ready for the server's WEB_DIR.  usage: tools/build-web.sh OUT_DIR
set -e
mkdir -p "$1"
blood build console.root -o "$1/console.wasm" --emit cdylib --target wasm32-unknown-unknown --opt z
cp -r web/public/. "$1/"
cp vendor/blood-web/blood-dom.min.js "$1/"
