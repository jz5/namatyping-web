/**
 * 歌詞の読み込み・採点の単体テスト（自作のデータを使う）
 * Windows 版との細かな一致は vbref.test.ts（参照用ハーネスの出力があるときだけ動く）で確かめている。
 */
import { describe, expect, it } from "vitest";
import { APP_TITLE, APP_VERSION, ChatSource, Game, Rating, rankingSteps, type Player, type User } from "../src/core/game";
import { parseLrc, parseReplacementWords, wipeChars, type Lyrics } from "../src/core/lyrics";
import { LIMITS, parseSize } from "../src/core/settings";
import { formatTime, roundHalfEven, toHiragana, toLyricsWords } from "../src/core/text";

const LRC = `[00:01:00]Hello[00:01:50] World's[00:02:00] ＡＢＣ１２３[00:03:00]
[00:03:00]カタカナ[00:03:50]　ひらがな[00:04:00]　漢字[00:05:00]テスト
[00:05:00]時間[00:04:00]が[00:06:00]戻る[00:07:00]
ignored line
[00:08:00]最後の行[00:09:00]`;
const REPL = "漢字,かんじ\n時間,じかん\n戻る,もどる\n最後,さいご\n行,ぎょう\n漢字,ちがう\nnoComma\na b,ignored\n";

describe("文字列の変換", () => {
  it("英数字を半角大文字にし、記号を空白か削除にする", () => {
    expect(toLyricsWords("ａｂＣ１ don't!?", false)).toBe("ABC1 DONT  ");
    expect(toLyricsWords("ａｂＣ１ don't!?", true)).toBe("ABC1 DONT");
  });
  it("置換してからカタカナをひらがなにする", () => {
    expect(toHiragana("漢字カタカナ", [["漢字", "かんじ"]])).toBe("かんじかたかな");
  });
  it("偶数丸め", () => {
    expect([0.5, 1.5, 2.5, 2.6].map(roundHalfEven)).toEqual([0, 2, 2, 3]);
  });
  it("時間の表示", () => {
    expect(formatTime(75.9)).toBe("01:15");
  });
  it("画面の大きさ", () => {
    expect(parseSize("1280×720")).toEqual({ width: 1280, height: 720 });
    expect(parseSize("100x100")).toEqual({ width: 640, height: 360 });
    expect(parseSize("abc")).toBeNull();
  });
});

describe("歌詞の読み込み", () => {
  const table = parseReplacementWords(REPL);
  const parsed = parseLrc(LRC, table)!;

  it("置換表は最初のものを使い、長い順に並べる", () => {
    expect(table.map(([k]) => k)).toEqual(["漢字", "時間", "戻る", "最後", "行"]);
    expect(table[0][1]).toBe("かんじ");
  });
  it("タイムタグで始まる行だけを読み、ワイプ対応を判定する", () => {
    expect(parsed.lines).toHaveLength(4);
    expect(parsed.wipeEnabled).toBe(true);
  });
  it("単語と読み", () => {
    expect(parsed.lines[0].words).toEqual(["HELLO", "WORLDS", "ABC123"]);
    expect(parsed.lines[1].words).toEqual(["カタカナ", "ひらがな", "漢字テスト"]);
    expect(parsed.lines[1].yomi).toEqual(["かたかな", "ひらがな", "かんじてすと"]);
  });
  it("逆戻りするタイムタグを除き、警告を出す", () => {
    expect(parsed.lines[2].textWithTimeTag).toBe("[00:05:00]時間が[00:06:00]戻る[00:07:00]");
    expect(parsed.warning).toContain("[00:04:00]");
  });
  it("行末のタイムタグを補う", () => {
    expect(parsed.lines[1].textWithTimeTag.endsWith("テスト[00:05:00]")).toBe(true);
  });
  it("ワイプの時刻を文字幅の比で割り振る", () => {
    const chars = wipeChars("[00:01:00]ab[00:02:00][00:03:00]c[00:04:00]", (c) => (c === "a" ? 1 : 3));
    expect(chars.map((c) => [c.char, c.start, c.end])).toEqual([
      ["a", 1, 1.25],
      ["b", 1.25, 2],
      ["c", 3, 4],
    ]);
  });
});

describe("採点とランキング", () => {
  function setup() {
    const table = parseReplacementWords(REPL);
    const parsed = parseLrc(LRC, table)!;
    const lyrics = { title: "t", offset: 0, speed: 1, wipeEnabled: true, lines: parsed.lines, replacementWords: table } as Lyrics;
    let now = 1;
    const player: Player & { position: number } = { hasAudio: true, position: 0, duration: 100, play() {}, pause() {}, seek() {} };
    const game = new Game(undefined, () => now++);
    game.player = player;
    game.load(lyrics);
    game.updateSettings({ showPointMessages: true, showNameEntryMessages: true });
    return { game, player };
  }

  it("表示した行だけを採点し、Great は 3 点・Good は 2 点（読みの文字数あたり）", () => {
    const { game, player } = setup();
    game.play();
    player.position = 3.5;
    game.tick();
    expect(game.recentLyrics.map((l) => l.line.words[0])).toEqual(["HELLO", "カタカナ"]);
    game.receiveComment({ no: 1, userId: "a", content: "@あい", source: ChatSource.General });
    game.receiveComment({ no: 2, userId: "a", content: "hello worlds", source: ChatSource.General });
    game.receiveComment({ no: 3, userId: "a", content: "abc123かたかな", source: ChatSource.General });
    const user = game.members.get("a")!;
    // HELLO 5×3 + WORLDS 6×3 + ABC123 6×3 + かたかな 4×2
    expect(user.rawScore).toBe(15 + 18 + 18 + 8);
    // 再生中は名前の登録コメントも採点にかけられる（Windows 版と同じ。一致しないので None）
    expect(user.scoringResults.map((r) => r.rating)).toEqual([Rating.None, Rating.Great, Rating.Great, Rating.Great, Rating.Good]);
    expect(game.messages).toContain("3: Good! あい かたかな");
  });

  it("上位 3 人は、最後の歌詞の設定した割合だけ手前から隠す（Web 版で追加）", () => {
    const { game, player } = setup();
    const last = Math.max(...game.lyrics!.lines.map((l) => l.timePosition));
    game.updateSettings({ liveTopHideRatio: 0.2 });
    player.position = last * 0.79;
    expect(game.liveTopVisible).toBe(true);
    player.position = last * 0.81;
    expect(game.liveTopVisible).toBe(false);
    game.updateSettings({ liveTopHideRatio: 0 });
    expect(game.liveTopVisible).toBe(true);
  });

  it("コメントでないお知らせ（アプリ名とバージョン）には番号を付けない（Web 版で変更）", () => {
    const { game } = setup();
    game.showVersionInformation();
    game.showVersionInformation(); // 続けては出さない
    expect(game.messages).toEqual([`${APP_TITLE} ${APP_VERSION}`]);
    game.receiveComment({ no: 5, userId: "a", content: "@たろう", source: ChatSource.General });
    expect(game.messages.at(-1)).toMatch(/^5: /);
  });

  it("歌詞の行数を変えると、次の行を待たずに合わせる（Web 版で追加）", () => {
    const { game, player } = setup();
    game.play();
    player.position = 3.5;
    game.tick();
    const words = () => game.recentLyrics.map((l) => l.line.words[0]);
    expect(words()).toEqual(["HELLO", "カタカナ"]);
    let lyricsEvents = 0;
    game.on("lyrics", () => lyricsEvents++);
    game.updateSettings({ recentLyricLineCount: 1 });
    expect(words()).toEqual(["カタカナ"]);
    // 増やすと、出し終えた行をさかのぼって足す（まだ出ていない行は足さない）
    game.updateSettings({ recentLyricLineCount: 3 });
    expect(words()).toEqual(["HELLO", "カタカナ"]);
    expect(lyricsEvents).toBe(2);
    // 行数以外の設定では変えない
    game.updateSettings({ lyricFontSize: 30 });
    expect(lyricsEvents).toBe(2);
  });

  it("飛ばした単語と外れたコメントに、歌詞の場所を記録する（Web 版で追加）", () => {
    const { game, player } = setup();
    game.play();
    player.position = 3.5;
    game.tick();
    game.receiveComment({ no: 1, userId: "a", content: "xyz", source: ChatSource.General });
    game.receiveComment({ no: 2, userId: "a", content: "かたかな", source: ChatSource.General });
    const user = game.members.get("a")!;
    expect(user.scoringResults).toEqual([
      // 外れ：次に打つはずだったのは 1 行目の 1 語目
      { text: "XYZ", rating: Rating.None, commentNo: 1, lineIndex: 0, wordIndex: 0 },
      // 1 行目を全部（HELLO WORLDS ABC123 の 3 語）飛ばして 2 行目へ
      { rating: Rating.Skip, lineIndex: 0, wordIndex: 0, skipCount: 3 },
      { lineIndex: 1, wordIndex: 0, text: "かたかな", rating: Rating.Good, commentNo: 2 },
    ]);
  });

  it("終了するとランキングを下位から 1 秒ごとに出す", () => {
    const { game, player } = setup();
    let t = 0;
    (game as unknown as { now: () => number }).now = () => t;
    game.play();
    t = 10;
    player.position = 10;
    game.tick();
    game.receiveComment({ no: 1, userId: "a", content: "hello", source: ChatSource.General });
    game.receiveComment({ no: 2, userId: "b", content: "hello worlds", source: ChatSource.Broadcaster });
    game.stop();
    expect(game.rankedUsers).toHaveLength(0);
    t = 1010;
    game.tick();
    expect(game.rankedUsers.map((u) => u.id)).toEqual(["a"]);
    t = 2010;
    game.tick();
    expect(game.rankedUsers.map((u) => [u.id, u.rank])).toEqual([
      ["b", 1],
      ["a", 2],
    ]);
  });
});

describe("ランキングの演出と通しのランキング（Web 版で追加）", () => {
  function setup() {
    const table = parseReplacementWords(REPL);
    const parsed = parseLrc(LRC, table)!;
    const lyrics = { title: "t", offset: 0, speed: 1, wipeEnabled: true, lines: parsed.lines, replacementWords: table } as Lyrics;
    let t = 0;
    const player: Player & { position: number } = { hasAudio: true, position: 0, duration: 100, play() {}, pause() {}, seek() {} };
    const game = new Game(undefined, () => t);
    game.player = player;
    game.load(lyrics);
    const events: string[] = [];
    for (const e of ["rankingStart", "reveal", "rankingEnd"] as const) game.on(e, () => events.push(e === "reveal" ? `reveal:${game.lastRevealed!.id}` : e));
    /** 1 曲遊ぶ。comments は [ユーザー ID, コメント] */
    const playSong = (comments: [string, string][], display = true) => {
      game.play();
      t += 10000;
      player.position = 10;
      game.tick();
      comments.forEach(([id, content], i) => game.receiveComment({ no: i + 1, userId: id, content, source: ChatSource.General }));
      game.stop(display);
      for (let i = 0; i < 20; i++) {
        t += 1000;
        game.tick();
      }
    };
    return { game, events, playSong, setTime: (v: number) => (t = v), time: () => t };
  }

  it("ランキングの出し始め・1 人ずつ・出し終わりを知らせる（1 位は最後）", () => {
    const { game, events, playSong } = setup();
    playSong([
      ["a", "hello"],
      ["b", "hello worlds"],
    ]);
    expect(events).toEqual(["rankingStart", "reveal:a", "reveal:b", "rankingEnd"]);
    expect(game.displayRank(game.members.get("b")!)).toBe(1);
  });

  it("プレイ中の参加人数と上位（同じ点数は同じ順位）", () => {
    const { game, setTime, time } = setup();
    game.play();
    setTime(time() + 10000);
    game.player = { ...game.player!, position: 10 } as Player;
    game.tick();
    game.receiveComment({ no: 1, userId: "a", content: "hello", source: ChatSource.General });
    game.receiveComment({ no: 2, userId: "b", content: "hello", source: ChatSource.General });
    game.receiveComment({ no: 3, userId: "c", content: "ずれ", source: ChatSource.General });
    expect(game.participantCount).toBe(3);
    const top = game.liveTop(3);
    expect(top.map((e) => [e.user.id, e.rank])).toEqual([
      ["a", 1],
      ["b", 1],
    ]);
    expect(top[0].score).toBeGreaterThan(0);
  });

  it("通しのランキングは合計点数の順。曲の採点結果（songResults）は変わらない", () => {
    const { game, playSong } = setup();
    playSong([
      ["a", "hello worlds"],
      ["b", "hello"],
    ]);
    playSong([
      ["a", "hello"],
      ["b", "hello worlds"],
      ["c", "hello worlds"],
    ]);
    const song = game.songResults.map((u) => u.id);
    expect(game.songsInTotal).toBe(2);
    game.showTotalRanking();
    expect(game.rankingKind).toBe("total");
    for (let i = 0; i < 10; i++) game.tick();
    // a と b は 2 曲の合計が同じ。c は 1 曲だけ
    const a = game.members.get("a")!;
    const b = game.members.get("b")!;
    expect(a.totalScore).toBe(b.totalScore);
    expect(game.displayRank(a)).toBe(1);
    expect(game.displayRank(b)).toBe(1);
    expect(game.displayScore(a)).toBe(a.totalScore);
    expect(game.songResults.map((u) => u.id)).toEqual(song);
  });

  it("ランキングを出さずに終えても、採点して通しの合計に入る（セットリストで最後にまとめて出す）", () => {
    const { game, events, playSong } = setup();
    let scored = 0;
    game.on("songScored", () => scored++);
    playSong([["a", "hello worlds"]], false);
    expect(events).toEqual([]);
    expect(scored).toBe(1);
    expect(game.rankedUsers).toHaveLength(0);
    expect(game.songResults.map((u) => [u.id, u.rank])).toEqual([["a", 1]]);
    playSong([["a", "hello"], ["b", "hello worlds"]], false);
    expect(game.songsInTotal).toBe(2);
    const a = game.members.get("a")!;
    expect(a.totalScore).toBeGreaterThan(game.members.get("b")!.totalScore);
    game.showTotalRanking();
    expect(events).toEqual(["rankingStart"]);
    expect(game.displayRank(a)).toBe(1);
  });

  it("記録をクリアすると前回順位と合計点数が消え、今の曲の点数と順位は残る", () => {
    const { game, playSong } = setup();
    playSong([
      ["a", "hello"],
      ["b", "hello worlds"],
    ]);
    playSong([
      ["a", "hello worlds"],
      ["b", "hello"],
    ]);
    const a = game.members.get("a")!;
    expect(a.previousRank).toBe(2);
    const score = a.score;
    game.clearRecords();
    expect(a.previousRank).toBeNull();
    expect(a.totalScore).toBe(0);
    expect(a.score).toBe(score);
    expect(a.rank).toBe(1);
    expect(game.songsInTotal).toBe(0);
    // 次の曲では、クリアする前の順位を前回順位にしない。合計はその曲から数え直す
    playSong([
      ["a", "hello"],
      ["b", "hello worlds"],
    ]);
    expect(a.previousRank).toBeNull();
    expect(a.totalScore).toBe(a.score);
    expect(game.songsInTotal).toBe(1);
    // その次の曲からは、また前回順位が付く
    playSong([["a", "hello"]]);
    expect(a.previousRank).toBe(2);
  });

  it("この 1 分間のコメント数", () => {
    const { game, setTime } = setup();
    setTime(0);
    game.receiveComment({ no: 1, userId: "a", content: "x", source: ChatSource.General });
    setTime(30000);
    game.receiveComment({ no: 2, userId: "a", content: "x", source: ChatSource.General });
    expect(game.commentsPerMinute).toBe(2);
    setTime(70000);
    expect(game.commentsPerMinute).toBe(1);
  });

  it("参加者が多いと、上位 10 人は 1 人ずつ、50 番目までは 2 人ずつ、その下は人数だけを出し、30 秒以内に終える", () => {
    const { game, events, setTime, time } = setup();
    const player = game.player as Player & { position: number };
    game.play();
    setTime(time() + 10000);
    player.position = 10;
    game.tick();
    // 1000 人が、それぞれ違う点数になるように打つ（打った量で点数が変わる）
    const words = ["hello", "hello worlds", "hello worlds abc123"];
    for (let i = 0; i < 1000; i++) {
      game.receiveComment({ no: i + 1, userId: `u${i}`, content: `@n${i}`, source: ChatSource.General });
      game.receiveComment({ no: 2000 + i, userId: `u${i}`, content: words[i % 3], source: ChatSource.General });
    }
    const start = time();
    game.stop();
    let end = -1;
    game.on("rankingEnd", () => (end = time()));
    for (let i = 0; i < 300 && end < 0; i++) {
      setTime(time() + 100);
      game.tick();
    }
    expect(end - start).toBeLessThanOrEqual(LIMITS.durationSecondsLimitDisplayingRanking * 1000);
    const kinds = [...game.rankedSteps].reverse().map((s) => [s.kind, s.users.length]);
    // 出した順（下位から）：人数だけの 1 行 → 2 人ずつ 20 行 → 1 人ずつ 10 行
    expect(kinds[0]).toEqual(["rest", 950]);
    expect(kinds.slice(1, 21).every(([k, n]) => k === "group" && n === 2)).toBe(true);
    expect(kinds.slice(21).every(([k, n]) => k === "single" && n === 1)).toBe(true);
    expect(kinds).toHaveLength(31);
    expect(game.rankedUsers).toHaveLength(1000);
    expect(game.rankedSteps[0].users[0].rank).toBe(1);
    expect(events.filter((e) => e.startsWith("reveal"))).toHaveLength(31);
  });

  it("30 人までは 1 人ずつ 1 秒ごとに出し、31 人からはまとめる", () => {
    const users = Array.from({ length: 30 }, (_, i) => ({ id: `u${i}` }) as unknown as User);
    expect(rankingSteps(users).map((s) => [s.kind, s.delayMs])).toEqual(users.map(() => ["single", 1000]));
    const many = Array.from({ length: 31 }, (_, i) => ({ id: `u${i}` }) as unknown as User);
    const steps = rankingSteps(many);
    expect(steps.map((s) => [s.kind, s.users.length])).toEqual([...Array(10).fill(["single", 1]), ...Array(10).fill(["group", 2]), ["group", 1]]);
    expect(steps.reduce((t, s) => t + s.delayMs, 0)).toBeLessThanOrEqual(LIMITS.durationSecondsLimitDisplayingRanking * 1000);
  });
});

describe("採点を終えた曲（scoredSong。Web 版で追加）", () => {
  function setup() {
    const table = parseReplacementWords(REPL);
    const parsed = parseLrc(LRC, table)!;
    const song = (title: string) => ({ title, offset: 0, speed: 1, wipeEnabled: true, lines: parsed.lines, replacementWords: table }) as Lyrics;
    const player: Player & { position: number } = { hasAudio: true, position: 0, duration: 100, play() {}, pause() {}, seek() {} };
    let now = 1;
    const game = new Game(undefined, () => now++);
    game.player = player;
    game.load(song("曲 A"));
    game.setSongRecord("key-a", { name: "前の人", score: 500, plays: 1 });
    return { game, player, song };
  }

  it("次の曲を読み込んでも、採点結果の曲名・歌詞・最高点は採点した曲のまま。次に流し始めたら消える", () => {
    const { game, player, song } = setup();
    expect(game.scoredSong).toBeNull();
    game.play();
    player.position = 3.5;
    game.tick();
    game.receiveComment({ no: 1, userId: "a", content: "hello worlds", source: ChatSource.General });
    const lyricsA = game.lyrics;
    // セットリストの「終了して次の曲へ」と同じく、ランキングを出さずに採点して次の曲を読み込む
    game.stop(false);
    game.load(song("曲 B"));
    game.setSongRecord("key-b", null);
    expect(game.lyricTitle).toBe("曲 B");
    expect(game.songResults.map((u) => u.id)).toEqual(["a"]);
    expect(game.scoredSong?.title).toBe("曲 A");
    expect(game.scoredSong?.lyrics).toBe(lyricsA);
    expect(game.scoredSong?.songKey).toBe("key-a");
    expect(game.scoredSong?.best?.score).toBe(500);
    game.play();
    expect(game.scoredSong).toBeNull();
    expect(game.songResults).toEqual([]);
  });

  it("記録したあとの最高点は、採点した曲にだけ入れる（古い曲のものなら何もしない）", () => {
    const { game, player } = setup();
    game.play();
    player.position = 3.5;
    game.tick();
    game.stop(false);
    const scored = game.scoredSong!;
    game.setScoredSongBest(scored, { name: "a", score: 900, plays: 2 });
    expect(game.scoredSong?.best?.score).toBe(900);
    expect(game.songBest?.score).toBe(500);
    game.play();
    game.stop(false);
    game.setScoredSongBest(scored, { name: "b", score: 999, plays: 3 });
    expect(game.scoredSong?.best?.score).toBe(500);
  });
});
