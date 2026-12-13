# 根津探偵事務所

![夜の街並みが見える探偵事務所のラウンジ](public/thumbnail.png)

## このワールドについて

夜の街を見渡せる探偵事務所を、廊下からラウンジまで歩いて回れる XRift ワールドです。廊下のベンチに座ったり、表示枠の画像を切り替えたりできます。Resonite の `usaturn/reso-world-detective-agency` を XRift に移植しました。

| 区画・機能 | スクリーンショット |
| --- | --- |
| 建物 | [廊下](docs/screenshots/integration/shell.jpg) |
| 照明と空 | [夜のラウンジ](docs/screenshots/integration/lighting.jpg) |
| 遠景と街頭広告 | [窓の外の街並み](docs/screenshots/integration/cityscape.jpg) |
| 家具と小物 | [室内の家具](docs/screenshots/integration/furnishings.jpg) |
| DAK | [動画プレーヤー](docs/screenshots/integration/dak.jpg) |
| 看板と掲示 | [事務所の看板](docs/screenshots/integration/signage.jpg) |
| 表示枠 | [切り替え前](docs/screenshots/integration/displays.jpg)・[切り替え後](docs/screenshots/integration/displays-next.jpg) |
| 座席 | [ベンチに座った視点](docs/screenshots/integration/seat.jpg) |
| 動く小物 | [清掃ドロイド](docs/screenshots/integration/moving-droid.jpg)・[偵察ドローン](docs/screenshots/integration/moving-drone.jpg) |
| 自動ドア | [戸が開いたところ](docs/screenshots/integration/walk/enter-office.jpg) |
| モバイル | [タッチ操作の画面](docs/screenshots/integration/mobile.jpg) |

## 遊び方

| 操作 | PC | モバイル |
| --- | --- | --- |
| 移動 | W / A / S / D | 左下のジョイスティック |
| 視点を動かす | 画面をクリックしてからマウスを動かす | 画面をなぞる |
| ワールド内の物を操作する | 照準を合わせてクリック | 照準を合わせて右下の「インタラクト」を押す |
| ジャンプ | Space | 右下の「ジャンプ」を押す |

ベンチ、表示枠の矢印、DAK の画面は「ワールド内の物を操作する」の入力で使えます。座席から立つときは XRift の標準操作どおり、ジャンプの入力を使います。PC では Esc でマウスロックを解除できます。

## 開発

```bash
npm ci
npm run dev
```

ログの `Local:` に表示された URL をブラウザで開きます。開発サーバーは Ctrl-C で停止します。

検証はリポジトリのルートで `./scripts/verify.sh` を実行します。依存の導入、型チェック、テスト、ビルド、`xrift check` を行います。Node v24、PATH 上の XRift CLI（版は [`scripts/template-assets.json`](scripts/template-assets.json) の `cli`）、npm への接続が必要です。XRift の認証は不要です。

変換と撮影の手順は [移植の規則（Resonite のワールド → XRift のワールド）](docs/porting.md) を参照してください。

- `tools/convert/` と `tools/areas/<区画>/`: 移植元から GLB・画像・配置データを生成する。
- [`capture.ts`](tools/screenshot/capture.ts): 開発プレビューを撮影する。
- [`walk.ts`](tools/screenshot/walk.ts): PC のキーボードとモバイルのジョイスティックで移動を確認する。[区間ごとの結果と画像](docs/screenshots/integration/walk/README.md)を参照。
- [`check-playback.ts`](tools/areas/dak/check-playback.ts): DAK の動画 URL を切り替え、再生と音声出力を確認する。

## 移植元と資産の出所

移植元は `usaturn/reso-world-detective-agency`（非公開）のコミット `4d6a09725a5dc8b9abc3c5c7211810b271a1a9d9` です。

ワールド内で使う GLB と画像は、移植元の次のファイルを使い、`tools/convert/` と `tools/areas/<区画>/` のスクリプトで生成しました。

- `content/main.json` と `include` 先の宣言。家具と小物の配置数は `content/furniture.json`・`content/props.json` からも直接数えています。
- 宣言が参照するメッシュやテクスチャ。通常の bundle は `content/*/bundles/` にあり、バーメニューの額縁は `content/bar-menu/frame/`、街頭広告の静的メッシュは `content/city-ads/` にあります。
- `assets/images/` の画像。街の遠景や広告、掲示物や表示枠などに使っています。2D 画像の制作記録は移植元の `assets/images/README-codex.md` にあります。
- 案内板と看板帯の文字は `content/office-directory.json` の記述を IPA Pゴシックで描きました。案内板の背景色は `content/signage.json` から読み取っています。

サムネイルと掲載画像は移植後の開発プレビューで撮影したものです。

## 省略・簡略化したもの

- **照明と空:** `ReflectionProbe`、環境マップ、影は省略しました。空は夜のみで、昼夜は切り替わりません。
- **遠景と街頭広告:** 広告のクロスフェード、昼用の画像、昼夜の切り替えは省略しました。
- **家具と小物:** 移植元で配置されていない `pistol-b-v1` と、移植元で当たり判定用の箱がない小物の当たり判定は移植していません。
- **建物:** 台座（`packer-pedestal-v1`）に当たり判定はありません。窓ガラス 11 枚は 1 つのメッシュで、見る向きによって前後関係が崩れることがあります。
- **表示枠:** URL 入力やアイテムのドロップによる画像の差し替え、読み込み失敗時の色、丸卓への画像の投影は省略しました。何枚目かは数字ではなく点の列で示し、AR の発光にブルームは使っていません。
- **看板と掲示:** 事務所名は「根津探偵事務所」で固定です。文字と看板帯の背景に厚みはなく、書体は IPA Pゴシックです。
- **DAK:** 再生は参加者間で同期せず、立体音響には対応していません。クエリのない URL では `#t=` の開始位置が効かず、停止（■）の後に URL を入力しても自動では再生しません。
- **自動ドア・広告・動く小物:** 動きや切り替えのタイミングは参加者間で同期しません。
- **鏡:** GPU のない開発環境のヘッドレス Chromium で、鏡に反射が描かれることを確認しました。GPU のある環境では未確認です。`Mirror` の位置・向き・大きさは数値で照合しました。
- **変換:** 共通の宣言解析は `UnlitMaterial`、`initialFields`、bundle の prototype の子に入る `slots` を扱いません。必要な箇所は区画の生成スクリプトや `MovingProps.tsx` で補っています。移植元の `$recipe` は区画のコードと生成スクリプトに置き換えました。詳しくは [移植の規則の「7. インターフェースと既知の制限」](docs/porting.md#7-インターフェースと既知の制限)を参照してください。

## agent-workspace での開発

このリポジトリは [usaturn/agent-workspace](https://github.com/usaturn/agent-workspace) の `repo-create` の `xrift-world` profile で、XRift の公式テンプレートから作りました。開発は agent-workspace の登録プロジェクトとして行い、agent-workspace の `.agents/projects/xrift-world-detective-agency.md` の規則を、このリポジトリの `AGENTS.md`・`CLAUDE.md` より優先します。

- リポジトリ: `usaturn/xrift-world-detective-agency`。XRift のプロジェクト名: `xrift-world-detective-agency`。
- テンプレートと版: [`scripts/template-assets.json`](scripts/template-assets.json) の `template` と `cli`。
- 検証入口: `./scripts/verify.sh`。一覧に載っている資産が作業ツリーにあり、コミットされていることも確認します。`xrift check` の警告も失敗として扱います。

### テンプレートの資産（画像など）

テンプレート由来の資産の一覧は [`scripts/template-assets.json`](scripts/template-assets.json) の `assets` にあります。一覧の資産が欠けている場合は、XRift CLI が使える環境で `node scripts/template-assets.mjs restore` を実行すると取り直せます。生成したファイルのうち一覧と一致するものだけをコピーし、差し替え済みの `public/thumbnail.png` など既存のファイルは上書きしません。資産のパスを変えるときは一覧も更新します。

## ライセンス・関連リンク

- [XRift のテンプレートに含まれていた MIT ライセンス](LICENSE)
- [XRift 公式ドキュメント](https://docs.xrift.net)
- [xrift-world-components](https://github.com/WebXR-JP/xrift-world-components)
- [xrift-cli](https://github.com/WebXR-JP/xrift-cli)
- [XRift](https://xrift.net)
