#!/bin/bash
# 打包前闸门：语法 + 全部测试，任何一项不过就中止
set -euo pipefail; cd "$(dirname "$0")/.."; N="${NODE:-node}"
for f in server/*.mjs server/*/*.mjs web/*.js desktop/*.mjs; do "$N" --check "$f"; done
"$N" --test --test-force-exit --test-timeout=60000 test/*.test.mjs > /tmp/bf-test.log 2>&1 || { grep -E "✖|Error" /tmp/bf-test.log | head; echo "测试未通过，不打包"; exit 1; }
grep -E "ℹ pass|ℹ fail" /tmp/bf-test.log
