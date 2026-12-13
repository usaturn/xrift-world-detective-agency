# 移植の規則（Resonite のワールド → XRift のワールド）

このリポジトリは、Resonite のワールド `usaturn/reso-world-detective-agency` を XRift に移植したもの。この文書には、移植に使った変換の規則と、移植後に資産を生成・確認する手順をまとめる。

- [1. 移植元の用意と変換](#1-移植元の用意と変換)
- [2. 区画の規則](#2-区画の規則)
- [3. 座標の変換](#3-座標の変換)
- [4. スクリーンショット](#4-スクリーンショット)
- [5. 大きさの目安](#5-大きさの目安)
- [6. 秘密検査のための出力の規則](#6-秘密検査のための出力の規則)
- [7. インターフェースと既知の制限](#7-インターフェースと既知の制限)

## 1. 移植元の用意と変換

### 移植元の checkout

移植元は commit `4d6a09725a5dc8b9abc3c5c7211810b271a1a9d9` を読むだけで、編集しない。
移植元の clone（agent-workspace では `projects/reso-world-detective-agency`）から、一時ディレクトリに読み取り用の worktree を作る。

```bash
SOURCE_CLONE=<移植元の clone>
T="$(mktemp -d)"
git -C "$SOURCE_CLONE" fetch origin
git -C "$SOURCE_CLONE" worktree add --detach "$T/src" 4d6a09725a5dc8b9abc3c5c7211810b271a1a9d9
SRC="$T/src"
```

使い終わったら、worktree の登録を外してから一時ディレクトリを消す。

```bash
git -C "$SOURCE_CLONE" worktree remove "$SRC"
rm -rf -- "${T:?}"
```

`--source` には checkout の root（`content/main.json` の親）を渡す。
root でないディレクトリや、Git の管理下にないコピーを渡すと、移植元の版を記録できない（配置データの `source.revision` が `null` になり、`check` は版を照合しない）。

### 変換のコマンド

リポジトリの root で実行する。Node は `.ts` をそのまま実行できる版を使う（確かめたのは v24）。`npm run convert -- <引数>` でも同じ。

```bash
# bundle 1 つを、GLB と配置データにする
node tools/convert/cli.ts bundle --source "$SRC" --area <区画> --bundle <content/ からの bundle のディレクトリ> \
    [--name <出力名>] [--include-mesh <名前>[,<名前>...]] [--exclude-mesh <名前>[,<名前>...]] \
    [--placement <id>[,<id>...]] [--max-texture <px>] [--out-public <dir>] [--out-src <dir>]

# Slot 1 つの下にある当たり判定と座席だけを、配置データにする（GLB は作らない）
node tools/convert/cli.ts slots --source "$SRC" --area <区画> --slot <Slot の識別名> \
    [--name <出力名>] [--out-src <dir>]

# 出力済みの GLB と配置データを、移植元と突き合わせる
node tools/convert/cli.ts check --source "$SRC" --area <区画> --name <出力名> \
    [--out-public <dir>] [--out-src <dir>]
```

| 引数 | 既定値 | 意味 |
|---|---|---|
| `--area` | （必須） | 区画の名前（[2 節](#2-区画の規則)の 8 つ） |
| `--bundle` | （`bundle` で必須） | `content/` からの bundle のディレクトリ。例: `office/bundles/boss-desk-v1` |
| `--slot` | （`slots` で必須） | Slot の識別名。例: `shell-colliders` |
| `--name` | bundle のディレクトリ名、または Slot の識別名 | 出力するファイルの名前（拡張子なし） |
| `--include-mesh` | すべて | GLB に入れる renderer の名前。指定したものだけを入れる |
| `--exclude-mesh` | なし | GLB から除く renderer の名前 |
| `--placement` | すべて | 対象にする配置の `id`（配置データの `placements[].id`） |
| `--max-texture` | `1024` | テクスチャの長辺の上限（px）。これより大きいものだけ縮める |
| `--out-public` | `public/<区画>` | GLB の出力先 |
| `--out-src` | `src/areas/<区画>/placements` | 配置データの出力先 |

`--include-mesh`・`--exclude-mesh`・`--placement` は、カンマ区切りでも、引数の繰り返しでも複数を指定できる。

出力は `<--out-public>/<出力名>.glb` と `<--out-src>/<出力名>.json` の 2 つ（`slots` は JSON だけ）。
すべての一時ファイルを書き終えてから出力先の名前に変更する。書き込みの途中で失敗しても前の出力は変わらないが、名前の変更の途中で失敗すると、一部だけが新しくなることがある。
その場合は `check` の成否にかかわらず出力一式を使わず、同じ生成コマンドを成功するまで再実行してから照合する。`check` は GLB と配置データを突き合わせるもので、区画の生成スクリプトが別に書く画像（看板の `bar-menu.jpg` など）や GLB 内のテクスチャの中身は照合しない。
入力（移植元、bundle、mesh の名前、配置の `id`、Slot、material、テクスチャのファイル）が欠けていれば、欠けたものの名前を標準エラー出力に書いて終了コード 1 で止まる。

**生成した GLB と JSON は手で直さない。** 直したいときは、引数を変えて変換し直す。
変換し直しても、同じ入力・同じ引数なら同じバイト列になる。

区画ごとの変換の手順（コマンドを並べたスクリプトなど）は `tools/areas/<区画>/` に置く。
`tools/convert/index.ts` は `convertBundle`・`convertSlots`・`checkOutput`・`collectBundle`・`collectSlots`・`loadWorld`・`expandDocument` を export しているので、スクリプトから関数として呼んでもよい。

### 何が変換されるか

- **配置:** `--bundle` の `fragment.json` の `prototypes` から作られた Slot が、それぞれ配置 1 件になる（文書の順）。
  移植元の宣言は `content/main.json` から `include`・`$prototype`・`$repeat`・変数を展開して読む。
- **renderer と mesh:** 配置の下の `MeshRenderer` のうち、mesh がその bundle の `assets` にあるものを GLB に入れる。
  **renderer の名前**は、renderer の Slot の名前から `_<16 進 8 桁>` と接頭辞（`mesh_`・`object_` など）を除いたもので、`--include-mesh`・`--exclude-mesh`、GLB の node の名前、配置データの `source.meshes` のすべてで同じものを使う。
  指定は完全一致。変換の標準出力と `check` の出力に、候補の名前が出る。
- **GLB は bundle ごとに 1 つ。** すべての配置で、renderer の組（mesh・material・配置からの相対変換）が同じときだけ変換できる。
  違うときは、違う配置の `id` を挙げて止まるので、`--placement` で配置を分け、`--name` を変えて別々に出力する。
- **配置の中の別の bundle:** 配置の下に別の bundle の prototype から作られた Slot があれば、その下には入らない（その bundle の変換で扱う）。
- **当たり判定:** `BoxCollider`・`CylinderCollider` のうち、`CharacterCollider` が `true` で、`Enabled` が `false` でなく、`Type` が `NoCollision`・`Trigger`・`StaticTrigger` でないもの。
  bundle の外にある当たり判定（建物の壁と床の `shell-colliders` など）は `slots` で取り出す。
- **座席:** `AvatarAnchor` のある Slot の名前・位置・回転を、配置データの `seats` に書く。`PlacedModel` は座席を置かない（使う区画が `seats` を読んで置く）。
- **material:** `FrooxEngine.PBS_Metallic` だけを glTF の material にする。ほかの型は、識別名を挙げて止まる。
  色（`AlbedoColor`・`EmissiveColor`）は sRGB から線形に直す。1 を超える発光は `KHR_materials_emissive_strength` にする。
  `MetallicMap`（R が金属、A が滑らかさ）は、glTF の並び（G が粗さ、B が金属）の画像に組み直す。
- **テクスチャ:** 長辺を `--max-texture` 以下に縮める（拡大しない）。不透明な material だけが使うものは JPEG、透過（`BlendMode` が `Alpha`・`Transparent`・`Cutout`）の material が使うものは PNG にする。
- **圧縮:** 頂点は meshopt で圧縮し、量子化する（GLB は `EXT_meshopt_compression` と `KHR_mesh_quantization` を必須にする）。
  `@react-three/drei` の `useGLTF` は、既定で meshopt を展開できる。量子化は node の位置と拡大率を書き換えるので、GLB の node の変換を読むときは注意する。
- **長さ 0 の接線・法線:** 長さ 0 の接線は法線に直交する向きに、長さ 0 の法線は面の向きに置き換え、数を標準出力に書く。

### `check` の読み方

`check` は、配置データの `source`（bundle・指定した mesh・配置）から移植元を数え直し、出力と比べる。
変換のたびに実行し、結果を PR に載せる。撮影の前の確認にも使える。

終了コード 1 になるのは、次のどれかのときだけ。

| 確認 | 不合格の条件 |
|---|---|
| 版 | 配置データの `source.revision` が、`--source` の checkout の commit と違う（または commit を取れない） |
| 6. renderer の集合 | 移植元の候補に記録した指定を当てた集合が、`source.meshes` または GLB の node と違う。頂点の照合には進まない |
| 1. 面の向き | `(b − a) × (c − a)` と頂点の法線の和の内積が正の三角形の割合が、移植元の mesh の同じ割合より 1 ポイントを超えて低い |
| 2. 頂点の対応 | 移植元の頂点（Z の反転だけを当てた点）から 0.01 m 以内・UV の差 0.002 以内に、GLB の頂点が無いものがある |
| 5. 件数 | 配置の `id` の並び、配置ごとの当たり判定（箱・円柱）・座席の件数が、移植元から数え直したものと違う |

次の 3 つは値を出すだけで、終了コードには入らない。PR で読んで判断する。

- **誤った向きの仮説:** 正しい期待値を、X の反転・Z の反転・Y 軸まわりの 180° の回転で写した点が、GLB の頂点とどれだけ対応するか。
  - `判別できる`（99% 未満）: その向きの誤りがあれば、2 の頂点の対応が不合格になる。向きを確かめた根拠に数えてよい。
  - `差が小さい`（99% 以上 100% 未満）: 誤りがあれば 2 は不合格になるが、根拠には数えない。
  - `対称のため判別できない`（100%）: 形と UV がその向きに対称で、`check` では区別できない。向きは、識別できる部品の位置や画面で確かめる。
- **3. 当たり判定との中心の差:** GLB の範囲の中心と、当たり判定すべてを合わせた範囲の中心の、X・Z の差。当たり判定が mesh の一部だけを覆う bundle では大きくなる。
- **4. 向き:** 移植元の配置の座標で、範囲の中心より +Z 側・−Z 側にある頂点の重心が、three.js のどこに来るか。移植元で前後に意味のある物（来客側が −Z の机など）の向きを確かめるのに使う。

1 の面の向きは、移植元の mesh の同じ割合と比べる。移植元の mesh には、面の向きと法線が合わない三角形を含むものがあり（移植元 `4d6a097` では、`office/bundles` の 7 種が 97.6〜98.8%）、その分は変換の誤りではない。

5 の件数は、変換と同じ規則で数え直した値と比べる。古い出力や手で直した出力は検出できるが、「どの当たり判定を対象にするか」の規則そのものが意図に合うかは、`fragment.json` の宣言と件数を見比べて確かめる。

### 全 bundle の空実行の結果（2026-12-12、移植元 `4d6a097`）

`fragment.json` のある 64 種すべてで、配置と mesh を集められた（GLB は書いていない）。配置は合わせて 82 件、当たり判定は 42 件、座席は 22 件。

- `office/bundles/pistol-b-v1` はディレクトリだけがあり、`fragment.json` が無い。`--bundle` に指定すると、ファイルが無いことを書いて止まる。
- 配置が複数ある bundle: `office/bundles/table-chair-v1`（8）、`shell/bundles/packer-pedestal-v1`（6）、`office/bundles/wall-rib-v1`（4）、`office/bundles/bar-stool-v1`（3）、`office/bundles/dak-speaker-v1`（2）。どれも配置ごとの renderer の組は同じで、`--placement` で分けなくても変換できる。
- renderer が複数ある bundle: `shell/bundles/corridor-v1`（10）、`shell/bundles/office-v1`（4）、`shell/bundles/partition-v1`（3）、`shell/bundles/window-v1`・`shell/bundles/door-leaves-v1`・`shell/bundles/dak-frame-v1`・`office/bundles/holo-ad-pillar-v1`（各 2）。ほかの区画の担当の renderer は `--exclude-mesh` で除く。
- 長さ 0 の接線は 27 種に合わせて 41 個、長さ 0 の法線は 5 種（`ashtray-v1`・`corridor-planter-v1`・`desk-dak-v1`・`guest-bench-v1`・`newspaper-stack-v1`）に合わせて 13 個あり、変換のときに置き換わる。

## 2. 区画の規則

### ディレクトリと担当

区画は 8 つ: `shell`・`furnishings`・`cityscape`・`lighting`・`interactions`・`dak`・`displays`・`signage`（`src/lib/areas.ts` の `AREAS`）。

| 場所 | 中身 |
|---|---|
| `src/areas/<区画>/index.tsx` | 区画のコンポーネント。区画の中で使う部品も `src/areas/<区画>/` に置く |
| `src/areas/<区画>/placements/<出力名>.json` | 変換スクリプトが書いた配置データ |
| `public/<区画>/` | 区画の資産（変換した GLB、画像など） |
| `tools/areas/<区画>/` | 区画の変換の手順（スクリプト） |
| `docs/screenshots/<区画>/` | 区画の確認の画像 |

区画ごとに並行して移植した期間は、各担当の編集範囲を自分の区画の 4 ディレクトリ（`src/areas/<区画>/`・`public/<区画>/`・`tools/areas/<区画>/`・`docs/screenshots/<区画>/`）に限っていた。共有側で不足する処理は各区画で補い、親 Issue #6 に記録した。現在のインターフェースと制限は [7 節](#7-インターフェースと既知の制限)を参照。

### 区画のコンポーネント

`src/areas/<区画>/index.tsx` は、props を取らない関数コンポーネントを、決まった名前で 1 つ export する。
名前は `ShellArea`・`FurnishingsArea`・`CityscapeArea`・`LightingArea`・`InteractionsArea`・`DakArea`・`DisplaysArea`・`SignageArea`。
`src/World.tsx` がこの 8 つとスポーンを並べる。移植時に使っていた仮の床や照明などは、各区画の実装に置き換えた。

### 配置データと `PlacedModel`

配置データは JSON を import し、`parsePlacementFile` を通してから使う（形が外れていれば、場所を添えた例外になる）。
`PlacedModel` は、配置データの GLB を配置ごとに置き、当たり判定を固定の `RigidBody` にまとめて置く。

```tsx
import { PlacedModel } from '../../lib/PlacedModel'
import { parsePlacementFile } from '../../lib/placement'
import bossDeskData from './placements/boss-desk-v1.json'

const bossDesk = parsePlacementFile(bossDeskData)

export function FurnishingsArea() {
  return <PlacedModel file={bossDesk} />
}
```

- 配置データの座標は、すべて three.js の座標（変換済み）で、`World` の原点からの座標である。当たり判定と座席も、配置からの相対ではなく同じ座標で持つ。
- 当たり判定は GLB の読み込みを待たずに置かれる（読み込みの間にプレイヤーが抜け落ちない）。
- `slots` の出力（`model` が `null`）を渡すと、当たり判定だけが置かれる。

### 資産の読み方

`public/<区画>/<ファイル>` は、`useXRift()` の `baseUrl` と `assetUrl` で読む。パスを手で組み立てない。

```tsx
import { useXRift } from '@xrift/world-components'
import { assetUrl } from '../../lib/assets'

const { baseUrl } = useXRift()
const url = assetUrl(baseUrl, 'signage', 'board.png') // `${baseUrl}signage/board.png`
```

## 3. 座標の変換

Resonite（左手系、Y が上、前方が +Z）から three.js（右手系、Y が上、前方が −Z）へ、Z を反転する鏡映で写す。
式は `src/lib/coords.ts` だけにある。**移植元の値を手で写すときも、変換後の値を書かず、移植元の値をそのまま書いて `src/lib/coords.ts` の関数を通す**（`src/components/Spawn.tsx` が例）。

| 対象 | 変換 | 関数 |
|---|---|---|
| 位置・頂点・当たり判定の中心 | (x, y, z) → (x, y, −z) | `toThreePosition` |
| 法線などの向き | (x, y, z) → (x, y, −z) | `toThreeDirection` |
| 四元数（Slot の回転） | (x, y, z, w) → (−x, −y, z, w) | `toThreeQuaternion` |
| 拡大率・箱の大きさ・半径・高さ | そのまま | — |
| 三角形 | (a, b, c) → (a, c, b) | `toThreeTriangle` |
| UV | (u, v) → (u, 1 − v) | `toThreeUv` |
| 接線 | (x, y, z, w) → (x, y, −z, −w) | `toThreeTangent` |
| `SpawnPoint` の yaw | 変換後の四元数の、Y 軸まわりの角度（度、0 以上 360 未満） | `yawDegrees` |

- Z を反転するのは、Resonite の前方 +Z が three.js の前方 −Z に写り、移植元の「前」がそのままカメラとスポーンの前になるため。
- 鏡映なので、左右の関係は保たれる。スポーンから西を見て右手にある事務所は、three.js でも右手にある。東西（X）と上下（Y）の値は変わらず、南北（Z）の符号だけが変わる。
- 四元数は、Z 軸まわりの成分を保ち、X・Y 軸まわりの向きを逆にする。
- 三角形は、鏡映で表裏が入れ替わるのを、頂点の順を入れ替えて戻す。
- 接線の w を反転するのは、鏡映の後も、法線マップの画像の上が同じ向きを指すようにするため（反転しないと凹凸が逆に見える）。

## 4. スクリーンショット

### 開発サーバー

`npm ci` の後、`npm run dev` で起動し、ログの `Local:` に表示された URL を開く。Vite の `index.html` から `src/dev.tsx` を読み込み、`@xrift/world-components`（`^0.77.1`）の開発用エントリー `@xrift/world-components/dev` から動的に読み込んだ `DevEnvironment` でワールドを表示する。

プレビューのポートは 5173〜5179 を、ほかの worktree と共有する。確認の間だけ起動し、終えたらすぐに自分のプロセスグループだけを止める。

```bash
D="$(mktemp -d)"
setsid bash -c 'echo $$ > "'"$D"'/pgid"; exec npm run dev' </dev/null > "$D/dev.log" 2>&1 &
sleep 8
cat "$D/dev.log"                 # 「Local: http://localhost:<port>/」のポートを読む
ss -ltnp | grep ":<port>"        # そのポートを持つプロセスが、自分のプロセスグループのものか確かめる
pgrep -g "$(cat "$D/pgid")" -a
```

5180 以降のポートになったら止めて、範囲の番号が空いてから起動し直す。ほかの worktree のプレビューは止めない。

```bash
kill -TERM -- -"$(cat "$D/pgid")"
pgrep -g "$(cat "$D/pgid")"      # 何も出なければ止まっている
rm -rf -- "${D:?}"
```

### 撮影

`PLAYWRIGHT_BROWSERS_PATH`（Chromium の置き場所）が要る。GPU が無くても、ソフトウェアの描画で撮れる。`npm run screenshot -- <引数>` でも同じ。

```bash
node tools/screenshot/capture.ts --url http://localhost:<port>/ --out docs/screenshots/<区画>/<名前>.jpg \
    [--view px,py,pz,tx,ty,tz | --source-view px,py,pz,tx,ty,tz] \
    [--click px,py,pz [--keep-view]] [--stats <JSON のパス>] [--mobile] \
    [--wait <秒>] [--width <px>] [--height <px>] [--quality <1〜100>]
```

| 引数 | 既定値 | 意味 |
|---|---|---|
| `--view` | なし | カメラの位置 (px, py, pz) と注視点 (tx, ty, tz)。three.js の座標 |
| `--source-view` | なし | 同じものを移植元の座標で指定する。`content/main.json` の `cameras` の `position`・`target` をそのまま写せる |
| `--click` | なし | 移植元の座標で指定した点を、画面中央で狙って押す。操作できる物に照準が当たらなければ終了コード 1。押した後は視点を固定せず、プレイヤーの視点で撮る |
| `--keep-view` | なし | `--click` の後も撮影用の視点を保つ。表示枠の切り替えなど、操作した場所をそのまま撮るときに使う |
| `--stats` | なし | 描画と位置の測定値を指定したパスに JSON で保存する。`--click` と併用すると、押した後の視点を記録する |
| `--mobile` | なし | 横向きのタッチ端末を使う。canvas の外にある左下のジョイスティックと右下の操作ボタンも含めて、ページ全体を撮る |
| `--wait` | `12` | 読み込みを待つ秒数。GLB が大きい区画では延ばす |
| `--width`・`--height` | `1280`・`720` | 画面の大きさ |
| `--quality` | `80` | JPEG の品質。300 KB を超えたら 10 ずつ下げて撮り直し、40 でも超えれば終了コード 1 |

- `--view` も `--source-view` も無ければ、スポーン時の位置を使う。`--click` を使うときは、押したい点が操作の届く距離に来るようにカメラの位置を指定する。カメラだけを動かしてもプレイヤーは移動しないので、自動ドアは開かず、座席はプレイヤーと仕切りの同じ側にあるものだけ押せる。スポーンは廊下にあるため、撮影コマンドで押せるのは廊下側の座席。
- 表示枠の切り替えを撮るには、同じ位置から同じ矢印を狙い、押す前は `--source-view` の注視点を矢印の座標にする。押した後は同じ `--source-view` に `--click <矢印の座標> --keep-view` を足す。たとえば仕切りの「次の画像」の矢印なら `--source-view 10.16,1.5,2,9.988,1.487,0.082` を使い、後の撮影には `--click 9.988,1.487,0.082 --keep-view` を足す。
- 確認用の画像は `.jpg` または `.jpeg`、1 枚 300 KB 以下にして、`docs/screenshots/<区画>/` に置く。サムネイルなどを撮るときは `--out <名前>.png --width 1280 --height 720` と指定する。PNG に JPEG の容量上限や品質指定は適用しない。
- 視点の指定と描画の測定は開発サーバーでだけ使える。`vite preview` やビルドした成果物では使えない。

### 描画と位置の測定

URL に `?stats=1` を付けると、`RenderStats` が `window.__xriftPortStats` を毎フレーム更新する。`capture.ts --stats <JSON のパス>` は URL にこの指定を足して撮影時の値を保存する。

- `triangles` と `calls` は直前のフレームの描画の合計で、鏡の描画も含む。`geometries` と `textures` はレンダラーが管理するリソースの数。
- `textureBytes` はシーンが参照する一意なテクスチャの画素数 × 4 バイトの概算（ミップマップ付きは約 4/3 倍）。圧縮後のファイルサイズや GPU の実使用量とは異なる。
- `camera` と `player` は three.js の座標と移植元の座標を持つ。`player` は当たり判定に使う足元の位置で、取得できなければ `null`。`frame` は測定を始めてから数えたフレーム数。

### 歩行の確認

```bash
node tools/screenshot/walk.ts --url http://localhost:<port>/ --out-dir <出力先>
node tools/screenshot/walk.ts --url http://localhost:<port>/ --out-dir <別の出力先> --mobile
```

デスクトップではスポーンから西向きのまま、廊下・自動ドア・事務所・窓の手前を回ってスポーンへ戻る。途中で仕切り・窓・外壁に向かって押し続け、壁の手前で止まることも確かめる。`--mobile` は方向キーを使わず、ジョイスティックを上へなぞって西へ 1 m 以上進む 1 区間だけを測る。

Playwright の仮想時刻を最大 50 ms ずつ進め、一歩分の移動がプレイヤーの当たり判定の半径を超えない刻みで、フレームごとに足元を測る。壁を押す区間では、壁の内側の面からプレイヤーの半径を引いた位置を基準に、1 ステップ分を超えるめり込みを不合格にする。落下、リスポーンなどによる急な移動、戸の開口を通らなかった場合、終点の範囲外も不合格にする。画像は仮想時刻を止めたまま撮影を待つのではなく、観測したフレームの描画直後に canvas から取得する。区間ごとの観測・画像のパス・合否は `<出力先>/walk.json` に残る。不合格の区間があればそこで止まり、終了コード 1 を返す。これは開発サーバーでの確認用で、`npm test` や `verify.sh` には含めない。

### 当たり判定の表示

当たり判定は画面に見えないので、URL に `?colliders=1` を付けると、Rapier が実際に持っている当たり判定の形と姿勢が線で出る。
撮影では `--url 'http://localhost:<port>/?colliders=1'` のように `--url` に付ける（視点の指定と併用できる）。
線は深度を見ずに最後に描くので、**物の向こう側にある当たり判定の線も透けて見える**。
カメラが当たり判定の箱の中にあると、手前の面の線が欠けることがある。箱の形を確かめるときは外から撮る。

**回転した当たり判定**を持つ区画は、向きを画面で確かめる。当たり判定と同じ中心・回転・大きさの半透明の mesh を一時的に重ねて描き、線が mesh の輪郭に重なることを、水平に近い向きと見下ろす向きの 2 方向から撮って確かめる（1 方向だけでは、視線を軸とする回転の誤りが現れないことがある）。一時のコードは commit しない。
土台では、Y 軸まわり 30° の後に X 軸まわり 20° 傾けた箱と、Z 軸まわり 60° 傾けた円柱で、線が mesh に重なることを確かめた（`docs/screenshots/foundation/collider-rotation-1.jpg`・`collider-rotation-2.jpg`）。

### 開発時だけのコード

`DevEnvironment` と、撮影・描画の測定・当たり判定の表示に使う `src/dev/` のコンポーネントは、`src/dev.tsx` が `import.meta.env.DEV` のときだけ動的に読み込む。本番の入口は `src/index.tsx` で、開発用のコードはビルドした成果物に入れない。
開発用のコードを変えたときは、`npm run build` が成功した後に次の 2 つを確かめる。

```sh
grep -rl -e xrift-port-dev-only -e 'function DevEnvironment' -e iwer dist

test ! -e dist/index.html && test ! -e dist/dev.d.ts &&
  test ! -e dist/dev && test ! -e dist/src
```

`grep` は何も表示せず終了コード 1（該当なし）、後半の `test` は終了コード 0（4 つとも存在しない）なら合格。`grep` の読み取りエラーは合格にしない。

## 5. 大きさの目安

`public/<区画>/` の合計の目安（親 Issue #6）。合計は 90 MB で、`dist/` 全体の目標は 100 MB 以下。目安を超える区画は、値と理由を PR に書く。

| 区画 | 目安 |
|---|---|
| `shell` | 6 MB |
| `furnishings` | 50 MB |
| `cityscape` | 18 MB |
| `lighting` | 2 MB |
| `interactions` | 4 MB |
| `dak` | 2 MB |
| `displays` | 5 MB |
| `signage` | 3 MB |

追跡済みの GLB の実測値（`stat -c %s`）:

| 出力 | 大きさ | 内訳 |
|---|---|---|
| `public/shell/office-v1.glb` | 89,040 バイト | 頂点 5,800 個ほど、テクスチャなし |
| `public/furnishings/boss-desk-v1.glb` | 521,044 バイト | 頂点 20,455 個、長辺 512 px 以下のテクスチャ 3 枚（JPEG） |

テクスチャ付きの家具は、たとえば `boss-desk-v1` なら 1 種で約 0.52 MB。家具の変換スクリプトでは、テクスチャの長辺を 512 px 以下に抑えている。

## 6. 秘密検査のための出力の規則

push の前の秘密検査（Gitleaks）は、移植元の宣言にある `mesh_<名前>_<16 進 8 桁>` のような識別名を、秘密の値と誤って検出する。
commit するファイル（配置データ、GLB の中の JSON、文書、区画のコード）は、次の規則を守る。

- `_<16 進 8 桁>` の付いた名前を書かない。変換スクリプトは、配置の `id`・名前、GLB の中の名前から、この接尾辞を除いて出力する。
- プロパティ名に `key`・`token`・`secret` を含めない。
- 移植元の宣言（`fragment.json` など）を、そのままリポジトリに写さない。
- 検出されたら、設定で検査を緩めず、出力やコードの形を直す。

## 7. インターフェースと既知の制限

区画ごとの移植（第 2 段）が終わり、次の 5 つのインターフェースは変更できるようになった。変更する場合は、使っている区画や生成スクリプトもあわせて確認する。

1. 区画の名前 8 つ、コンポーネントの名前（`ShellArea` など）、props を取らないこと、`src/World.tsx` からの import のパス（`./areas/<区画>`）。
2. 配置データの型（`src/lib/placement.ts` の `PlacementFile` など）、読み込みの関数 `parsePlacementFile`、JSON の置き場所（`src/areas/<区画>/placements/<出力名>.json`）。
3. 座標の変換（Z の反転。[3 節](#3-座標の変換)の表）と、変換済みのデータの向き。
4. 変換スクリプトのサブコマンド・引数・既定値・出力先（[1 節](#1-移植元の用意と変換)）。
5. 資産の読み方（`public/<区画>/<ファイル>` を `assetUrl(baseUrl, <区画>, <ファイル>)` で読む）。

制限:

- **`World` の拡大率:** `WorldProps` の `scale` が 1 でないときの当たり判定は、`@react-three/rapier` の実装を読んで確かめただけで、動かしては確かめていない。開発環境は既定値（原点・拡大率 1）で動く。
- **スポーンの半径:** 移植元のスポーンには半径（0.8 m）があるが、XRift の `SpawnPoint` に当たる指定が無いので使っていない。
- **`$recipe`:** 移植元の宣言の `$recipe`（16 か所）は展開しない。その中身（識別名の無い Slot）は、配置にも当たり判定にもならない。
- **GLB に変換できる宣言:** 共通の GLB 変換は、bundle に含まれる mesh と `FrooxEngine.PBS_Metallic` の material が対象。bundle に含まれない mesh や `UnlitMaterial` の宣言は扱わない。未対応の material を使う renderer が変換対象にあると、material の識別名を示して変換が止まる。その renderer は `--exclude-mesh` で変換対象から外し、区画の生成スクリプトで扱う。`cityscape` と `signage` は、区画に固有の宣言の読み取りや画像の加工を各スクリプトで行い、`KHR_materials_unlit` の material の組み立てと sRGB から線形への変換には `tools/convert/unlit.ts` を使う。
- **material の初期値:** `tools/convert/gltf.ts` の `readMaterial` は `fields` を読み、`initialFields` は読まない。偵察ドローンの発光は、`src/areas/interactions/MovingProps.tsx` が飛行中にピーク強度約 1.194 で明滅させる。初期値を変換しても、この明滅の処理は必要になる。
- **`slots` の探索範囲:** 指定した Slot の下で、bundle の prototype から作られた子 Slot に出会うと、その子 Slot とその配下は対象にしない。そこにある当たり判定や座席は、その bundle の変換で扱う。
- **拡大率と回転:** 親の拡大率が軸ごとに違い、その子が回転している Slot は、位置・回転・拡大率の組で表せないので止まる（2026-12-12 の移植元には無い）。
- **当たり判定の形:** 箱と円柱だけを扱う。球・カプセル・mesh の当たり判定は配置データにならない。
- **`check` が見ないもの:** 法線・接線・material・テクスチャの中身は照合しない。接線の向きは変換のテスト（`npm test`）で代表 1 件を確かめ、見た目は画面で確かめる。
