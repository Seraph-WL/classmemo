#!/bin/bash
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
hap="$here/@HAP_FILE@"
studio=${DEVECO_STUDIO_HOME:-/Applications/DevEco-Studio.app/Contents}
sdk=${DEVECO_SDK_HOME:-$studio/sdk}
hdc="$sdk/default/openharmony/toolchains/hdc"
emulator="$studio/tools/emulator/Emulator"
name=${HARMONY_EMULATOR_NAME:-Mate 90 Pro}
if [[ ! -x "$hdc" || ! -x "$emulator" ]]; then
  echo '请先安装 DevEco Studio 及本地手机模拟器。' >&2
  exit 1
fi
if [[ ! -r "$hap" ]]; then
  echo '请将启动文件和对应版本的 HAP 放在同一文件夹。' >&2
  exit 1
fi

parameter() {
  "$hdc" -t "$1" shell param get "$2" 2>/dev/null | tr -d '\r' | sed 's/[[:space:]]*$//'
}

find_emulator() {
  local endpoint
  while read -r endpoint; do
    [[ "$endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]] || continue
    [[ "$(parameter "$endpoint" const.product.model)" == emulator ]] || continue
    [[ "$(parameter "$endpoint" ohos.qemu.hvd.name)" == "$name" ]] || continue
    printf '%s\n' "$endpoint"
    return 0
  done < <("$hdc" list targets | tr -d '\r')
}

target=$(find_emulator)
if [[ -z "$target" ]]; then
  printf '正在启动鸿蒙模拟器 %s…\n' "$name"
  image_root=${HARMONY_IMAGE_ROOT:-$HOME/Library/Huawei/Sdk}
  log=$(mktemp -t classmemo-harmony-emulator)
  nohup "$emulator" -start "$name" -imageRoot "$image_root" >"$log" 2>&1 </dev/null &
fi
deadline=$((SECONDS + 180))
while [[ -z "$target" || "$(parameter "$target" bootevent.boot.completed)" != true ]]; do
  if (( SECONDS >= deadline )); then
    printf '未能连接 %s。请在 DevEco Studio 设备管理器中检查该模拟器是否已配置。\n' "$name" >&2
    exit 1
  fi
  sleep 2
  target=$(find_emulator)
done

printf '正在将 ClassMemo 安装到 %s…\n' "$name"
install_result=$("$hdc" -t "$target" install -r "$hap")
printf '%s\n' "$install_result"
[[ "$install_result" == *'install bundle successfully'* ]]
start_result=$("$hdc" -t "$target" shell aa start -a EntryAbility -b site.classmemo.mobile)
printf '%s\n' "$start_result"
[[ "$start_result" == *'start ability successfully'* ]]
