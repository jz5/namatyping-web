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
    if (item.source.dirHandle) {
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
  // 同じフォルダの曲は 1 つの FileSource を共有する
  const dirSources = new Map<FileSystemDirectoryHandle, FileSource>();

  for (const e of entries) {
    if (e.dir) {
      let source = dirSources.get(e.dir);
      if (!source) {
        if (!(await ensureReadable(e.dir as PermissionHandle))) {
          skipped++;
          continue;
        }
        try {
          source = await sourceFromDirectory(e.dir);
          dirSources.set(e.dir, source);
        } catch {
          skipped++;
          continue;
        }
      }
      restored.push({ title: e.title, source, file: e.file, level: e.level });
    } else if (e.handles && e.handles.length > 0) {
      let ok = true;
      for (const h of e.handles) {
        if (!(await ensureReadable(h as PermissionHandle))) {
          ok = false;
          break;
        }
      }
      if (!ok) {
        skipped++;
        continue;
      }
      restored.push({ title: e.title, source: sourceFromFileHandles(e.handles), file: e.file, level: e.level });
    } else {
      skipped++;
    }
  }
  return { restored, skipped };
}
