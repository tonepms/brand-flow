#!/bin/bash
# 打包 Mac 应用。ELECTRON_APP 可指定 Electron.app 路径
set -euo pipefail; cd "$(dirname "$0")/.."; ./scripts/check.sh
SRC="${ELECTRON_APP:-node_modules/electron/dist/Electron.app}"; N="品牌需求管家"; OUT="dist/$N.app"; VER=$(python3 -c "import json;print(json.load(open('package.json'))['version'])")
[ -d "$SRC" ] || { echo "找不到 Electron.app: $SRC"; exit 1; }
mkdir -p dist "$OUT"; rsync -a --delete --exclude default_app.asar "$SRC/" "$OUT/"; R="$OUT/Contents/Resources/app"; mkdir -p "$R"; rsync -a --delete --delete-excluded --exclude history.json package.json server web desktop seed "$R/"; if [ -n "${DEPT:-}" ]; then [ -f "depts/$DEPT/dept.json" ] || { echo "没有 depts/$DEPT/dept.json"; exit 1; }; rm -f "$R/seed/"team.json "$R/seed/"model.json; cp depts/"$DEPT"/*.json "$R/seed/"; echo "已换成部门 $DEPT"; fi
P="$OUT/Contents/Info.plist"; B=/usr/libexec/PlistBuddy; $B -c "Set :CFBundleName $N" -c "Set :CFBundleDisplayName $N" -c "Set :CFBundleIdentifier ${BUNDLE_ID:-com.example.brand-flow}" -c "Set :CFBundleShortVersionString $VER" -c "Set :CFBundleVersion $VER" -c "Set :CFBundleExecutable BrandFlow" "$P"; cp desktop/icons/icon.icns "$OUT/Contents/Resources/icon.icns"; $B -c "Set :CFBundleIconFile icon.icns" "$P"; mv "$OUT/Contents/MacOS/Electron" "$OUT/Contents/MacOS/BrandFlow"
codesign --force --deep --sign - "$OUT" && echo "完成 $OUT"
