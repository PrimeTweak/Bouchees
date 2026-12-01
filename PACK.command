#!/bin/bash
# Double-click this. It builds the offline product pack: two sources, two
# files, never merged — that is the licence, not tidiness. The American data
# is public domain, the Canadian data is under ODbL.
cd "$(dirname "$0")"

DOWNLOADS="$HOME/Downloads"
WORK="./pack/sources"

echo ""
echo "  BOUCHEES — OFFLINE PRODUCT PACK"
echo "  ==============================="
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

mkdir -p "$WORK"

# ------------------------------------------------- 2. The American file
# The USDA address carries the version date, so the file comes from the
# browser: the CSV already here, a .zip in Downloads, or a folder Safari opened.
USDA_CSV=$(ls "$WORK"/branded_food.csv 2>/dev/null | head -1)

if [ -z "$USDA_CSV" ]; then
  ZIP=$(ls -t "$DOWNLOADS"/*branded_food*.zip \
                "$DOWNLOADS"/FoodData_Central*.zip 2>/dev/null | head -1)
  if [ -n "$ZIP" ]; then
    echo "  Archive found in your Downloads:"
    echo "    $(basename "$ZIP")"
    echo "  Extracting branded_food.csv (2.9 GB once open)..."
    unzip -o -j -q "$ZIP" "*branded_food.csv" -d "$WORK" 2>/dev/null
    USDA_CSV=$(ls "$WORK"/branded_food.csv 2>/dev/null | head -1)
  fi
fi

if [ -z "$USDA_CSV" ]; then
  # Safari already opened the archive: the CSV is looked for in the folders.
  FOUND=$(find "$DOWNLOADS" -maxdepth 3 -name "branded_food.csv" \
           -type f 2>/dev/null | head -1)
  if [ -n "$FOUND" ]; then
    echo "  CSV found, already unzipped:"
    echo "    $FOUND"
    echo "  Copying..."
    cp "$FOUND" "$WORK/branded_food.csv"
    USDA_CSV="$WORK/branded_food.csv"
  fi
fi

if [ -z "$USDA_CSV" ]; then
  echo "  THE AMERICAN FILE IS MISSING"
  echo ""
  echo "  1. Open  fdc.nal.usda.gov/download-datasets"
  echo "  2. In the  Latest Downloads  table, go to the  Branded  row"
  echo "  3. Click the  December 2025 (CSV)  button"
  echo "     427 MB to download, 2.9 GB once open."
  echo "  4. Leave the result in your Downloads folder, whether Safari"
  echo "     opened the .zip or not — both work."
  echo "  5. Double-click this file again"
  echo ""
  echo "  This data is public domain (CC0). Nothing to sign."
  echo ""
  echo "  Only to redo when USDA releases a new version, about twice"
  echo "  a year. Not every month."
  echo ""
  read -n 1 -p "  Press any key to close."
  exit 1
fi

echo "  American file: $(basename "$USDA_CSV")"

# --------------------------------------------------- 3. The Canadian file
# Seven gigabytes on a home connection get cut: -C - resumes, and a partial
# file is KEPT on failure so the next run picks up where this one stopped.
OFF_GZ="$WORK/openfoodfacts-products.jsonl.gz"
OFF_URL="https://static.openfoodfacts.org/data/openfoodfacts-products.jsonl.gz"
AGENT="${OFF_USER_AGENT:-Bouchees/1.0 (https://bouchees-production.up.railway.app)}"

if [ ! -f "$OFF_GZ" ]; then
  # Free space, in GB: the download, the American CSV already open, and room
  # to write the pack.
  FREE=$(df -g "$WORK" 2>/dev/null | awk 'NR==2 {print $4}')
  if [ -n "$FREE" ] && [ "$FREE" -lt 14 ]; then
    echo "  NOT ENOUGH DISK SPACE"
    echo ""
    echo "  $FREE GB left. About 14 are needed:"
    echo "    7 to 10 GB  the Open Food Facts database"
    echo "    2.9 GB      the American CSV, already open"
    echo "    the rest    the pack itself"
    echo ""
    read -n 1 -p "  Press any key to close."
    exit 1
  fi

  if [ -f "$OFF_GZ.partial" ]; then
    ALREADY=$(du -h "$OFF_GZ.partial" | cut -f1)
    echo "  Resuming the previous download ($ALREADY already received)."
  else
    echo "  Downloading the Open Food Facts database (7 to 10 GB)."
  fi
  echo "  You can leave it running and come back later."
  echo "  If it stops, run it again: it resumes where it was."
  echo ""

  curl -L --fail --progress-bar -C - -H "User-Agent: $AGENT" \
       -o "$OFF_GZ.partial" "$OFF_URL"
  CODE=$?

  # 33: the server refuses to resume. Start over cleanly, once.
  if [ $CODE -eq 33 ]; then
    echo "  The server refused to resume; starting over."
    rm -f "$OFF_GZ.partial"
    curl -L --fail --progress-bar -H "User-Agent: $AGENT" \
         -o "$OFF_GZ.partial" "$OFF_URL"
    CODE=$?
  fi

  if [ $CODE -ne 0 ]; then
    echo ""
    echo "  THE DOWNLOAD STOPPED."
    echo "  What arrived is kept. Run this file again: it will resume."
    echo ""
    read -n 1 -p "  Press any key to close."
    exit 1
  fi
  mv "$OFF_GZ.partial" "$OFF_GZ"
else
  echo "  Open Food Facts database already on disk."
  echo "  Delete  pack/sources/openfoodfacts-products.jsonl.gz  to refresh it."
fi

# --------------------------------------------------------- 4. The build
echo ""
node tools/build-product-pack.js --usda "$USDA_CSV" --off "$OFF_GZ"
if [ $? -ne 0 ]; then
  echo ""
  read -n 1 -p "  Press any key to close."
  exit 1
fi

# ---------------------------------------------------------- 5. The check
echo "  CHECKING THE PACK"
node tools/check-pack.js
if [ $? -ne 0 ]; then
  echo ""
  echo "  THE PACK DOES NOT PASS. Do not publish it."
  echo ""
  read -n 1 -p "  Press any key to close."
  exit 1
fi

echo ""
echo "  NEXT"
echo "  The files are in  pack/  and do NOT go into Git."
echo "  They are uploaded as Release files on GitHub."
echo ""
echo "  You can delete  pack/sources/  to get about ten GB back."
echo "  Keep it if you plan to rebuild the pack soon."
echo ""
read -n 1 -p "  Press any key to close."
