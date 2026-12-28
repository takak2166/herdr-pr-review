# herdr-pr-review

[Herdr](https://herdr.dev) で GitHub の Pull Request をレビューするためのレイアウトです。[English](README.md)

- github.com と会社の GitHub（`<名前>.ghe.com`）にある自分の PR とレビュー依頼を、次にやることで分けて並べる（レビューする・対応する・返事待ち・ウォッチ）
- 差分をフォルダの木（テストと自動生成のファイルはコードの後ろにまとめる）からファイルごとに、シンタックスハイライト付きで読む（1 列・左右）。書き換えた行は、GitHub と同じく変わった単語を濃く塗る。変更の前後の隠れた行（押すと 20 行ずつ表示）と、GitHub の Viewed の印も使える。読んでいる間に PR が更新されたら、差分の上にそう出て、押すと新しい差分を読み直す
- コミットを 1 つずつ、または前回の自分のレビューのあとに変わったところだけを見る。そこで書いたコメントは、PR 全体の差分の行に付く
- PR を作る前にレビューする。「ローカル」タブに、直近 2 週間に動いた Mac の中のブランチが並ぶ。未コミットの変更や新しいファイルも含めて同じ画面で読み、コメントはそのフォルダで直すコーディングエージェントに渡す。直ったあとは、変わったところだけを見られる
- 行・複数行へのコメントと返信を手元で下書きして（書きかけのまま他の行へ移っても残る。push で行がずれても、下書きは元の行についていく）、まとめて 1 つのレビューとして送る。返信は、レビューとは別に単体ですぐ送ることもできる。スレッドはボタンで解決、未解決に戻せる。解決済み（Resolved）のスレッドは畳んでおき、クリックで開く。古い行（Outdated）と、差分に出ていない行のコメントはファイルの最後に、ファイル全体へのコメントは先頭に出す。コメントには書いた人の GitHub のアイコンが付く。下書きは 1 件ずつ・全部を、ファイルと行つきでコピーできる
- Go のテストを、行ではなくケースの一覧で読む。PR で追加・変更（変わったフィールドも）・削除されたケース、中身が変わったのにテストが変わっていない関数、リポジトリの全テスト（絞り込みつき）。ケースを押すと、その行へ飛ぶ
- Markdown のファイルをプレビューで読み、ブロック（見出し・段落・リストの項目・表・引用・コード）を押してその行にコメントする。コメントを押すと、その行へ飛ぶ。変わった行は左の縦線で分かる（追加・書き換え・削除）。縦線にマウスを載せると、変更前と変更後の行が出て、変わった単語が強調される。コードブロックは言語ごとに色を付ける。Mermaid の図は SVG で描き、クリックで拡大・ドラッグで移動できる
- 差分とコードで名前にマウスを載せると、その定義をカードで出す。Go は gopls の答え（型で見た宣言、ドキュメントコメント、pkg.go.dev のページ。Go の PR は開いた時点で gopls に読ませておくので、最初の 1 回からすぐ出る）、それ以外は名前で探した定義。押すとその場所を開く
- PR の head のコードを開き、F12 で定義（gRPC の呼び出しでは、それに答えるサービスのメソッド。インターフェースのメソッドでは、その実装）、Shift+F12 で参照（Go は gopls で型を見て調べ、gRPC のサービスをまたいだ呼び出しも出す）、行の blame、Cmd+F（Ctrl+F）で検索、文字の選択、Cmd+クリックでファイルを右の列に並べて開く
- 下調べ: コーディングエージェント（Claude Code・Codex・Cursor）に先に PR を読ませ、PR の本文・設計書・ADR（本文からリンクされた、別のリポジトリのものも）と食い違うコードや、理由がどこにも書かれていない選択を、must・should・nits の重さつきで差分に挙げる。クリックで行コメントの下書きにできる（自分の PR では、何を説明すべきかのメモか、設計書・ADR に書いてあることを補足するセルフコメントの文面になる）。1 件ずつ・全部を、ファイルと行つきでコピーできる
- `情報` では、本文に貼られた画像（Before / After の表の中のスクリーンショットも）を、書かれた位置に出す。押すと Mac のビューアで開く
- 自分の PR は、レビュー画面から `マージ`（リポジトリが許せば squash。GitHub のスタックは `gh stack merge` で下からまとめて）でき、失敗した GitHub Actions のジョブを `CI を再実行` で再実行できる
- 右のペインで、その PR についてコーディングエージェント（Claude Code・Codex・Cursor、ほか Herdr が知っているもの）に聞く。差分やコードで行を選んで「聞く」を押すと、その行がファイル名と行番号つきで質問に付く。エージェントは PR 一覧の下で選ぶ
- 日本語と英語（Mac の言語に合わせる。切り替えも可）

![PR Review](preview.png)

## 入れ方

Herdr のエージェントに、バージョン（git のタグ。[CHANGELOG.md](CHANGELOG.md) を参照）を指定して次のように頼むと、手順（ファイルのコピーとキー設定のマージ）に沿って入れてくれます。

```
github.com/takak2166/herdr-pr-review のレイアウトを、タグ v0.15.0 で入れて
```

手で入れる場合は、そのタグの `layouts/pr-review.json` と `mods/pr-review/` を `~/.config/herdr-app/` の同じ場所に写し、`keys.json` を自分の `keys.json` にマージしてから、`ctrl-shift-l`（または `layout.switch {name: "pr-review"}`）で切り替えます。

## 更新のしかた

Herdr にはパッケージ管理の仕組みがありません。レイアウトは `~/.config/herdr-app/` に置いたファイルにすぎず、どのバージョンを入れたかはどこにも記録されません。入れたときのタグを控えておいてください（写したバージョンの `CHANGELOG.md` でも分かります）。

Herdr の手順では、エージェントは同じ名前があると上書きせずに名前を変えて入れます。そのため、もう一度「入れて」と頼むと別物（`pr-review-2`）ができてしまいます。更新であることをはっきり伝えてください。

```
github.com/takak2166/herdr-pr-review のレイアウトを、タグ v0.15.0 に更新して。
mods/pr-review/ と layouts/pr-review.json はその場で置き換えてよい（上書きして構わない）。
keys.json に新しいキーがあればマージして。
```

手で更新する場合は、`mods/pr-review/` と `layouts/pr-review.json` を新しいバージョンのものに置き換え、`keys.json` の新しい項目をマージします。下書き・Viewed の印（GitHub 側）・ペインの幅・言語の設定は、これらのファイルの外にあるので残ります。`data/pr-review/config.json` はあなたのファイルで、更新では触りません。

## 前提

- macOS
- レビューする GitHub すべてに `gh` でログイン済み（一覧・差分・Viewed の印・レビューの送信に使います）。github.com 以外も読むには `gh` 2.81 以上
- レビューするリポジトリのクローンが `~/ghq/<ホスト>/<owner>/<repo>` にあること（ホストは `github.com` か `<名前>.ghe.com`。コード表示・定義・参照・blame に使います。差分だけならなくても動きます）
- 任意: `gopls` と `go`（Go の定義と参照を型で調べ、マウスを載せた名前の定義を出します。なければ単語の検索になります）。`go` は、gopls のセッションを開いたままにする小さな補助プログラム（`mods/pr-review/lsp/main.go`、標準ライブラリのみ）を初回にビルドするのにも使います。2 回目以降の問い合わせは 1 秒かかりません。`テスト` の画面にも `go` が要ります。ケースを読む小さなプログラム（`mods/pr-review/testcases/main.go`、標準ライブラリのみ）を初回にビルドします
- 任意: `gh stack` 拡張（GitHub のスタックの PR を、その下のまだマージされていない PR とまとめてマージするのに使います）
- 右のペインと下調べにはコーディングエージェント。`claude`（Claude Code）・`codex`（Codex）・`agent`（Cursor）はどちらにも、ほかの Herdr が知っているエージェントは右のペインに使えます。下調べは、Claude Code では既定で Opus を effort high で、Codex と Cursor ではそれぞれの設定のモデルで動きます。リポジトリを広く読むので、1 回で利用枠をかなり使うことがあります（モデルは下で変えられます）
- 任意: Google Chrome、Node.js 22 以上、Mermaid 本体（Markdown のプレビューで Mermaid の図を描くのに使います。なければ図のコードをそのまま出します）。Mermaid は npm から一度だけ取ってきます。図は手元で描き、どこにも送りません:

  ```sh
  d=~/.config/herdr-app/data/pr-review/mermaid; mkdir -p "$d" && cd "$(mktemp -d)" \
    && npm install --no-audit --no-fund mermaid@11 && cp node_modules/mermaid/dist/mermaid.min.js "$d/"
  ```

## キー

| キー | 動き |
|---|---|
| F12 | ハイライトした名前の定義へ |
| Shift+F12 | 参照へ（もう一度で次へ） |
| Ctrl+- / Ctrl+Shift+- | 戻る / 進む |
| Cmd+Shift+C | コードと差分を切り替え |
| Cmd+F / Ctrl+F | 表示中のファイルを検索 |
| ファイルを Cmd+クリック（コード表示） | 右の列に並べて開く |
| Cmd+Enter | 書いているコメントを保存（Enter は改行） |
| Cmd+C | 選んだ文字をコピー（差分・コード・Markdown プレビュー） |
| F7 / Shift+F7（Alt+F5 / Alt+Shift+F5） | ファイルの中の次 / 前の変更 |
| F8 / Shift+F8 | 次 / 前の下調べの指摘（ファイルをまたぐ） |
| Alt+F9 / Alt+Shift+F9 | 次 / 前のコメント |
| Cmd+Shift+J / Cmd+Shift+K | 次 / 前のファイル |
| Cmd+Shift+↓ / Cmd+Shift+↑ | 次 / 前の PR |
| Cmd+Shift+V | ファイルを確認済みにする |
| Cmd+Shift+U | 左右に並べる・1 列 |
| Cmd+Shift+R | 下調べ（もう一度で表示・非表示） |
| Cmd+Shift+O | 情報 |
| Cmd+Shift+S | レビューを送信 |
| Cmd+Shift+B | PR 一覧をレールに畳む・広げる |
| Cmd+R | PR を読み直す |

変更・指摘・コメントの移動は Cursor（VS Code）と同じキーです。ボタンとツールチップにキーが出ます。ファイルのバーの「キー」チップで一覧を見られます。

次のコマンドには、最初はキーがありません。使うときは `keys.json` に書いてください。

| コマンド | 動き |
|---|---|
| `pr-review.next-commit` / `pr-review.prev-commit` | 次 / 前のコミットの差分 |
| `pr-review.since-review` | 前回のレビュー以降の差分（もう一度で PR 全体） |
| `pr-review.ask-lines` | 選んだ行についてエージェントに聞く |

## 自分のタブと質問

`~/.config/herdr-app/data/pr-review/config.json` に書きます（[config.example.json](config.example.json) を参照）。

```json
{
  "tabs": [{ "name": "チーム", "query": "repo:owner/name", "alert": true }],
  "prompts": [{ "label": "セキュリティ", "ask": "この PR のセキュリティ上の問題を探してください。" }],
  "research": { "claude": { "model": "sonnet", "effort": "medium" }, "codex": { "effort": "high" },
    "cursor": { "models": [{ "label": "Grok", "model": "grok-4.7[reasoning_effort=xhigh]" }, { "label": "Gemini", "model": "gemini-4-carbon-high" }] } }
}
```

タブの query は GitHub の検索条件です（`is:pr is:open` が付きます）。`alert` を付けると、そのタブの PR のうち、他人が作った・レビュー待ちで・まだ誰もレビューしていないものを数えて `pr-review.alert` で共有します（ほかの mod のタブバーなどで出すためのものです）。prompts を書くと、最初から入っている 2 つの質問（レビューして・図解して）の代わりになります。`research.<エージェント>` は、そのエージェントが下調べに使うモデルと effort です。`claude`（既定は `opus` と `high`。effort は `low`・`medium`・`high`・`xhigh`・`max` のどれか。`research.model` と `research.effort` もこれまでどおり Claude Code のものとして読みます）、`codex`（既定は `~/.codex/config.toml` のもの。effort は `minimal`〜`xhigh`）、`cursor`（既定は Cursor の CLI で最後に選んだモデル。effort はなく、`grok-4.7[reasoning_effort=xhigh]` のようにモデルに含めます）。`models` に 2 つ以上並べると（モデル名か、短い名前を付けるなら `{ "label", "model" }`）、PR 一覧の下のエージェント名の横に選んでいるモデルが出て、クリックで切り替えられます。下調べと右のペインの両方で使います。書き換えたら `pr-review.config` を実行するか、Herdr を起動し直してください。

## 一覧の絞り込み

絞り込みの欄は、題・番号・リポジトリ・作者で探します。`review:required` / `approved` / `changes`、`is:draft`、`ci:failing` / `passing`、`author:<名前>`、`repo:<名前>` も使えます。

作りの詳細は [RECIPE.md](RECIPE.md)（英語）にあります。

## 貢献とライセンス

issue や PR を歓迎します。手順は [CONTRIBUTING.md](CONTRIBUTING.md)（英語）にあります。ライセンスは [MIT](LICENSE) です。
