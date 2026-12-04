#!/bin/sh
# Copies the shared lib into the extension and the rescue page, zips the extension for the store.
set -e; cd "$(dirname "$0")"
for d in extension rescue; do rm -rf $d/lib; mkdir -p $d/lib; cp lib/*.js $d/lib/; done
mkdir -p dist; rm -f dist/tab-lifeboat.zip; (cd extension && zip -qr ../dist/tab-lifeboat.zip . -x '*.DS_Store')
echo built dist/tab-lifeboat.zip
