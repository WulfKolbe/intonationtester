#!/usr/bin/env bash
# Build the wiki: docs/*.tex -> wiki/**/*.md -> index.html (one offline TiddlyWiki file), then check it.
#
#     ./build/build.sh            build and check
#     ./build/build.sh serve      open the same pages with a local TiddlyWiki server on port 8081
#
# Needs python3, pandoc, pdftotext (poppler), node and TiddlyWiki 5.4.1:
#     npm install tiddlywiki@5.4.1      (in this folder or in your home folder)
#
# Author: Claude Opus 5.5 (Claude Code), for Wulf Alexander Kolbe, 2026.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v node >/dev/null || PATH="$PATH:$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | tail -1)"
for t in python3 pandoc pdftotext node; do command -v "$t" >/dev/null || { echo "build: $t not found"; exit 1; }; done
for d in "${TIDDLYWIKI_DIR:-}" "$ROOT/node_modules/tiddlywiki" "$HOME/node_modules/tiddlywiki"; do
  [ -n "$d" ] && [ -f "$d/tiddlywiki.js" ] && { export TIDDLYWIKI_DIR="$d"; break; }
done
[ -f "${TIDDLYWIKI_DIR:-}/tiddlywiki.js" ] || { echo "build: TiddlyWiki not found (npm install tiddlywiki@5.4.1)"; exit 1; }
for tex in docs/*.tex; do
  [ "${tex%.tex}.pdf" -nt "$tex" ] || echo "build: note: ${tex%.tex}.pdf is older than $tex; the number check compares with the PDF"
done

python3 build/tex2md.py
python3 build/stage.py
if [ "${1:-}" = serve ]; then exec node "$TIDDLYWIKI_DIR/tiddlywiki.js" build/tw --listen port=8081; fi
node "$TIDDLYWIKI_DIR/tiddlywiki.js" build/tw --output "$ROOT" --build index
python3 build/check.py
echo "built: $ROOT/index.html ($(du -h index.html | cut -f1))"
