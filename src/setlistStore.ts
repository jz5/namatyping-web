/**
 * セットリストの保存と復元（Web 版で追加）
 *
 * Chrome・Edge の File System Access API のハンドル（FileSystemDirectoryHandle / FileSystemFileHandle）は
 * IndexedDB にそのまま保存できる。ページを読み込み直しても、保存したハンドルに読み取り許可をもらうだけで
 * 前回のセットリストを復元できる。
 */
import { sourceFromDirectory, sourceFromFileHandles, type FileSource } from "./core/files";
import { run } from "./db";
import type { SetlistItem } from "./setlist";

export interface SavedSetlistEntry {
  title: string;
  file: string;
  level?: number;
  dir?: FileSystemDirectoryHandle;
  /** フォルダからまとめて追加したサブフォルダの曲：選んだ親フォルダと、サブフォルダの名前（dir より先に使う） */
  parent?: FileSystemDirectoryHandle;
  subdir?: string;
  handles?: FileSystemFileHandle[];
}

export interface SetlistStore {
  load(): Promise<SavedSetlistEntry[]>;
  save(entries: SavedSetlistEntry[]): Promise<void>;
  clear(): Promise<void>;
}

const KEY = "current";

export function indexedDbSetlist(): SetlistStore {
  return {
    load: async () => (await run<SavedSetlistEntry[] | undefined>("setlist", "readonly", (s) => s.get(KEY))) ?? [],
    save: (entries) => run("setlist", "readwrite", (s) => s.put(entries, KEY)),
    clear: () => run("setlist", "readwrite", (s) => s.delete(KEY)),
  };
}

/** ハンドルを持つ曲だけを保存用の形にする（デモや通常の File 入力はリロード後に読めないので省く） */
export function extractSavableEntries(items: readonly SetlistItem[]): SavedSetlistEntry[] {
  const out: SavedSetlistEntry[] = [];
  for (const item of items) {
    if (item.source.parentHandle && item.source.subdir !== undefined) {
      out.push({ title: item.title, file: item.file, level: item.level, dir: item.source.dirHandle, parent: item.source.parentHandle, subdir: item.source.subdir });
    } else if (item.source.dirHandle) {
      out.push({ title: item.title, file: item.file, level: item.level, dir: item.source.dirHandle });
    } else if (item.source.fileHandles && item.source.fileHandles.length > 0) {
      out.push({ title: item.title, file: item.file, level: item.level, handles: item.source.fileHandles });
    }
  }
  return out;
}

type PermissionHandle = FileSystemHandle & {
  queryPermission?(desc: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(desc: { mode: "read" }): Promise<PermissionState>;
};

async function ensureReadable(handle: PermissionHandle): Promise<boolean> {
  try {
    if (handle.queryPermission && (await handle.queryPermission({ mode: "read" })) === "granted") return true;
    if (handle.requestPermission) return (await handle.requestPermission({ mode: "read" })) === "granted";
    return true;
  } catch {
    return false;
  }
}

export interface RestoredEntry {
  title: string;
  source: FileSource;
  file: string;
  level?: number;
}

/**
 * 保存したハンドルから読み取り許可を確認し、復元できた曲のリストを返す。
 * ユーザー操作（ボタンのクリック）の中で呼ぶこと（requestPermission のため）。
 */
export async function restoreSetlistEntries(
  entries: readonly SavedSetlistEntry[],
): Promise<{ restored: RestoredEntry[]; skipped: number }> {
  const restored: RestoredEntry[] = [];
  let skipped = 0;
  // 許可の結果はハンドルごとに 1 回だけ聞く（断られたフォルダを曲の数だけ聞き直さない）
  const permission = new Map<FileSystemHandle, Promise<boolean>>();
  const readable = (h: FileSystemHandle) => {
    let p = permission.get(h);
    if (!p) {
      p = ensureReadable(h as PermissionHandle);
      permission.set(h, p);
    }
    return p;
  };
  // 同じフォルダの曲は 1 つの FileSource を共有する（読めなかったフォルダは null を覚えておく）
  const dirSources = new Map<FileSystemDirectoryHandle, Promise<FileSource | null>>();
  const subSources = new Map<FileSystemDirectoryHandle, Map<string, Promise<FileSource | null>>>();
  const fromDir = (dir: FileSystemDirectoryHandle) => {
    let p = dirSources.get(dir);
    if (!p) {
      p = readable(dir).then((ok) => (ok ? sourceFromDirectory(dir).catch(() => null) : null));
      dirSources.set(dir, p);
    }
    return p;
  };
  const fromSubdir = (parent: FileSystemDirectoryHandle, name: string) => {
    let byName = subSources.get(parent);
    if (!byName) subSources.set(parent, (byName = new Map()));
    let p = byName.get(name);
    if (!p) {
      p = readable(parent).then(async (ok): Promise<FileSource | null> => {
        if (!ok) return null;
        try {
          // 親フォルダの許可で、中のサブフォルダも読める
          const sub = await parent.getDirectoryHandle(name);
          return { ...(await sourceFromDirectory(sub)), parentHandle: parent, subdir: name };
        } catch {
          return null; // 移動・削除されたフォルダ
        }
      });
      byName.set(name, p);
    }
    return p;
  };

  for (const e of entries) {
    let source: FileSource | null = null;
    if (e.parent && e.subdir !== undefined) {
      source = await fromSubdir(e.parent, e.subdir);
    } else if (e.dir) {
      source = await fromDir(e.dir);
    } else if (e.handles && e.handles.length > 0) {
      let ok = true;
      for (const h of e.handles) {
        if (!(await readable(h))) {
          ok = false;
          break;
        }
      }
      if (ok) source = sourceFromFileHandles(e.handles);
    }
    if (source) restored.push({ title: e.title, source, file: e.file, level: e.level });
    else skipped++;
  }
  return { restored, skipped };
}
