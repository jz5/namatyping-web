/**
 * セットリストの一括追加とリロード復元（src/setlistStore.ts・src/core/files.ts）
 */
import { describe, expect, it } from "vitest";
import { collectDirectorySources, sourceFromDirectory, sourceFromFileHandles, sourceFromFiles } from "../src/core/files";
import { extractSavableEntries, restoreSetlistEntries, type SavedSetlistEntry } from "../src/setlistStore";

function fakeFileHandle(name: string, content: string, perm: PermissionState = "granted"): FileSystemFileHandle {
  return {
    kind: "file",
    name,
    getFile: async () => new File([content], name),
    queryPermission: async () => perm,
    requestPermission: async () => perm,
  } as unknown as FileSystemFileHandle;
}

function fakeDirHandle(name: string, entries: FileSystemHandle[], perm: PermissionState = "granted"): FileSystemDirectoryHandle {
  return {
    kind: "directory",
    name,
    values: async function* () {
      for (const e of entries) yield e;
    },
    queryPermission: async () => perm,
    requestPermission: async () => perm,
  } as unknown as FileSystemDirectoryHandle;
}

describe("セットリストの一括追加と復元", () => {
  it("親フォルダとその直下のサブフォルダを名前順に集める", async () => {
    const subB = fakeDirHandle("B曲", [fakeFileHandle("b.lrc", "[00:00:00]b")]);
    const subA = fakeDirHandle("A曲", [fakeFileHandle("a.lrc", "[00:00:00]a")]);
    const root = fakeDirHandle("親フォルダ", [fakeFileHandle("root.lrc", "[00:00:00]r"), subB, subA]);

    const sources = await collectDirectorySources(root);
    expect(sources.map((s) => s.label)).toEqual(["親フォルダ", "A曲", "B曲"]);
    expect(sources[1].names()).toEqual(["a.lrc"]);
    expect(sources[2].dirHandle).toBe(subB);
  });

  it("ハンドルを持つ曲だけを保存対象として取り出す", async () => {
    const dir = fakeDirHandle("曲A", [fakeFileHandle("a.lrc", "")]);
    const dirSource = await sourceFromDirectory(dir);
    const fileHandles = [fakeFileHandle("b.lrc", "")];
    const filesSource = sourceFromFileHandles(fileHandles);
    const plainSource = sourceFromFiles([new File([""], "c.lrc")]);

    const entries = extractSavableEntries([
      { key: 1, title: "A", source: dirSource, file: "a.lrc", level: 3 },
      { key: 2, title: "B", source: filesSource, file: "b.lrc" },
      { key: 3, title: "C", source: plainSource, file: "c.lrc" },
    ]);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ title: "A", file: "a.lrc", level: 3, dir });
    expect(entries[1]).toMatchObject({ title: "B", file: "b.lrc", handles: fileHandles });
  });

  it("保存したハンドルから読み取り許可のある曲だけを復元する（同じフォルダはソースを共有）", async () => {
    const okDir = fakeDirHandle("曲フォルダ", [fakeFileHandle("a.lrc", "[00:00:00]a"), fakeFileHandle("b.lrc", "[00:00:00]b")], "granted");
    const deniedDir = fakeDirHandle("拒否フォルダ", [fakeFileHandle("c.lrc", "")], "denied");
    const okFiles = [fakeFileHandle("d.lrc", "[00:00:00]d", "granted")];

    const saved: SavedSetlistEntry[] = [
      { title: "A", file: "a.lrc", level: 2, dir: okDir },
      { title: "B", file: "b.lrc", level: 4, dir: okDir },
      { title: "C", file: "c.lrc", dir: deniedDir },
      { title: "D", file: "d.lrc", handles: okFiles },
    ];
    const { restored, skipped } = await restoreSetlistEntries(saved);
    expect(skipped).toBe(1);
    expect(restored.map((r) => r.title)).toEqual(["A", "B", "D"]);
    expect(restored[0].source).toBe(restored[1].source);
  });
});
