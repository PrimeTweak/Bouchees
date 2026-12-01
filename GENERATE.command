#!/bin/bash
# Double-click this. The AI writes recipes, the validator, the standard and
# the invariant keep those that hold, and the pool is republished. The API key
# lives in cle-api.txt beside this script, which git ignores.
cd "$(dirname "$0")"

if [ ! -f cle-api.txt ]; then
  echo ""
  echo "  The file cle-api.txt is missing beside this script."
  echo "  One line in it:"
  echo "    ANTHROPIC_API_KEY=sk-ant-..."
  echo "  (or OPENAI_API_KEY=sk-... for OpenAI)"
  echo ""
  read -n 1 -p "  Press any key to close."
  exit 1
fi
# Both key files, whichever exists. read-keys.py parses them as data — a
# UTF-8 BOM used to abort the whole file when the shell sourced it. A value
# already set is never overwritten by a later file.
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

ROUNDS="${1:-3}"
echo ""
echo "  GENERATION — $ROUNDS round(s) of 20 recipes requested"
echo "  What fails the standard is rejected; losing some is normal."
echo "  Photos are not made here: PHOTOS.command, afterwards."
echo ""
for i in $(seq 1 "$ROUNDS"); do
  echo "── round $i ──"
  node tools/cycle.js --recipes-only
  code=$?
  if [ "$code" = "2" ]; then echo ""; echo "  No credit left: the other rounds would have given nothing. Stopping."; break; fi
  if [ "$code" != "0" ]; then echo "  round $i failed; stopping here"; break; fi
done

echo ""
echo "── check ──"
node tests/test.js | tail -3
node tools/publish.js | head -3
node tools/gaps.js | head -1

echo ""
echo "  NEXT"
echo "    1. GitHub Desktop: data/generated/generated-recipes.json and dist/"
echo "       are modified. Read the new recipes in the first one."
echo "    2. Push: Railway serves the new catalogue."
echo "    3. PHOTOS.command for their photos, whenever you like."
echo ""
read -n 1 -p "  Press any key to close."
