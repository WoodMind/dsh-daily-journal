#!/bin/sh
# Screenshot the panel in the six states worth looking at.
#
#   sh test/preview/shoot.sh [outdir]        # default: test/preview/shots
#
# The shots are for review by eye; measure.html is the one that reports numbers
# (see the comment at the top of it). `index.html` takes three switches that
# exist only for this: `?none=1` (no reports at all), `?fail=1` (the first load
# is rejected) and `?pane=…` (open one management pane). The empty day and the
# error banner are the two states nobody sees while developing, and the two
# that break most easily.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-"$here/shots"}
mkdir -p "$out"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
shoot() {
  "$chrome" --headless --disable-gpu --hide-scrollbars \
    --window-size="$3,$4" --screenshot="$out/$1.png" --virtual-time-budget=3500 \
    "file://$here/$2" 2>/dev/null
  echo "$out/$1.png"
}
shoot page-560      "index.html?mode=page&w=560&h=1100"                          580 1180
shoot tab-380       "index.html?mode=tab&w=380&h=1100"                           400 1180
shoot pane-targets  "index.html?mode=tab&w=380&h=1100&pane=%E6%8E%A8%E9%80%81%E5%9C%B0%E5%9D%80" 400 1180
shoot pane-entries  "index.html?mode=page&w=560&h=1100&pane=%E6%89%8B%E5%8A%A8%E5%BD%95%E5%85%A5" 580 1180
shoot empty-380     "index.html?mode=tab&w=380&h=620&none=1"                     400  700
shoot fail-380      "index.html?mode=tab&w=380&h=520&fail=1"                     400  600
shoot dark-380      "index.html?mode=tab&w=380&h=1100&theme=dark"                400 1180
