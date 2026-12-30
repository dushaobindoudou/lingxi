#!/bin/sh
# The standard look-dev review set: three frames from ONE page load, written to reviews/lookdev/<tag>-*.png.
#
#   scripts/development/lookdev.sh baseline            # the default preset
#   scripts/development/lookdev.sh window lookdev=studio   # any extra query string is passed to the harness
#
# 1. full  - the whole cat at eye level, the size it is on a desktop
# 2. face  - close enough to judge single strands, the eyes and the nose
# 3. game  - the default 3/4 view, where the coat's edge and the legs are judged
#
# It starts and stops its own dev server: vite 8's dependency runner goes through the host's sandbox broker,
# whose capability expires after about ten minutes, after which every request answers 500. A fresh server per run
# sidesteps that, and nothing is left listening on 1420 afterwards.
set -e
tag="${1:-shot}"
extra="${2:-}"
dir="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$dir/reviews/lookdev"
log="${TMPDIR:-/tmp}/lingxi-vite.log"

pkill -f "node_modules/.bin/vite" 2>/dev/null || true
pkill -f "remote-debugging-port=9" 2>/dev/null || true
( cd "$dir/apps/lingxi" && npm run dev >"$log" 2>&1 & )
up=""
i=0
while [ $i -lt 40 ]; do
  up=$(curl -s -o /dev/null -m 3 -w "%{http_code}" "http://127.0.0.1:1420/app-harness.html" 2>/dev/null || true)
  [ "$up" = "200" ] && break
  i=$((i + 1))
  node -e "setTimeout(() => {}, 500)"
done
if [ "$up" != "200" ]; then echo "dev server did not come up (last $up); see $log"; tail -20 "$log"; exit 1; fi

status=0
node "$dir/scripts/development/shot.mjs" \
  --url "http://127.0.0.1:1420/app-harness.html?style=realistic&still=1&noblink=1&nolog=1&scale=1.7&camera=eye-level${extra:+&$extra}" \
  --width 900 --height 700 --dpr 2 --settle 4000 --timeout 240000 \
  --shots "[
    {\"out\":\"$dir/reviews/lookdev/$tag-full.png\"},
    {\"eval\":\"window.__harness.renderer.setScale(2.2)\",\"settle\":8000,\"out\":\"$dir/reviews/lookdev/$tag-face.png\"},
    {\"eval\":\"window.__harness.renderer.setScale(1.7); window.__harness.renderer.setCameraPreset('game')\",\"settle\":8000,\"out\":\"$dir/reviews/lookdev/$tag-game.png\"}
  ]" || status=$?

pkill -f "node_modules/.bin/vite" 2>/dev/null || true
exit $status
