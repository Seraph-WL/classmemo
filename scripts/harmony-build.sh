#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
studio=${DEVECO_STUDIO_HOME:-/Applications/DevEco-Studio.app/Contents}
export DEVECO_SDK_HOME=${DEVECO_SDK_HOME:-$studio/sdk}
export JAVA_HOME=${HARMONY_JAVA_HOME:-$studio/jbr/Contents/Home}
export NODE_HOME=${HARMONY_NODE_HOME:-$studio/tools/node}
export PATH="$NODE_HOME/bin:$studio/tools/ohpm/bin:$PATH"

cd "$root/apps/harmony"
"$studio/tools/ohpm/bin/ohpm" install
"$studio/tools/hvigor/bin/hvigorw" --no-daemon assembleHap

version=$(node -p "JSON.parse(require('fs').readFileSync('AppScope/app.json5', 'utf8')).app.versionName")
destination="$root/release/harmony/ClassMemo-$version-emulator.hap"
mkdir -p "$(dirname "$destination")"
cp entry/build/default/outputs/default/entry-default-unsigned.hap "$destination"
launcher="$(dirname "$destination")/打开模拟器预览.command"
sed "s|@HAP_FILE@|$(basename "$destination")|" "$root/scripts/harmony-preview.command" > "$launcher"
chmod +x "$launcher"
printf '模拟器体验包 %s\n双击运行 %s\n' "$destination" "$launcher"
