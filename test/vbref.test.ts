// @vitest-environment jsdom
/**
 * Windows 版（VB）の採点処理との突き合わせ。
 * VBREF_DIR に参照用ハーネス（Windows 版のコードをそのまま .NET で動かすもの）の出力があるときだけ動く。
 *   VBREF_DIR/cases/*.json … { lyricsPath, scenario, expected }
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Game, Rating, type Player } from "../src/core/game";
import { loadLyrics } from "../src/core/lyrics";
import { sourceFromFiles } from "../src/core/files";

const dir = process.env.VBREF_DIR;
const cases = dir && existsSync(join(dir, "cases")) ? readdirSync(join(dir, "cases")).filter((f) => f.endsWith(".json")) : [];

function fileFrom(path: string): File {
  return new File([readFileSync(path)], basename(path));
}

describe.skipIf(cases.length === 0)("Windows 版との突き合わせ", () => {
  for (const name of cases) {
    it(name, async () => {
      const c = JSON.parse(readFileSync(join(dir!, "cases", name), "utf-8"));
      const folder = dirname(c.lyricsPath);
      const files = readdirSync(folder).map((f) => fileFrom(join(folder, f)));
      const { lyrics, message } = await loadLyrics(sourceFromFiles(files), basename(c.lyricsPath));
      const exp = c.expected;
      expect(!!lyrics).toBe(exp.ok);
      if (!lyrics) return;
      expect(message ?? null).toBe(exp.err);
      expect(lyrics.title).toBe(exp.Title);
      expect(lyrics.offset).toBe(exp.Offset);
      expect(lyrics.speed).toBe(exp.Speed);
      expect(lyrics.wipeEnabled).toBe(exp.WipeEnabled);
      expect(lyrics.replacementWords.map(([k, v]) => [k, v])).toEqual(exp.Replacement);
      expect(
        lyrics.lines.map((l) => ({ TextWithTimeTag: l.textWithTimeTag, TimePosition: l.timePosition, Text: l.text, Words: l.words, Yomi: l.yomi })),
      ).toEqual(exp.Lines);

      let clock = 1;
      const game = new Game(undefined, () => clock++);
      game.updateSettings({ showNameEntryMessages: true, showPointMessages: true, showFilteredMessages: true });
      const player: Player = { hasAudio: false, position: 0, duration: 0, play() {}, pause() {}, seek() {} };
      game.player = player;
      game.load(lyrics);
      const rankings: unknown[] = [];
      let no = 0;
      for (const line of c.scenario as string[]) {
        const p = line.split(" ");
        if (p[0] === "play") game.play();
        else if (p[0] === "show") (game as unknown as { lyricsIndex: number }).lyricsIndex = Number(p[1]);
        else if (p[0] === "c") {
          no++;
          game.receiveComment({ no, userId: p[1], source: Number(p[2]), content: p.slice(3).join(" ") });
        } else if (p[0] === "stop") {
          game.playing = false;
          game.showRanking();
          const queue = (game as unknown as { rankingQueue: import("../src/core/game").User[] }).rankingQueue;
          rankings.push({
            ranking: queue.map((u) => ({ Id: u.id, Name: u.name, Rank: u.rank, Score: u.score, TotalScore: u.totalScore, RawScore: u.rawScore })),
          });
        }
      }
      // Web 版は、コメントでないお知らせに「0: 」を付けない
      expect(game.messages).toEqual((exp.Messages as string[]).map((m) => m.replace(/^0: /, "")));
      const users = [...game.members.values()].map((u) => ({
        Id: u.id,
        Name: u.name,
        RawScore: u.rawScore,
        LyricsIndex: u.lyricsIndex,
        LyricsSubIndex: u.lyricsSubIndex,
        SettingFlags: u.settingFlags,
        Results: u.scoringResults.map((r) => ({
          Rating: r.rating,
          Text: r.text ?? null,
          // Skip と None の位置は Web 版で足したもの。VB 版には無いので比べない
          LineIndex: r.rating === Rating.Great || r.rating === Rating.Good ? r.lineIndex : 0,
          WordIndex: r.rating === Rating.Great || r.rating === Rating.Good ? r.wordIndex : 0,
          CommentNo: r.commentNo ?? 0,
        })),
      }));
      expect(users).toEqual(exp.Users);
      expect(rankings).toEqual(exp.Rankings);
    });
  }
});
