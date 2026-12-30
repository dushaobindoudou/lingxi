#!/bin/sh
# Look-dev sweep: one page load, one frame per lighting patch, for comparing rigs side by side.
#
#   scripts/development/lookdev-sweep.sh keys '[{"keyIntensity":2.4},{"keyIntensity":4}]'
#
# Each patch is passed to the renderer's tuneLookdev (realistic-lookdev.ts), which re-lights at once - no
# reload of the 26 MB model and 79 MB groom per frame. Frames land in reviews/lookdev/<tag>-<n>.png; build a
# contact sheet from them to judge the set in one look (see scripts/development/lookdev-sheet.mjs).
set -e
tag="${1:-sweep}"
# A default with braces inside ${:-…} confuses the shell's parameter-expansion parser, so keep it out of there.
patches="$2"
[ -n "$patches" ] || patches="[]"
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
  --url "http://127.0.0.1:1420/app-harness.html?style=realistic&still=1&noblink=1&nolog=1&scale=1.7&camera=eye-level" \
  --width 900 --height 700 --dpr 1 --settle 4000 --timeout 240000 \
  --shots "$(node -e '
    const patches = JSON.parse(process.argv[1]);
    console.log(JSON.stringify(patches.map((p, i) => ({
      eval: `window.__harness.realistic.tuneLookdev(${JSON.stringify(p)})`,
      settle: 2500,
      out: `${process.argv[2]}/reviews/lookdev/${process.argv[3]}-${i}.png`,
    }))));
  ' "$patches" "$dir" "$tag")" || status=$?

pkill -f "node_modules/.bin/vite" 2>/dev/null || true
exit $status
