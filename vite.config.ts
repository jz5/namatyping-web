import { createReadStream, existsSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

/**
 * 開発時だけ /play/_test/ で .testdata/ のファイルを返す（手元の曲データでの動作確認用）。
 * public/ に置くと本番に配信されてしまうので、ここから返す。.testdata/ はリポジトリに入れない。
 */
function testData(): Plugin {
  const root = join(import.meta.dirname, ".testdata");
  return {
    name: "namatyping-test-data",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/play/_test/", (req, res, next) => {
        const rel = normalize(decodeURIComponent((req.url ?? "").split("?")[0])).replace(/^([/\\])+/, "");
        const file = join(root, rel);
        if (!file.startsWith(root + "/") || !existsSync(file) || !statSync(file).isFile()) return next();
        createReadStream(file).pipe(res);
      });
    },
  };
}

// Web 版は https://namatyping.pronama.jp/play/ に置く。
// 静的ファイルも play/ の下に出力して、Worker ルート namatyping.pronama.jp/play* だけで配信できるようにする。
export default defineConfig({
  plugins: [testData(), cloudflare()],
  build: {
    assetsDir: "play/assets",
  },
  // 入力のページはブラウザ向けのビルドだけに指定する（Worker のビルドに渡すと Cloudflare のプラグインが失敗する）
  environments: {
    client: {
      build: { rollupOptions: { input: { index: "play/index.html", help: "play/help.html", results: "play/results.html", records: "play/records.html" } } },
    },
  },
});
