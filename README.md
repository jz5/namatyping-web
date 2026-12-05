# ニコ生タイピング Web 版（試作）

[ニコ生タイピング](https://github.com/jz5/namatyping)（Windows 版）をブラウザで動かすための試作です。いまはニコ生のコメントを受信するところまでできています。

- 公開先：<https://namatyping.pronama.jp/play/>
- 実行環境：Cloudflare Workers（静的ファイルと Worker）

## しくみ

ニコ生の HTTP API の一部は CORS に対応していないので、ブラウザから直接呼べません。その部分だけを Worker が代わりに呼びます。

| 処理 | 担当 |
|---|---|
| 番組の WebSocket（`startWatching` → `messageServer`） | ブラウザから直接接続 |
| OAuth API で WebSocket の接続先を取る（`wsendpoint`） | Worker（`/play/api/wsendpoint`） |
| コメントの取得（NDGR メッセージサーバー `mpn.live.nicovideo.jp`） | Worker が中身に触れずに素通し（`/play/api/mpn`）。protobuf の解釈はブラウザ |
| ニコニコ OAuth（ログイン・トークン更新） | Worker（`/play/login`・`/oauth`） |

### OAuth のコールバックの振り分け

コールバック URL は Windows 版と同じ `https://namatyping.pronama.jp/oauth` です。Worker ルートで `/oauth` を受け、`state` で振り分けます。

- `state` が `w` で始まる：Web 版。Worker がトークンを発行し、暗号化した HttpOnly Cookie に入れて `/play/` に戻す
- それ以外（GUID）：Windows 版。そのまま元の認可サーバーに渡す

`/play*` と `/oauth*` 以外のパスは Worker を通らず、元の認可サーバーに届きます。

## 開発

```bash
npm install
npm run dev        # http://localhost:5173/play/
```

ローカルでもコメントの受信は試せます。ログインは、コールバックが本番の URL に戻るため、ローカルでは試せません。

protobuf の定義は [n-air-app/nicolive-comment-protobuf](https://github.com/n-air-app/nicolive-comment-protobuf)（MIT）の `.proto` を `proto/` に取り込んでいます。更新したら、次のコマンドで `src/gen/` を作り直します。

```bash
npm run gen:proto
```

## デプロイ

```bash
npx wrangler secret put NICO_CLIENT_SECRET   # 初回だけ。ニコニコ OAuth のクライアントシークレット
npm run deploy
```
