#!/bin/bash
# Double-click this. It generates every missing recipe photo; everything the
# run needs is checked or asked for first, with a message that says what to do.
cd "$(dirname "$0")"

echo ""
echo "  BOUCHEES — PHOTO GENERATION"
echo "  ==========================="
echo ""

# ---------------------------------------------------------------- 1. Node
if ! command -v node > /dev/null 2>&1; then
  echo "  NODE IS NOT INSTALLED"
  echo ""
  echo "  Go to  nodejs.org  and take the green LTS button."
  echo "  Then close this window and double-click again."
  echo ""
  read -n 1 -p "  Press any key to close."
  exit 1
fi

# ------------------------------------------------------- 2. The vision key
# Without it every image is rejected for lack of a verdict. Read from
# cle-api.txt or .env, otherwise asked once and kept in .env (git ignores it).
load_keys() {
  [ -f "$1" ] || return 0
  while IFS='=' read -r name value; do
    [ -n "$name" ] || continue
    eval "current=\$$name"
    [ -n "$current" ] || export "$name=$value"
  done < <(python3 tools/read-keys.py "$1")
}
load_keys cle-api.txt
load_keys .env

if [ -z "$ANTHROPIC_API_KEY" ]; then
  echo "  YOUR ANTHROPIC KEY IS MISSING"
  echo ""
  echo "  It is used to CHECK the images: a model describes what it"
  echo "  sees, and the code rejects a photo that shows a food the"
  echo "  recipe does not hold, or a choking hazard."
  echo ""
  echo "  Without it, the ten images are made and NONE is kept."
  echo ""
  echo "  Paste it here (it starts with sk-ant-):"
  read -r key
  if [ -z "$key" ]; then
    echo ""
    echo "  Nothing pasted. Stopping."
    read -n 1 -p "  Press any key to close."
    exit 1
  fi
  echo "ANTHROPIC_API_KEY=$key" >> .env
  export ANTHROPIC_API_KEY="$key"
  echo ""
  echo "  Kept in .env — you will not type it again."
  echo "  (git ignores this file, it never goes to GitHub)"
  echo ""
fi

# --------------------------------------------------------- 3. Draw Things
# Only the prompt and the size are sent. The port is the app's to choose:
# found once and kept in .env.
if [ -z "$DRAWTHINGS_URL" ]; then
  found=""
  for port in 7860 7859 7861 7862 7863; do
    if curl -s -m 3 -o /dev/null "http://127.0.0.1:$port/"; then
      found="$port"
      break
    fi
  done
  if [ -n "$found" ]; then
    export DRAWTHINGS_URL="http://127.0.0.1:$found"
    echo "DRAWTHINGS_URL=http://127.0.0.1:$found" >> .env
    echo "  Draw Things answers on port $found."
    echo ""
  else
    echo "  NO PORT ANSWERS"
    echo ""
    echo "  Tried 7860, 7859, 7861, 7862, 7863."
    echo ""
    echo "  In Draw Things: the gear on the LEFT, Advanced tab,"
    echo "  API Server section: which number is written in Port?"
    echo ""
    read -r -p "  Type it here: " typed
    if [ -z "$typed" ]; then
      read -n 1 -p "  Nothing typed. Press any key to close."
      exit 1
    fi
    export DRAWTHINGS_URL="http://127.0.0.1:$typed"
    echo "DRAWTHINGS_URL=http://127.0.0.1:$typed" >> .env
    echo ""
  fi
fi

# The engine is named, never chosen by fallback: the simulated engine writes
# coloured rectangles, and a broken connection must stop the run instead.
export IMAGE_ENGINE="drawthings"

node tools/preflight.js || {
  echo ""
  read -n 1 -p "  Press any key to close."
  exit 1
}

# ------------------------------------------------------------- 4. Generate
echo "  Generating. A few minutes per image."
echo "  You can leave it running and come back."
echo ""

node tools/cycle.js --images-only

# Republishing writes the thumb field into the catalogue; publish.js makes
# the thumbnails itself.
node tools/publish.js | head -3

echo ""
echo "  Done. Photos in images/, thumbnails in images/thumbs/,"
echo "  catalogue republished."
echo "  What is left: push in GitHub Desktop."
echo ""
read -n 1 -p "  Press any key to close."
