#!/usr/bin/env bash
set -euo pipefail

# 移植元の checkout は docs/porting.md の 1 節に従って用意する。
# 台座の当たり判定は生成物に残し、ShellArea で外す。
if [[ $# -ne 1 ]]; then
    printf '使い方: %s <移植元 checkout の root>\n' "$0" >&2
    exit 2
fi

SRC="$(CDPATH= cd -- "$1" && pwd -P)"
CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.."

node tools/convert/cli.ts bundle --source "$SRC" --area shell --bundle shell/bundles/office-v1 \
    --exclude-mesh SignBand
node tools/convert/cli.ts bundle --source "$SRC" --area shell --bundle shell/bundles/window-v1
node tools/convert/cli.ts bundle --source "$SRC" --area shell --bundle shell/bundles/corridor-v1 \
    --exclude-mesh CorridorAd1,CorridorAd2,DirectoryBoard,Nameplate1,Nameplate2,Nameplate3
node tools/convert/cli.ts bundle --source "$SRC" --area shell --bundle shell/bundles/partition-v1 \
    --exclude-mesh PartitionDisplay
node tools/convert/cli.ts bundle --source "$SRC" --area shell --bundle shell/bundles/packer-pedestal-v1
node tools/convert/cli.ts slots --source "$SRC" --area shell --slot shell-colliders

for name in office-v1 window-v1 corridor-v1 partition-v1 packer-pedestal-v1 shell-colliders; do
    node tools/convert/cli.ts check --source "$SRC" --area shell --name "$name"
done
