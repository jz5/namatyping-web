/**
 * デモ（src/demo.ts）。ふだんの読み込みと採点を通して、ランキングまで進むこと
 */
import { describe, expect, it } from "vitest";
import { Game, Rating, type Player } from "../src/core/game";
import { sourceFromFiles } from "../src/core/files";
import { findCandidates, loadLyrics } from "../src/core/lyrics";
import { DEMO_LABEL, DEMO_TITLE, demoAudio, demoBots, demoFiles, DemoRun } from "../src/demo";

/** 決まった順に値を返す乱数（毎回同じ結果にする） */
function seeded(seed = 1): () => number {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

class FakePlayer implements Player {
  position = 0;
  hasAudio = true;
  duration = 30;
  play() {}
  pause() {}
  seek(s: number) {
    this.position = s;
  }
}

async function loadDemo() {
  const source = sourceFromFiles(demoFiles(), DEMO_LABEL);
  const [name] = await findCandidates(source);
  const { lyrics, message } = await loadLyrics(source, name);
  return { lyrics: lyrics!, message, name };
}

describe("デモの曲", () => {
  it("ふだんの読み込みで読める（歌詞・置換ファイル・音声）", async () => {
    const { lyrics, message, name } = await loadDemo();
    expect(name).toBe(`${DEMO_TITLE}.lrc`);
    expect(message).toBeUndefined();
    expect(lyrics.title).toBe(DEMO_TITLE);
    expect(lyrics.source.label).toBe(DEMO_LABEL);
    expect(lyrics.wipeEnabled).toBe(true);
    expect(lyrics.lines.length).toBe(5);
    // 漢字・英語は置換ファイルで読みになる
    expect(lyrics.lines[1].yomi).toEqual(["がめんの", "かしを", "おいかけて"]);
    expect(lyrics.lines[2].yomi).toEqual(["ぐれいと", "ぐっど", "てんすうあっぷ"]);
  });

  it("音声は WAV（RIFF）で、長さどおりのデータがある", () => {
    const buf = demoAudio(2, 8000);
    const v = new DataView(buf);
    expect(String.fromCharCode(...new Uint8Array(buf, 0, 4))).toBe("RIFF");
    expect(v.getUint32(40, true)).toBe(16000);
  });
});

describe("ダミーの参加者", () => {
  it("人数分の名前を作る。足りなければ番号を付ける", () => {
    const bots = demoBots(20);
    expect(new Set(bots.map((b) => b.name)).size).toBe(20);
    expect(new Set(bots.map((b) => b.id)).size).toBe(20);
    expect(bots[0].great).toBeGreaterThan(bots[19].great);
  });

  it("歌詞に合わせて打ち、終わるとランキングに全員が並ぶ", async () => {
    const { lyrics } = await loadDemo();
    let now = 0;
    const game = new Game(undefined, () => now);
    const player = new FakePlayer();
    game.player = player;
    game.load(lyrics);
    const run = new DemoRun(game, 8, seeded(7));
    run.start();
    game.play();

    let done = false;
    for (let t = 0; t < 40 && !done; t += 0.1) {
      player.position = t;
      now = t * 1000;
      game.tick();
      done = run.tick(t);
    }
    expect(done).toBe(true);
    game.stop();
    // ランキングを 1 人ずつ出し終えるまで進める
    for (let i = 0; i < 100 && game.rankingInProgress; i++) {
      now += 500;
      game.tick();
    }
    expect(game.rankingInProgress).toBe(false);
    expect(game.rankedUsers.map((u) => u.name).sort()).toEqual(run.bots.map((b) => b.name).sort());
    // いちばん上手な参加者は 1 位で、点数がある
    const top = game.rankedUsers.find((u) => u.rank === 1)!;
    expect(top.score).toBeGreaterThan(0);
    // 判定の履歴に、いろいろな判定が出る
    const ratings = new Set(game.rankedUsers.flatMap((u) => u.scoringResults.map((r) => r.rating)));
    expect(ratings).toEqual(new Set([Rating.Great, Rating.Good, Rating.Skip, Rating.None]));
  });
});
