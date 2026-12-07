/**
 * ゲームの進行と採点（Windows 版 ViewModel/MainViewModel.vb の移植）
 *
 * 画面（表示）はこのクラスの状態を読み、変更の通知を受けて描き直す。
 * タイマーは持たず、tick() を外から定期的に（100ms 以下の間隔で）呼んでもらう。
 * 配信用の別ウィンドウが前面にあるとき、元のウィンドウのタイマーは間引かれることがあるため、
 * 両方のウィンドウから tick() を呼べるようにしている（何度呼んでもよい）。
 */
import type { LyricLine, Lyrics } from "./lyrics";
import type { PlayOutcome } from "../records";
import { difficulty, type Difficulty } from "./songInfo";
import { DEFAULT_SETTINGS, LIMITS, type Settings } from "./settings";
import { roundHalfEven, toHiragana, toLyricsWords } from "./text";

/** 曲の記録の最高点（Web 版で追加） */
export interface SongBest {
  name: string;
  score: number;
  plays: number;
}

/** 採点を終えた曲（Web 版で追加。Game.scoredSong） */
export interface ScoredSong {
  lyrics: Lyrics;
  title: string;
  difficulty: Difficulty | null;
  songKey: string | null;
  /** この曲の記録の最高点（今回の点数を記録したあとは、それを含む） */
  best: SongBest | null;
}

export const APP_TITLE = "ニコ生タイピング";
export const APP_VERSION = "Web 0.2.0";

/** コメントの送り主の種類（ニコ生の premium 属性の値） */
export enum ChatSource {
  General = 0,
  Premium = 1,
  Alert = 2,
  Broadcaster = 3,
  Operator = 6,
  BackstagePass = 7,
}

export interface GameComment {
  no: number;
  userId: string;
  content: string;
  source: ChatSource;
}

export enum Rating {
  None = "None",
  Great = "Great",
  Good = "Good",
  Skip = "Skip",
}

/**
 * 採点の記録
 *
 * lineIndex / wordIndex の意味は判定で違う（Web 版で Skip と None にも付けた）。
 * - Great / Good … 当たった単語
 * - Skip … 飛ばした最初の単語。飛ばした数は skipCount
 * - None（外れ）… そのとき次に打つはずだった単語
 */
export interface ScoringResult {
  lineIndex?: number;
  wordIndex?: number;
  text?: string;
  rating: Rating;
  commentNo?: number;
  skipCount?: number;
}

/** ユーザー固有の設定フラグ（名前の後ろの [e] など） */
export const SETTING_FLAGS: ReadonlyArray<readonly [string, string]> = [["improve english lyrics", "e"]];

export class User {
  private _name = "";
  settingFlags = "";
  highlighted = false;
  premium: ChatSource = ChatSource.General;
  rawScore = 0;
  normalizedScore = 0;
  rank: number | null = null;
  previousRank: number | null = null;
  private _totalScore = 0;
  /** 次の曲で、今の順位を前回順位にするか（記録をクリアしたら、しない） */
  private keepRank = true;
  lyricsIndex = 0;
  lyricsSubIndex = 0;
  recentCommentAt = 0;
  readonly scoringResults: ScoringResult[] = [];
  /** この曲の記録と比べた結果（Web 版で追加。記録しないときは null） */
  record: PlayOutcome | null = null;

  constructor(readonly id: string) {}

  get name(): string {
    return this._name === "" ? "名無し" : this._name;
  }
  set name(v: string) {
    this._name = v;
  }
  get score(): number {
    return this.normalizedScore;
  }
  get totalScore(): number {
    return this._totalScore + this.normalizedScore;
  }

  normalizeScore(maxScore: number): void {
    this.normalizedScore = maxScore > 0 ? roundHalfEven((this.rawScore / maxScore) * 1000) : 0;
  }

  /**
   * 前回順位と通しの合計点数を消す（Web 版で追加）
   * 今の曲の順位と点数は残す。次の曲からは、前回順位も合計点数もなしで数え直す。
   */
  clearRecords(): void {
    this.previousRank = null;
    this.keepRank = false;
    // 次の曲を始めると、今の曲の点数が足されて 0 になる
    this._totalScore = -this.normalizedScore;
  }

  reset(): void {
    this.record = null;
    this.previousRank = this.keepRank ? this.rank : null;
    this.keepRank = true;
    this.rank = null;
    this._totalScore += this.normalizedScore;
    this.rawScore = 0;
    this.lyricsIndex = 0;
    this.lyricsSubIndex = 0;
    this.scoringResults.length = 0;
  }
}

export enum MessageKind {
  None,
  System,
  NameEntry,
  Filtered,
  Other,
}

/** 再生するメディア（<video> 要素を包んだもの） */
export interface Player {
  readonly hasAudio: boolean;
  /** 秒 */
  readonly position: number;
  /** 秒。不明なら 0 */
  readonly duration: number;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
}

export interface RecentLyric {
  /** 表示の区別用の連番 */
  key: number;
  line: LyricLine;
  /** ワイプ表示するか（ワイプ対応の歌詞で、行が空でない） */
  wipe: boolean;
}

export type GameEvent =
  | "messages"
  | "lyrics" // recentLyrics・lastLyricShown・lyricTitle
  | "ranking"
  | "state" // playing・loaded・connected
  | "status"
  | "settings"
  | "rankingStart" // ランキングを出し始めた（Web 版で追加。演出に使う）
  | "songScored" // 曲の採点を終えた（Web 版で追加。ランキングを出さないときも。記録と採点結果の保存に使う）
  | "reveal" // 1 人出した。lastRevealed がその人
  | "rankingEnd" // 全員を出し終えた
  | "live"; // プレイ中の点数・参加人数が変わった（Web 版で追加）

export class Game {
  settings: Settings;
  lyrics: Lyrics | null = null;
  player: Player | null = null;

  readonly messages: string[] = [];
  readonly recentLyrics: RecentLyric[] = [];
  /** 画面のランキングに出した人（1 人ずつ増える） */
  readonly rankedUsers: User[] = [];
  /** 出したランキングの区切り（新しいものが先。画面はこれで 1 人ずつの行・まとめた行・省略の行を描く） */
  readonly rankedSteps: RankingStep[] = [];
  /** 曲の採点結果（順位順の全員）。通しのランキングを出しても変わらない。採点結果のダイアログと公開に使う（Web 版で追加） */
  readonly songResults: User[] = [];
  readonly members = new Map<string, User>();

  playing = false;
  loaded = false;
  connected = false;
  lastLyricShown = false;
  lyricTitle = "";
  statusMessage = "";
  /** 開始時に表示中の順位を逆順（下位から）に出す */
  reverseRank = true;
  /** お手本モード（Windows 版でも画面からは切り替えられない） */
  isExampleMode = false;
  showOtherMessages = false;
  /** 表示中のランキングの種類。total は何曲か通した合計点数のランキング（Web 版で追加） */
  rankingKind: "song" | "total" = "song";
  /** 合計点数に入っている曲の数（Web 版で追加） */
  songsInTotal = 0;
  /** 読み込んでから曲を流したか（Web 版で追加。流す前だけ、曲の紹介を画面に出す） */
  playedSinceLoad = false;
  /** 曲の難易度（Web 版で追加） */
  difficulty: Difficulty | null = null;
  /** 曲を見分けるキー（Web 版で追加。歌詞のハッシュ。読み込んだあと少しして決まる） */
  songKey: string | null = null;
  /** この曲の記録の最高点（Web 版で追加。記録がなければ null） */
  songBest: SongBest | null = null;
  /**
   * songResults の曲（採点を終えた曲。Web 版で追加）。次の曲を読み込んでも変えず、次に曲を流し始めたら消す。
   * 採点結果のダイアログ・公開・記録は、読み込んでいる曲ではなくこちらを使う（セットリストで次の曲を先に読み込んでもずれないように）
   */
  scoredSong: ScoredSong | null = null;
  private totalRanks = new Map<User, number>();
  private commentTimes: number[] = [];
  /** ランキングでいちばん最近出した人 */
  lastRevealed: User | null = null;

  private lyricsIndex = 0;
  private lyricTimerActive = false;
  private startAt = 0;
  private lyricKey = 0;
  private rankingQueue: RankingStep[] = [];
  private nextRankingAt: number | null = null;
  private listeners = new Map<GameEvent, Set<() => void>>();

  constructor(
    settings: Settings = { ...DEFAULT_SETTINGS },
    private readonly now: () => number = () => Date.now(),
  ) {
    this.settings = settings;
  }

  // ---- 通知 ----

  on(event: GameEvent, fn: () => void): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  emit(event: GameEvent): void {
    for (const fn of this.listeners.get(event) ?? []) fn();
  }

  setStatus(message: string): void {
    this.statusMessage = message;
    this.emit("status");
  }

  updateSettings(patch: Partial<Settings>): void {
    const lineCount = this.settings.recentLyricLineCount;
    Object.assign(this.settings, patch);
    this.emit("settings");
    if (this.settings.recentLyricLineCount !== lineCount) this.applyLineCount();
  }

  /**
   * 歌詞の行数を変えたら、次の行を待たずにすぐ合わせる（Web 版で追加。Windows 版は次の行が出たときに減らす）。
   * 減らしたら古い行から消し、増やしたら出し終えた行をさかのぼって足す。
   */
  private applyLineCount(): void {
    const count = this.settings.recentLyricLineCount;
    const lines = this.lyrics?.lines;
    if (!this.playing || !lines || this.recentLyrics.length === 0) return;
    while (this.recentLyrics.length > count) this.recentLyrics.shift();
    let index = lines.indexOf(this.recentLyrics[0].line) - 1;
    while (this.recentLyrics.length < count && index >= 0) {
      const line = lines[index--];
      this.recentLyrics.unshift({ key: ++this.lyricKey, line, wipe: this.lyrics!.wipeEnabled && line.text !== "" });
    }
    this.emit("lyrics");
  }

  setConnected(v: boolean): void {
    this.connected = v;
    this.emit("state");
  }

  // ---- 読み込み・開始・終了 ----

  get canPlay(): boolean {
    return this.loaded && !this.playing;
  }

  load(lyrics: Lyrics): void {
    this.lyrics = lyrics;
    this.lyricTitle = lyrics.title;
    this.loaded = true;
    this.playedSinceLoad = false;
    this.difficulty = difficulty(lyrics);
    this.songKey = null;
    this.songBest = null;
    this.emit("lyrics");
    this.emit("state");
  }

  play(): void {
    if (!this.canPlay || !this.player) return;
    this.lyricsIndex = 0;
    this.startAt = this.now();
    this.truncateOldMessages(LIMITS.recentMessagesCount);
    this.rankedUsers.length = 0;
    this.rankedSteps.length = 0;
    this.songResults.length = 0;
    this.scoredSong = null;
    this.rankingQueue = [];
    this.nextRankingAt = null;
    this.player.seek(0);
    this.player.play();
    this.playing = true;
    this.playedSinceLoad = true;
    this.rankingKind = "song";
    this.songsInTotal++;
    this.lyricTimerActive = true;
    for (const m of this.members.values()) m.reset();
    this.emit("ranking");
    this.emit("state");
    this.emit("live");
  }

  /**
   * 曲を終える。ふだんはランキングを出す。
   * display が false なら、採点だけしてランキングは出さない（Web 版で追加。セットリストで、最後に通しのランキングだけ出すとき）
   */
  stop(display = true): void {
    if (!this.playing) return;
    this.playing = false;
    this.recentLyrics.length = 0;
    this.lyricTimerActive = false;
    this.lastLyricShown = false;
    this.emit("lyrics");
    this.emit("state");
    this.showRanking(display);
  }

  /** 100ms 以下の間隔で呼ぶ。歌詞の表示とランキングの表示を進める */
  tick(): void {
    this.lyricTick();
    this.rankingTick();
  }

  private lyricTick(): void {
    const lyrics = this.lyrics;
    const player = this.player;
    if (!this.lyricTimerActive || !lyrics || !player?.hasAudio) return;
    let changed = false;
    // Windows 版は 100ms ごとに 1 行ずつ進める。ここでは呼ばれる間隔が空いても遅れないよう、時刻を過ぎた行をまとめて出す
    while (
      this.lyricTimerActive &&
      player.position * 1000 >= lyrics.lines[this.lyricsIndex].timePosition * 1000 + lyrics.offset * 1000
    ) {
      while (this.recentLyrics.length >= this.settings.recentLyricLineCount) this.recentLyrics.shift();
      const line = lyrics.lines[this.lyricsIndex];
      this.recentLyrics.push({ key: ++this.lyricKey, line, wipe: lyrics.wipeEnabled && line.text !== "" });
      this.lyricsIndex++;
      changed = true;
      if (this.lyricsIndex >= lyrics.lines.length) {
        this.lyricTimerActive = false;
        this.lastLyricShown = true;
      }
    }
    if (changed) this.emit("lyrics");
  }

  // ---- コメント ----

  /** コメントを受け取る（受信したコメントと、動作確認・一人プレイ用に入力したコメントの両方） */
  receiveComment(c: GameComment): void {
    if (c.source !== ChatSource.Broadcaster && c.source !== ChatSource.General && c.source !== ChatSource.Premium) return;
    this.commentTimes.push(this.now());

    const pattern = this.settings.displayCommentPattern.trim();
    if (this.settings.showFilteredMessages && (pattern === "" || c.content.startsWith(pattern))) {
      this.addMessage(c.no, c.content, MessageKind.Filtered);
    }

    // 運営のコメントは最初に除いているので、ここで効くのは放送者の「/disconnect」だけ（Windows 版と同じ条件のまま）
    const source = c.source as number;
    if ((source === ChatSource.Broadcaster || source === ChatSource.Operator) && c.content.startsWith("/disconnect")) {
      return;
    }

    const member = this.members.get(c.userId);
    if (member) member.recentCommentAt = this.now();

    this.nameEntry(c);
    if (this.playing) this.typing(c);

    if (this.showOtherMessages) this.addMessage(c.no, c.content, MessageKind.Other);
    if (this.playing) this.emit("live");
  }

  /** この 1 分間に受け取ったコメントの数（Web 版で追加。コメントが届いているかを見る目安） */
  get commentsPerMinute(): number {
    const since = this.now() - 60000;
    while (this.commentTimes.length > 0 && this.commentTimes[0] < since) this.commentTimes.shift();
    return this.commentTimes.length;
  }

  /** 今の曲でコメントした人の数（Web 版で追加） */
  get participantCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.recentCommentAt >= this.startAt) n++;
    return n;
  }

  /**
   * プレイ中の上位 count 人（Web 版で追加）。点数は曲全体を 1000 点としたときの、いまの点数。
   * 同じ点数なら同じ順位。点数が 0 の人は出さない。
   */
  liveTop(count: number): { user: User; rank: number; score: number }[] {
    const max = this.maxScore();
    const list = [...this.members.values()]
      .filter((m) => m.recentCommentAt >= this.startAt && m.rawScore > 0)
      .filter((m) => !(this.isExampleMode && m.premium === ChatSource.Broadcaster))
      .map((user) => ({ user, rank: 0, score: max > 0 ? Math.round((user.rawScore / max) * 1000) : 0 }))
      .sort((a, b) => b.score - a.score);
    list.forEach((e, i) => (e.rank = i > 0 && list[i - 1].score === e.score ? list[i - 1].rank : i + 1));
    return list.slice(0, count);
  }

  /** 上位 3 人を出してよいか（Web 版で追加）。最後の歌詞を出す時刻の、設定した割合だけ手前から隠す */
  get liveTopVisible(): boolean {
    const ratio = this.settings.liveTopHideRatio;
    const lines = this.lyrics?.lines;
    if (!ratio || !lines || lines.length === 0 || !this.player) return true;
    const last = Math.max(...lines.map((l) => l.timePosition)) + (this.lyrics?.offset ?? 0);
    return this.player.position < last * (1 - ratio);
  }

  private maxScore(): number {
    let max = 0;
    for (const l of this.lyrics?.lines ?? []) for (const y of l.yomi) max += y.length * 3;
    return max;
  }

  /** 「@名前」「@名前 [e]」で名前と設定を登録する */
  private nameEntry(c: GameComment): boolean {
    if (!/^(@|＠).+$/.test(c.content)) return false;

    let name = c.content
      .slice(1)
      .replace(/[\r\n\t　]/g, " ")
      .trim();

    let settingFlags = "";
    const m = /^(.+)\s*[[［](.+)[\]］]\s*$/.exec(name);
    if (m) {
      const flags = m[2].normalize("NFKC").replace(/\s+/g, "");
      if (flags !== "") {
        settingFlags = SETTING_FLAGS.map(([, f]) => f)
          .filter((f) => flags.includes(f))
          .join("");
      }
      name = m[1];
    }
    if (name.length > 16) name = name.slice(0, 16);

    let user = this.members.get(c.userId);
    let flagsChanged = false;
    if (!user) {
      user = new User(c.userId);
      user.name = name;
      user.settingFlags = settingFlags;
      user.premium = c.source;
      this.members.set(c.userId, user);
      this.addMessage(c.no, `名前設定: ${user.name}`, MessageKind.NameEntry);
      if (settingFlags !== "") flagsChanged = true;
    } else {
      this.addMessage(c.no, `名前変更: ${user.name} → ${name}`, MessageKind.NameEntry);
      user.name = name;
      if (settingFlags !== user.settingFlags) {
        user.settingFlags = settingFlags;
        flagsChanged = true;
      }
    }

    if (flagsChanged) {
      const u = user;
      const settings =
        u.settingFlags !== ""
          ? SETTING_FLAGS.filter(([, f]) => u.settingFlags.includes(f))
              .map(([k]) => `「${k}」`)
              .join("")
          : "設定を削除";
      this.addMessage(c.no, `ユーザー設定変更: ${u.name}: ${settings}`, MessageKind.None);
    }
    return true;
  }

  /** 採点。表示済みの歌詞の単語と、コメントの先頭から順に照らし合わせる（Windows 版 TypingProcedure と同じ手順） */
  private typing(c: GameComment): void {
    const lyrics = this.lyrics;
    if (!lyrics) return;
    let user = this.members.get(c.userId);
    if (!user) {
      user = new User(c.userId);
      user.premium = c.source;
      user.recentCommentAt = this.now();
      this.members.set(c.userId, user);
    }
    const lines = lyrics.lines;
    const improveEnglish = user.settingFlags.includes("e");
    const texts = toLyricsWords(c.content, true)
      .split(" ")
      .filter((s) => s !== "");

    for (let t of texts) {
      let scored = false;
      let finished = false; // VB の Exit Do
      const lastLine = this.lyricsIndex - 1; // For の上限は最初に一度だけ評価される
      outer: for (let i = user.lyricsIndex; i <= lastLine; i++) {
        const start = user.lyricsIndex === i ? user.lyricsSubIndex : 0;
        const wordCount = lines[i].words.length;
        for (let j = start; j <= wordCount - 1; j++) {
          const word = lines[i].words[j];
          const yomiWord = lines[i].yomi[j];
          if (t.startsWith(word)) {
            user.rawScore += yomiWord.length * 3;
            this.markSkip(user, i, j);
            user.lyricsIndex = i;
            user.lyricsSubIndex = j + 1;
            this.addMessage(c.no, `Great! ${user.name} ${word}`, MessageKind.System);
            user.scoringResults.push({ lineIndex: i, wordIndex: j, text: word, rating: Rating.Great, commentNo: c.no });
            if (t.length > word.length) {
              t = t.slice(word.length);
            } else {
              finished = true;
              break outer;
            }
            scored = true;
          } else {
            const yomi = toHiragana(t, lyrics.replacementWords);
            if (yomi.startsWith(yomiWord)) {
              user.rawScore += yomiWord.length * 2;
              this.markSkip(user, i, j);
              user.lyricsIndex = i;
              user.lyricsSubIndex = j + 1;
              this.addMessage(c.no, `Good! ${user.name} ${yomiWord}`, MessageKind.System);
              user.scoringResults.push({ lineIndex: i, wordIndex: j, text: yomiWord, rating: Rating.Good, commentNo: c.no });
              if (yomi.length > yomiWord.length) {
                t = yomi.slice(yomiWord.length);
              } else {
                finished = true;
                break outer;
              }
              scored = true;
            } else if (scored && improveEnglish) {
              finished = true;
              break outer;
            }
          }
        }
      }
      if (!finished) {
        const [lineIndex, wordIndex] = this.nextWord(user);
        user.scoringResults.push({ text: t, rating: Rating.None, commentNo: c.no, lineIndex, wordIndex });
      }
    }
  }

  /** ユーザーの次に打つべき単語でなければ、飛ばしたことを記録する */
  private markSkip(user: User, i: number, j: number): void {
    const lines = this.lyrics!.lines;
    let skipped = true;
    if (i === user.lyricsIndex) {
      if (j === user.lyricsSubIndex) skipped = false;
    } else if (i === user.lyricsIndex + 1) {
      if (j === 0 && user.lyricsSubIndex === lines[i - 1].words.length) skipped = false;
    }
    if (!skipped) return;
    // 飛ばした範囲（次に打つはずだった単語から、当たった単語の手前まで）
    const [lineIndex, wordIndex] = this.nextWord(user);
    let skipCount = 0;
    for (let li = lineIndex; li <= i && li < lines.length; li++) {
      const from = li === lineIndex ? wordIndex : 0;
      const to = li === i ? j : lines[li].words.length;
      skipCount += Math.max(0, to - from);
    }
    user.scoringResults.push({ rating: Rating.Skip, lineIndex, wordIndex, skipCount });
  }

  /** ユーザーが次に打つはずの単語の位置。行の終わりまで打っていれば次の行の頭 */
  private nextWord(user: User): [number, number] {
    const lines = this.lyrics!.lines;
    let i = user.lyricsIndex;
    let j = user.lyricsSubIndex;
    while (i < lines.length - 1 && j >= lines[i].words.length) {
      i++;
      j = 0;
    }
    return [i, j];
  }

  // ---- ランキング ----

  showRanking(display = true): void {
    const lyrics = this.lyrics;
    if (!lyrics) return;
    this.rankingKind = "song";
    this.rankedUsers.length = 0;
    this.rankedSteps.length = 0;
    const queue: User[] = [];

    const maxScore = this.maxScore();

    const ids = this.settings.highlightUsers.split(",").map((id) => id.trim());
    for (const [id, m] of this.members) m.highlighted = ids.includes(id);
    for (const m of this.members.values()) m.normalizeScore(maxScore);

    // 点数の高い順、合計点数の高い順、前回順位の高い順（前回順位なしが先）
    const ordered = [...this.members.values()]
      .filter((m) => m.recentCommentAt >= this.startAt)
      .sort(
        (a, b) =>
          b.normalizedScore - a.normalizedScore ||
          b.totalScore - a.totalScore ||
          compareNullable(a.previousRank, b.previousRank),
      );

    let rank = 1;
    let index = 0;
    let prevScore = 0;
    for (const m of ordered) {
      if (this.isExampleMode && m.premium === ChatSource.Broadcaster) continue;
      if (index > 0 && prevScore > m.normalizedScore) rank = index + 1;
      m.rank = rank;
      queue.push(m);
      prevScore = m.normalizedScore;
      index++;
    }
    this.songResults.splice(0, this.songResults.length, ...queue);
    if (this.lyrics) {
      this.scoredSong = {
        lyrics: this.lyrics,
        title: this.lyricTitle,
        difficulty: this.difficulty,
        songKey: this.songKey,
        best: this.songBest,
      };
    }
    this.rankingQueue = [];
    if (!display) {
      // 採点だけ（点数は通しの合計に入る）。曲も止める
      this.rankingQueue = [];
      this.nextRankingAt = null;
      this.player?.pause();
      this.emit("ranking");
      this.emit("songScored");
      return;
    }
    this.startRankingSteps(queue);

    // ランキングの間、曲の終わりの部分を流す
    const player = this.player;
    if (player?.hasAudio) {
      const seconds = this.rankingQueue.reduce((t, step) => t + step.delayMs, 0) / 1000;
      let p = player.duration - (seconds + 1);
      if (p < 0) p = 0;
      player.pause();
      player.seek(roundHalfEven(p));
      player.play();
    }

    this.emit("ranking");
    this.emit("songScored");
    this.emit("rankingStart");
  }

  /** 画面に出す順位（通しのランキングでは合計点数の順位） */
  displayRank(u: User): number | null {
    return this.rankingKind === "total" ? (this.totalRanks.get(u) ?? null) : u.rank;
  }

  /** 画面に出す点数 */
  displayScore(u: User): number {
    return this.rankingKind === "total" ? u.totalScore : u.score;
  }

  /**
   * 通しのランキング（Web 版で追加）。何曲か続けたときの合計点数の順に、曲のランキングと同じように 1 人ずつ出す。
   * 曲を流していないときだけ。
   */
  showTotalRanking(): void {
    if (this.playing) return;
    const ordered = [...this.members.values()]
      .filter((m) => m.totalScore > 0 && !(this.isExampleMode && m.premium === ChatSource.Broadcaster))
      .sort((a, b) => b.totalScore - a.totalScore);
    this.totalRanks.clear();
    ordered.forEach((m, i) => {
      const prev = ordered[i - 1];
      this.totalRanks.set(m, prev && prev.totalScore === m.totalScore ? this.totalRanks.get(prev)! : i + 1);
    });
    this.rankingKind = "total";
    this.rankedUsers.length = 0;
    this.rankedSteps.length = 0;
    this.startRankingSteps(ordered);
    this.emit("ranking");
    this.emit("rankingStart");
  }

  /** 前回順位と通しの合計点数を消す（Web 版で追加）。今の曲の採点結果は残す */
  clearRecords(): void {
    for (const m of this.members.values()) m.clearRecords();
    this.songsInTotal = 0;
    if (this.rankingKind === "total") {
      this.rankedUsers.length = 0;
      this.rankedSteps.length = 0;
      this.rankingQueue = [];
      this.nextRankingAt = null;
      this.rankingKind = "song";
    }
    this.emit("ranking");
  }

  /** 曲の記録（キーと最高点）を知らせる（Web 版で追加） */
  setSongRecord(key: string | null, best: SongBest | null): void {
    this.songKey = key;
    this.songBest = best;
    this.emit("lyrics");
  }

  /** 採点を終えた曲の最高点を、記録したあとのものにする（Web 版で追加）。次の曲を読み込んでいても、その曲には触らない */
  setScoredSongBest(song: ScoredSong, best: SongBest | null): void {
    if (this.scoredSong !== song) return;
    song.best = best;
    this.emit("ranking");
  }

  /** 記録と比べた結果を付ける（Web 版で追加）。ランキングに印を出す */
  setRecordOutcomes(outcomes: Map<string, PlayOutcome>): void {
    for (const u of this.songResults) u.record = outcomes.get(u.id) ?? null;
    this.emit("ranking");
  }

  /** 消せる記録（前回順位か合計点数）があるか */
  get hasRecords(): boolean {
    return this.songsInTotal > 0 || [...this.members.values()].some((m) => m.previousRank !== null);
  }

  /** これから出す人の数 */
  get rankingQueueLength(): number {
    return this.rankingQueue.reduce((n, step) => n + step.users.length, 0);
  }

  /** 上位から順に並べた参加者を、出す順の区切りにして、出し始める */
  private startRankingSteps(ordered: User[]): void {
    const steps = rankingSteps(ordered);
    this.rankingQueue = this.reverseRank ? steps.reverse() : steps;
    this.nextRankingAt = this.now() + (this.rankingQueue[0]?.delayMs ?? 1000);
  }

  /** ランキングを 1 人ずつ出している最中か */
  get rankingInProgress(): boolean {
    return this.nextRankingAt !== null;
  }

  private rankingTick(): void {
    while (this.nextRankingAt !== null && this.now() >= this.nextRankingAt) {
      const next = this.rankingQueue.shift();
      if (next) {
        // 区切りの中は上位が先。新しいものを先頭に置くので、下位から順に先頭へ入れる
        for (const u of [...next.users].reverse()) this.rankedUsers.unshift(u);
        this.rankedSteps.unshift(next);
        this.nextRankingAt += this.rankingQueue[0]?.delayMs ?? next.delayMs;
        // 1 位が入っていればその人（紙吹雪などの合図）。なければ区切りのいちばん上位
        this.lastRevealed = next.users.find((u) => this.displayRank(u) === 1) ?? next.users[0];
        this.emit("ranking");
        this.emit("reveal");
      } else {
        this.nextRankingAt = null;
        this.showVersionInformation();
        this.emit("rankingEnd");
      }
    }
  }

  // ---- ログ ----

  addMessage(no: number, message: string, kind: MessageKind): void {
    const s = this.settings;
    if (
      kind === MessageKind.None ||
      (kind === MessageKind.System && s.showPointMessages) ||
      (kind === MessageKind.Filtered && s.showFilteredMessages) ||
      (kind === MessageKind.Other && this.showOtherMessages) ||
      (kind === MessageKind.NameEntry && s.showNameEntryMessages)
    ) {
      // コメントでないお知らせ（番号 0。アプリ名とバージョンなど）は、番号を付けない（Web 版で変更。Windows 版は「0: 」を付ける）
      this.messages.push(no === 0 ? message : `${no}: ${message}`);
      this.emit("messages");
    }
  }

  clearMessages(): void {
    this.messages.length = 0;
    this.emit("messages");
  }

  private truncateOldMessages(count: number): void {
    if (this.messages.length > count) {
      this.messages.splice(0, this.messages.length - count);
      this.emit("messages");
    }
  }

  /** 直近 7 件のログにバージョン情報がなければ追加する */
  showVersionInformation(): void {
    const info = `${APP_TITLE} ${APP_VERSION}`;
    if (this.messages.slice(-7).includes(info)) return;
    this.addMessage(0, info, MessageKind.None);
  }

  recommendDisablingCommentFilter(): void {
    this.addMessage(
      0,
      "コメントフィルターが有効になっていると、歌詞によってはコメントできません。もし有効になっている場合は、ニコニコ生放送の配信設定画面から無効化してください。",
      MessageKind.None,
    );
  }

  // ---- フォントサイズ・表示行数 ----

  canChangeFontSize(key: "messageFontSize" | "lyricFontSize" | "rankingFontSize", d: number): boolean {
    const v = this.settings[key] + d;
    return v > LIMITS.minFontSizeExclusive && v <= LIMITS.maxFontSize;
  }

  changeFontSize(key: "messageFontSize" | "lyricFontSize" | "rankingFontSize", d: number): void {
    if (this.canChangeFontSize(key, d)) this.updateSettings({ [key]: this.settings[key] + d });
  }
}

/** .NET の Nullable の比較（null は値より小さい） */
function compareNullable(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : -1;
  if (b === null) return 1;
  return a - b;
}

/**
 * ランキングを出す区切り（Web 版で追加）。
 * single は 1 人ずつ、group は何人かを 1 行にまとめ、rest は人数だけの 1 行（下位は名前を出さない）
 */
export interface RankingStep {
  kind: "single" | "group" | "rest";
  /** 上位が先 */
  users: User[];
  /** 前の区切りから、これを出すまでの時間（ミリ秒） */
  delayMs: number;
}

/** 1 人ずつ出すのは、参加者がこの人数までのとき（1 人 1 秒で 30 秒） */
export const RANKING_ALL_SINGLE = 30;
/** 参加者が多いとき、1 人ずつ出す上位の人数 */
export const RANKING_TOP_SINGLE = 10;
/** 名前を出すのはこの順番まで。ここから下は人数だけ（画面に見えるのは 10 行ほどなので、それ以上出しても押し出されて見えない） */
export const RANKING_NAMED = 50;
/** まとめた行に入れる人数 */
export const RANKING_GROUP_SIZE = 2;
/** まとめた行を出す間隔（ミリ秒） */
const RANKING_GROUP_DELAY_MS = 800;

/**
 * 上位から順に並べた参加者を、出す区切りにする（上位が先）。
 * 30 人までは 1 人 1 秒（最大 30 秒）。31 人からは、上位 10 人を 1 人 1 秒、50 番目までを 2 人ずつ 0.8 秒、
 * 51 番目からは「51 位以下 ○ 人」の 1 行にまとめる（最大 10 + 20 × 0.8 + 0.5 = 26.5 秒）。全体は 30 秒を超えない。
 * 1 行に並べるのは 2 人まで（3 人以上だと、名前が数文字しか見えない）
 */
export function rankingSteps(ordered: readonly User[]): RankingStep[] {
  if (ordered.length <= RANKING_ALL_SINGLE) return ordered.map((u) => ({ kind: "single", users: [u], delayMs: 1000 }));
  const steps: RankingStep[] = ordered.slice(0, RANKING_TOP_SINGLE).map((u) => ({ kind: "single", users: [u], delayMs: 1000 }));
  const named = ordered.slice(RANKING_TOP_SINGLE, RANKING_NAMED);
  for (let i = 0; i < named.length; i += RANKING_GROUP_SIZE) {
    steps.push({ kind: "group", users: named.slice(i, i + RANKING_GROUP_SIZE), delayMs: RANKING_GROUP_DELAY_MS });
  }
  const rest = ordered.slice(RANKING_NAMED);
  if (rest.length > 0) steps.push({ kind: "rest", users: rest, delayMs: 500 });
  return steps;
}
