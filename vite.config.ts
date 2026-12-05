import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// Web 版は https://namatyping.pronama.jp/play/ に置く。
// 静的ファイルも play/ の下に出力して、Worker ルート namatyping.pronama.jp/play* だけで配信できるようにする。
export default defineConfig({
  plugins: [cloudflare()],
  build: {
    assetsDir: "play/assets",
    rollupOptions: { input: "play/index.html" },
  },
});
