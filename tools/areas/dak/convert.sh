#!/usr/bin/env bash
# 使い方: tools/areas/dak/convert.sh <移植元の checkout の root>
# 読み取り用 worktree の作り方は docs/porting.md の 1 節を参照。
set -euo pipefail

if [[ $# -ne 1 ]]; then
  printf '使い方: tools/areas/dak/convert.sh <移植元の checkout の root>\n' >&2
  exit 2
fi

SRC=$(realpath -e -- "$1")
cd -- "$(dirname -- "$(realpath -e -- "${BASH_SOURCE[0]}")")/../../.."

node tools/convert/cli.ts bundle --source "$SRC" --area dak --bundle shell/bundles/dak-frame-v1 --exclude-mesh DakScreen
node tools/convert/cli.ts check --source "$SRC" --area dak --name dak-frame-v1
