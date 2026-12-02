#!/bin/sh
# Copies the engine, the safety tables, the catalogue and the free recipe bodies into the app,
# so it works offline from the first launch. Only free bodies go in: anyone can unzip an IPA.
# sh tools/bundle-resources.sh
set -e
cd "$(dirname "$0")/.."

R=ios/App/App/Bundled
rm -rf "$R"; mkdir -p "$R/recipes"
cp engine/engine.js engine/native-bridge.js "$R/"
cp data/ingredients.json data/substitutions.json data/base.json "$R/"
cp data/label-lexicon.json data/step-verbs.json "$R/"
cp dist/catalogue.json "$R/"
python3 - <<'PY'
import json, shutil, pathlib
m = json.load(open('dist/manifest.json'))
dest = pathlib.Path('ios/App/App/Bundled/recipes')
for rid in sorted(m['free']):
    src = pathlib.Path('dist/recipes') / (rid + '.json')
    if src.exists():
        shutil.copy(src, dest / src.name)
print('bundled free bodies:', len(list(dest.glob('*.json'))), 'of', len(m['free']))
PY
ls -R "$R"
