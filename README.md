# ニコ生タイピング Web 版

[ニコ生タイピング](https://github.com/jz5/namatyping)（Windows 版）をブラウザで動くように移植したものです。視聴者がニコニコ生放送のコメントで歌詞を打ち込み、速さと正確さを競います。

- 公開先：<https://namatyping.pronama.jp/play/>
- 実行環境：Cloudflare Workers（静的ファイルと Worker）

## 使い方

1. 「ニコニコにログイン」でログインする（番組への接続に必要。一人プレイ・テスト・デモはログインなしで使える）
2. 番組 ID（lv…）か番組の URL を入れて「接続」
3. 「開く」で曲のフォルダを選ぶ（または、フォルダかファイル一式を画面にドロップする）
4. 「配信用ウィンドウ」で配信用の画面を別のウィンドウに出し、配信ソフトでそのウィンドウをキャプチャする
5. 「開始」で曲を流し、「終了」でランキングを表示する

曲のデータは Windows 版と同じ形式です（XML、または LRC と同じ名前の .repl.txt・音声・動画・画像）。WMV・WMA はブラウザで再生できないので、MP4・MP3 などに変換してください。

### 配信用ウィンドウ

Windows 版はウィンドウそのものをキャプチャして配信します。Web 版では、配信に映す画面（歌詞・ランキング・ログ）だけを別のウィンドウに出せます。

- 配信用ウィンドウ：画面の大きさ（800×450 など）に合わせたウィンドウ
- 最前面ウィンドウ：常に最前面に表示されるウィンドウ（Chrome・Edge のピクチャー イン ピクチャー）。Windows 版の「最前面に表示」の代わり

どちらも、元のページで曲の読み込みや開始・終了の操作を続けられます。配信用ウィンドウが他のウィンドウに完全に隠れると、ブラウザが描画を止めることがあります。

### Windows 版との違い

利用者向けの説明（使い方・Windows 版との違い・バージョン履歴・ライセンス）は `play/help.html`（<https://namatyping.pronama.jp/play/help>）にタブで分けてまとめています。バージョン履歴は、公開してから書きます。そのあとは、バージョンを上げたら、ヘルプの「バージョン履歴」と `src/core/game.ts` の `APP_VERSION` を合わせて直します。

採点・記録ツール（`play/records.html`、<https://namatyping.pronama.jp/play/records>）は、ブラウザの中に保存した採点結果を、配信ごとの合計などで見るページです。

| 項目 | Windows 版 | Web 版 |
|---|---|---|
| 曲の読み込み | XML・LRC を選ぶ | フォルダを選ぶ、ファイル一式を選ぶ、ドロップする |
| 置換ファイルの生成 | NMeCab（NAIST-jdic）でファイルを保存 | kuromoji.js（IPADIC）でダウンロード。読みが少し違うことがある |
| 最前面に表示 | ウィンドウを最前面に | 最前面ウィンドウ（対応ブラウザのみ） |
| アカウント連携 | 認可コードを貼り付け | ニコニコにログイン |
| 番組の指定 | lv のみ | lv・ch・co・番組 URL |
| 設定の保存先 | user.config | ブラウザ（localStorage） |
| 動作確認のコメント入力 | 実行ファイルと同じフォルダの NamaTyping_TestComments.txt | ファイルを選ぶ |

採点・ランキング・歌詞の読み込みの処理は、Windows 版のコードをそのまま移しています（下の「テスト」を参照）。

## しくみ

ニコ生の HTTP API の一部は CORS に対応していないので、ブラウザから直接呼べません。その部分だけを Worker が代わりに呼びます。

| 処理 | 担当 |
|---|---|
| 番組の WebSocket（`startWatching` → `messageServer`） | ブラウザから直接接続 |
| OAuth API で WebSocket の接続先を取る（`wsendpoint`） | Worker（`/play/api/wsendpoint`） |
| コメントの取得（NDGR メッセージサーバー `mpn.live.nicovideo.jp`） | Worker が中身に触れずに素通し（`/play/api/mpn`）。protobuf の解釈はブラウザ |
| 採点結果の公開（`/play/api/results`・`/play/r/<ID>`） | Worker。KV（`RESULTS`）に 30 日保存。ログインした人だけが公開でき、1 人 1 日 50 回まで。コメントは送らない（歌詞をサーバーに置かないため）。代わりに歌詞の何行目・何語目かと時間を送る |
| ニコニコ OAuth（ログイン・トークン更新） | Worker（`/play/login`・`/oauth`） |

中継（`/play/api/program`・`wsendpoint`・`mpn`）は、ほかのサイトのページから呼ばれたもの（`Sec-Fetch-Site`・`Origin` で見分ける）を断ります。ブラウザ以外からの呼び出しは、これでは防げません。

### ソースの構成

| ファイル | 内容 | Windows 版の対応箇所 |
|---|---|---|
| `src/core/text.ts` | 歌詞・コメントの文字列変換 | ExtensionModule.vb |
| `src/core/lyrics.ts` | XML・LRC・置換ファイルの読み込み、ワイプの時刻 | Model/Lyrics.vb、WipeTextBlock.xaml.vb |
| `src/core/game.ts` | 名前登録・採点・ランキング・ログ | ViewModel/MainViewModel.vb、Model/User.vb |
| `src/core/settings.ts` | 設定と既定値 | My.Settings |
| `src/screen.ts` | 配信用の画面 | ScreenControl.xaml |
| `src/broadcast.ts` | 配信用ウィンドウ | （Web 版で追加） |
| `src/controlPanel.ts` | 操作パネル（画面の操作ボタンを横に常に出す） | （Web 版で追加） |
| `src/icons.ts` | アイコン | Fugue Icons の代わり |
| `src/balloon.ts` | ボタンの説明の吹き出し（title の代わり） | （Web 版で追加） |
| `src/demo.ts` | デモ（デモの曲を作り、ダミーの参加者が打つ） | （Web 版で追加） |
| `src/rankBadge.ts` | 1〜3 位のカップと、前回順位と比べた上がり下がり | （Web 版で追加） |
| `src/confetti.ts` | 紙吹雪 | （Web 版で追加） |
| `src/sounds.ts` | 効果音（差し替え・再生） | （Web 版で追加） |
| `src/synth.ts`・`src/synthWorker.ts` | 効果音の合成（ブラウザでは Worker で作る） | （Web 版で追加） |
| `src/setlist.ts` | セットリストと通しのランキングの欄 | （Web 版で追加） |
| `src/resultsWindow.ts` | 採点結果の表を別ウィンドウに出す | （Web 版で追加） |
| `src/core/songInfo.ts` | 曲を見分けるキー（歌詞の SHA-256）と難易度 | （Web 版で追加） |
| `src/records.ts` | 曲ごとの点数の記録（自己ベスト・最高点）と書き出し・読み込み | （Web 版で追加） |
| `src/plays.ts` | 1 曲ごとの採点結果の保存（自動の保存・ダウンロード）と、配信ごとのまとめ・合計 | （Web 版で追加） |
| `src/recordsTool.ts` | 採点・記録ツール（`play/records.html`） | （Web 版で追加） |
| `src/autoPublish.ts` | 採点結果の自動公開（1 回公開した放送では、曲を終えるたびに公開する） | （Web 版で追加） |
| `src/db.ts` | ブラウザの中の保存場所（IndexedDB。効果音の差し替え・記録・採点結果） | （Web 版で追加） |
| `src/help.ts` | ヘルプ（`play/help.html`）のタブ | （Web 版で追加） |
| `src/qr.ts` | 採点結果の URL の QR コード（qrcode-generator を使う） | （Web 版で追加） |
| `src/fontPicker.ts`・`src/fontNames.ts` | フォントの選択。フォントファイルの name テーブルから日本語の名前を読む | （Web 版で追加） |
| `src/results.ts`・`worker/results.ts` | 採点結果の公開ページと、その保存（KV、30 日で消える） | （Web 版で追加） |
| `src/main.ts` | 操作画面 | ScreenWindow.xaml、ConsoleWindow.xaml、ScoringResultWindow.xaml、LyricWindow.xaml |
| `src/replgen.ts` | 置換ファイルの生成 | ReplacementWordsGenerator.vb |
| `src/nicolive.ts` | コメントの受信 | NamaTyping.NicoVideo |

### OAuth のコールバックの振り分け

コールバック URL は Windows 版と同じ `https://namatyping.pronama.jp/oauth` です。Worker ルートで `/oauth` を受け、`state` で振り分けます。

- `state` が `w` で始まる：Web 版。Worker がトークンを発行し、暗号化した HttpOnly Cookie に入れて `/play/` に戻す
- それ以外（GUID）：Windows 版。そのまま元の認可サーバーに渡す

`/play*` と `/oauth*` 以外のパスは Worker を通らず、元の認可サーバーに届きます。

## 開発

```bash
npm install
npm run dev        # http://localhost:5173/play/（ポートは Vite の既定）
```

ローカルでもコメントの受信は試せます。ログインは、コールバックが本番の URL に戻るため、ローカルでは試せません。

手元の曲データで試すときは `.testdata/` に置くと、開発サーバーの `/play/_test/` で読めます（`.testdata/` はリポジトリに入れません。`public/` に置くと本番に配信されるので置かないこと）。

置換ファイルの生成に使う kuromoji.js の辞書は、`npm run dev`・`npm run build` のときに `public/play/dict/` へ写します。

protobuf の定義は [n-air-app/nicolive-comment-protobuf](https://github.com/n-air-app/nicolive-comment-protobuf)（MIT）の `.proto` を `proto/` に取り込んでいます。更新したら、次のコマンドで `src/gen/` を作り直します。

```bash
npm run gen:proto
```

## テスト

```bash
npm test
```

| テスト | 確かめること |
|---|---|
| `test/core.test.ts` | 歌詞の解析・採点・ランキング |
| `test/vbref.test.ts` | Windows 版との突き合わせ（下を参照） |
| `test/results.test.ts` | 採点結果の公開（Worker） |
| `test/relay.test.ts` | 中継が、ほかのサイトのページからの呼び出しを断ること（Worker） |
| `test/resultsPage.test.ts` | 参加者が見る採点結果のページ |
| `test/controlPanel.test.ts` | 操作パネル |
| `test/screen.test.ts` | 配信用の画面・アイコン・フォントの指定 |
| `test/balloon.test.ts` | ボタンの説明の吹き出し |
| `test/rankBadge.test.ts` | カップと順位の上がり下がり |
| `test/effects.test.ts` | 紙吹雪と効果音 |
| `test/setlist.test.ts` | セットリストの並び |
| `test/autoPublish.test.ts` | 採点結果の自動公開のオン・オフと、送る中身の預かり |
| `test/plays.test.ts` | 採点結果の保存（配信ごとのまとめ・何曲かの合計・ファイル） |
| `test/lyricsMedia.test.ts` | XML が指す動画・音声がないときに、同じ名前のものを使うこと |
| `test/songInfo.test.ts` | 曲を見分けるキーと難易度 |
| `test/settings.test.ts` | 設定の保存と読み込み |
| `test/demo.test.ts` | デモの曲の読み込みと、ダミーの参加者でランキングまで進むこと |
| `test/player.test.ts` | 画面を別のウィンドウへ移すときに、再生位置を保つこと |
| `test/files.test.ts` | 曲のファイルの読み込み元（再読み込みで編集後の内容を読む） |
| `test/qr.test.ts` | QR コード |
| `test/fontPicker.test.ts` | フォントの名前の読み取り（テスト用のフォントファイルを `test/fontData.ts` で作る）とフォントの選択 |

画面まわりのテストは jsdom で動かします。GitHub Actions（`.github/workflows/test.yml`）で、プッシュとプルリクエストのたびにテストとビルドを行います。

`test/vbref.test.ts` は Windows 版との突き合わせです。Windows 版の採点処理（MainViewModel.vb など）をそのまま .NET で動かすハーネスに同じコメントの並びを流し、歌詞の解析結果・ログ・得点・採点結果・順位が一致するかを確かめます。ハーネスの出力のある場所を `VBREF_DIR` で指定したときだけ動きます。

## デプロイ

```bash
npx wrangler secret put NICO_CLIENT_SECRET   # 初回だけ。ニコニコ OAuth のクライアントシークレット
npm run deploy
```

`wrangler.jsonc` のルート（`namatyping.pronama.jp`）・OAuth のクライアント ID・KV の ID は、公開先のものです。自分の環境で動かすときは、ニコニコの OAuth クライアント（コールバック URL を自分の `/oauth` にしたもの）と KV を用意して書き換えてください。

## ライセンス

[Microsoft Public License（Ms-PL）](LICENSE)。Windows 版（[jz5/namatyping](https://github.com/jz5/namatyping)、Ms-PL）のソースコードをもとにしています。

`proto/` は [n-air-app/nicolive-comment-protobuf](https://github.com/n-air-app/nicolive-comment-protobuf) の MIT ライセンス（`proto/LICENSE`）です。使っているライブラリと辞書（kuromoji.js・IPADIC・qrcode-generator・protobuf-es など）の著作権表示とライセンスは、ヘルプの「ライセンス」タブ（`play/help.html`）に載せています。
