#!/bin/bash
# Rebuilds every thumbnail and republishes, so the catalogue names them.
# publish.js makes thumbnails on its own from now on; this is for a first
# run, or for starting over after emptying images/thumbs/.
cd "$(dirname "$0")"
echo ""
echo "  BOUCHEES — THUMBNAILS"
echo "  ---------------------"
node tools/thumbs.js
node tools/publish.js | head -3
echo ""
echo "  Done. In GitHub Desktop: images/thumbs/ (new) and dist/ modified."
echo "  Push both together."
echo ""
read -n 1 -p "  Press any key to close."
