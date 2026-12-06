/**
 * 曲のファイル（XML・歌詞・置換ファイル・音声・動画・画像）の読み込み元
 *
 * Windows 版は選んだファイルと同じフォルダからほかのファイルを探す。ブラウザでは
 *   - フォルダを選ぶ・ファイルをまとめて選ぶ・ドロップする
 * のどれかで、同じフォルダのファイル一式を受け取る。
 * Chrome・Edge（File System Access API）では、どの方法でもファイルのハンドルを受け取り、読むたびに開き直す。
 * そのため、歌詞の「再読み込み」で編集後の内容を読める（Windows 版と同じ）。
 * ほかのブラウザでは File を受け取るので、選んだあとの編集は読めない。
 */

export interface FileSource {
  /** 表示用の名前（フォルダ名など） */
  readonly label: string;
  /** フォルダ直下のファイル名 */
  names(): string[];
  /** 相対パス（/ または \ 区切り。大文字小文字は区別しない）でファイルを得る。なければ null */
  get(path: string): Promise<File | null>;
  /** リロード後の復元に使うハンドル（File System Access API のときだけ） */
  readonly dirHandle?: FileSystemDirectoryHandle;
  readonly fileHandles?: FileSystemFileHandle[];
  /**
   * フォルダからまとめて追加したサブフォルダのとき、選んだ親フォルダとサブフォルダの名前。
   * 復元では親フォルダに 1 回だけ許可をもらい、名前でたどる（サブフォルダごとに許可を聞かないため）
   */
  readonly parentHandle?: FileSystemDirectoryHandle;
  readonly subdir?: string;
}

const norm = (p: string) =>
  p
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .toLowerCase();

/** ファイルの一覧から作る（webkitRelativePath があれば、いちばん浅いフォルダを直下とみなす） */
export function sourceFromFiles(files: File[], label = ""): FileSource {
  const map = new Map<string, File>();
  const rel = (f: File) => {
    const p = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    // 「選んだフォルダ名/...」の先頭を落とす
    return p.includes("/") ? p.slice(p.indexOf("/") + 1) : p;
  };
  for (const f of files) map.set(norm(rel(f)), f);
  return {
    label,
    names: () => [...files].map(rel).filter((p) => !p.includes("/")),
    get: async (path) => map.get(norm(path)) ?? null,
  };
}

/** ファイルのハンドルの一覧から作る（まとめて選んだ・ドロップしたファイル）。毎回ファイルを開き直すので、編集後の内容を読める */
export function sourceFromFileHandles(handles: FileSystemFileHandle[], label = ""): FileSource {
  const map = new Map(handles.map((h) => [h.name.toLowerCase(), h]));
  return {
    label,
    fileHandles: [...handles],
    names: () => handles.map((h) => h.name),
    get: async (path) => {
      const h = map.get(norm(path));
      if (!h) return null;
      try {
        return await h.getFile();
      } catch {
        return null;
      }
    },
  };
}

/** フォルダのハンドルから作る。毎回ファイルを開き直すので、編集後の内容を読める */
export async function sourceFromDirectory(dir: FileSystemDirectoryHandle): Promise<FileSource> {
  const entries = new Map<string, FileSystemHandle>();
  for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    entries.set(h.name.toLowerCase(), h);
  }
  const names = [...entries.values()].filter((h) => h.kind === "file").map((h) => h.name);

  async function find(d: FileSystemDirectoryHandle, parts: string[]): Promise<File | null> {
    const [head, ...rest] = parts;
    if (head === undefined) return null;
    for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (h.name.toLowerCase() !== head) continue;
      if (rest.length === 0) return h.kind === "file" ? (h as FileSystemFileHandle).getFile() : null;
      if (h.kind === "directory") return find(h as FileSystemDirectoryHandle, rest);
    }
    return null;
  }

  return {
    label: dir.name,
    dirHandle: dir,
    names: () => names,
    get: async (path) => {
      const parts = norm(path)
        .split("/")
        .filter((p) => p !== "" && p !== ".");
      if (parts.includes("..")) return null;
      try {
        return await find(dir, parts);
      } catch {
        return null;
      }
    },
  };
}

/**
 * 選んだ親フォルダとその直下のサブフォルダから、FileSource をまとめて作る（セットリストの一括追加用）。
 * サブフォルダは名前順に並べる。
 */
export async function collectDirectorySources(dir: FileSystemDirectoryHandle): Promise<FileSource[]> {
  const sources: FileSource[] = [await sourceFromDirectory(dir)];
  const subdirs: FileSystemDirectoryHandle[] = [];
  for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (h.kind === "directory") subdirs.push(h as FileSystemDirectoryHandle);
  }
  subdirs.sort((a, b) => a.name.localeCompare(b.name, "ja"));
  for (const sub of subdirs) {
    try {
      sources.push({ ...(await sourceFromDirectory(sub)), parentHandle: dir, subdir: sub.name });
    } catch {
      // 読めないフォルダは飛ばす
    }
  }
  return sources;
}

/**
 * テキストファイルを文字列にする。
 * encoding の指定がなければ、UTF-8 として正しく読めれば UTF-8、読めなければ Shift_JIS とみなす
 * （Windows 版は文字コード判定で Shift_JIS か UTF-8 を選ぶ）。
 * 返り値の encoding は判定した（または指定された）文字コード。
 */
export async function readText(file: File, encoding?: string): Promise<{ text: string; encoding: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (encoding) {
    return { text: new TextDecoder(encoding).decode(bytes), encoding };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("shift_jis").decode(bytes), encoding: "shift_jis" };
  }
}

/** XML を読む。宣言の encoding に従い、なければ UTF-8 */
export async function readXml(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 200));
  const declared = /^\s*<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/.exec(head)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(declared ?? "utf-8");
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(bytes);
}

/** 文字コード名が TextDecoder で使えるか */
export function isSupportedEncoding(name: string): boolean {
  try {
    new TextDecoder(name);
    return true;
  } catch {
    return false;
  }
}

export const extensionOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};

export const baseNameOf = (name: string) => {
  const file = name.replace(/\\/g, "/").split("/").pop() ?? name;
  const i = file.lastIndexOf(".");
  return i <= 0 ? file : file.slice(0, i);
};
