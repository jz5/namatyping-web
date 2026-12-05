// kuromoji の辞書を public/play/dict/ に写す（置換ファイルの生成で使う。リポジトリには入れない）
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";

const from = "node_modules/@patdx/kuromoji/dict";
const to = "public/play/dict";
if (!existsSync(from)) throw new Error(`${from} がありません。npm install を実行してください`);
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from)) if (f.endsWith(".dat.gz")) cpSync(`${from}/${f}`, `${to}/${f}`);
