/**
 * 設定（Windows 版 My.Settings の移植）。ブラウザの localStorage に保存する。
 */

export interface Settings {
  showNameEntryMessages: boolean;
  showPointMessages: boolean;
  showFilteredMessages: boolean;
  /** この文字で始まるコメントを表示する。空なら全コメント */
  displayCommentPattern: string;
  /** 色付きで表示するユーザー ID（コンマ区切り） */
  highlightUsers: string;
  messageFontSize: number;
  lyricFontSize: number;
  rankingFontSize: number;
  /** 歌詞・ランキング背景の不透明度 */
  bottomGridOpacity: number;
  recentLyricLineCount: number;
  volume: number;
  windowWidth: number;
  windowHeight: number;
  mediaStretch: "uniform" | "fill";
  showTimeOnLyricsGrid: boolean;
  singlePlayTextBoxFontSize: number;
  /** 画像・動画を右に分離し、代わりにグリーンバックを表示する */
  separateMedia: boolean;
  /** 分離表示時のクロマキー背景色（#rrggbb か、透明の "transparent"。既定は緑 #00ff00。Web 版で追加） */
  chromaColor: string;
  liveProgramId: string;
  showSinglePlayBar: boolean;
  showTestBar: boolean;
  /** ログ・歌詞・ランキングのフォント（空なら既定。Web 版で追加） */
  messageFontFamily: string;
  lyricFontFamily: string;
  rankingFontFamily: string;
  timeFontFamily: string;
  titleFontFamily: string;
  /** 文字の色（#rrggbb。Web 版で追加） */
  messageColor: string;
  lyricColor: string;
  /** 歌い終えた（ワイプした）部分の歌詞の色 */
  lyricSungColor: string;
  rankingColor: string;
  timeColor: string;
  titleColor: string;
  /** セットリストの欄を出す（Web 版で追加） */
  showSetlist: boolean;
  /** 演出（Web 版で追加） */
  showEffectsBar: boolean;
  /** 効果音の音量（0〜1） */
  effectVolume: number;
  /** 紙吹雪の量。low は画面の上のほうだけ */
  confettiAmount: "low" | "normal";
  /** ランキングを出す前にドラムロールを鳴らす */
  autoDrumroll: boolean;
  /** 1 位を出したらファンファーレを鳴らす */
  autoFanfare: boolean;
  /** 1 位を出したら紙吹雪を降らせる */
  autoConfetti: boolean;
  /** 数字キー（1〜5）で演出を出す */
  effectShortcuts: boolean;
  /** 開始前のカウントダウンの秒数（0 でしない） */
  countdownSeconds: number;
  /** 曲の再生が終わったあと、自動で終了してランキングを出すまでの待ち秒数（0 で自動終了しない） */
  autoStopDelaySeconds: number;
  /** プレイ中に上位 3 人を出す */
  showLiveTop: boolean;
  /** 配信用ウィンドウのタイトルとアドレス欄に出す文字（{曲名} は曲名に置き換える。空なら曲名） */
  broadcastCaption: string;
  /** 上位 3 人を、最後の歌詞を出す時刻のこの割合だけ手前で隠す（0 なら最後まで出す。ランキングの前に結果がわからないように） */
  liveTopHideRatio: number;
  /** プレイ中に参加人数を出す */
  showParticipantCount: boolean;
  /** 曲を読み込んだら、曲名・難易度・この曲の最高点を画面に出す */
  showSongInfo: boolean;
  /** 曲ごとの点数を記録する（このブラウザの中） */
  recordScores: boolean;
  /** ランキングに「自己ベスト」「最高点」の印を付ける */
  showRecordBadges: boolean;
  /** 1 曲ごとの採点結果を、このブラウザの中に自動で残す（src/plays.ts） */
  savePlays: boolean;
  /** 1 曲ごとの採点結果を、ファイルとして自動でダウンロードする */
  downloadPlays: boolean;
  /** 画面の操作ボタンを、画面の上（マウスを乗せたとき）ではなく横のパネルに出す（Web 版で追加） */
  showControlPanel: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  showNameEntryMessages: false,
  showPointMessages: false,
  showFilteredMessages: true,
  displayCommentPattern: "■",
  highlightUsers: "",
  messageFontSize: 16,
  lyricFontSize: 20,
  rankingFontSize: 20,
  bottomGridOpacity: 0.6,
  recentLyricLineCount: 3,
  volume: 0.5,
  windowWidth: 800,
  windowHeight: 450,
  mediaStretch: "uniform",
  showTimeOnLyricsGrid: true,
  singlePlayTextBoxFontSize: 12,
  separateMedia: false,
  chromaColor: "#00ff00",
  liveProgramId: "",
  showSinglePlayBar: false,
  showTestBar: false,
  showControlPanel: false,
  messageFontFamily: "",
  lyricFontFamily: "",
  rankingFontFamily: "",
  timeFontFamily: "",
  titleFontFamily: "",
  showSetlist: false,
  showEffectsBar: false,
  effectVolume: 0.6,
  confettiAmount: "low",
  autoDrumroll: false,
  autoFanfare: false,
  autoConfetti: true,
  effectShortcuts: false,
  countdownSeconds: 3,
  autoStopDelaySeconds: 0,
  showLiveTop: true,
  liveTopHideRatio: 0.2,
  broadcastCaption: "",
  showParticipantCount: true,
  showSongInfo: true,
  recordScores: true,
  showRecordBadges: true,
  savePlays: true,
  downloadPlays: false,
  messageColor: "#ffffff",
  lyricColor: "#ffffff",
  lyricSungColor: "#ffa500",
  rankingColor: "#ffffff",
  timeColor: "#ffffff",
  titleColor: "#ffffff",
};

/** 文字の色の設定と、その名前（設定の画面・テスト用） */
export const COLOR_KEYS = ["messageColor", "lyricColor", "lyricSungColor", "rankingColor", "timeColor", "titleColor"] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];

/** クロマキーの色の「透過」（OBS のブラウザソースで、背景を抜かずにそのまま重ねる。Web 版で追加） */
export const CHROMA_TRANSPARENT = "transparent";

/** クロマキーの色を整える。#rrggbb か "transparent"。そうでなければ null */
export function normalizeChroma(v: string): string | null {
  return v === CHROMA_TRANSPARENT ? v : normalizeColor(v);
}

/** #rrggbb なら小文字にして返す。そうでなければ null */
export function normalizeColor(v: string): string | null {
  return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}

export const LIMITS = {
  /** 開始時に残すログの件数 */
  recentMessagesCount: 100,
  /** ランキング表示にかける時間の上限（秒。Windows 版は 20 秒）。出し方は src/core/game.ts の rankingSteps で決めていて、これを超えないことをテスト（test/core.test.ts）で確かめる */
  durationSecondsLimitDisplayingRanking: 30,
  /** フォントサイズは 10 より大きく 34 以下 */
  minFontSizeExclusive: 10,
  maxFontSize: 34,
  maxRecentLyricLineCount: 10,
  minWindowWidth: 640,
  minWindowHeight: 360,
  maxWindowWidth: 3840,
  maxWindowHeight: 2160,
  /** 画面の基準の幅。表示内容はこの幅で組み、ウィンドウの大きさに合わせて拡大縮小する */
  referenceWidth: 640,
};

export const SIZE_PRESETS = ["800×450", "1280×720", "640×480"];
export const SINGLE_PLAY_FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32];

const KEY = "namatyping.settings";

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    const s = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      const v = saved[k];
      if (typeof v !== typeof DEFAULT_SETTINGS[k]) continue;
      if (typeof v === "number" && !Number.isFinite(v)) continue;
      (s as Record<string, unknown>)[k] = v;
    }
    const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const minFont = LIMITS.minFontSizeExclusive + 1;
    s.messageFontSize = clampInt(s.messageFontSize, minFont, LIMITS.maxFontSize);
    s.lyricFontSize = clampInt(s.lyricFontSize, minFont, LIMITS.maxFontSize);
    s.rankingFontSize = clampInt(s.rankingFontSize, minFont, LIMITS.maxFontSize);
    s.recentLyricLineCount = clampInt(s.recentLyricLineCount, 1, LIMITS.maxRecentLyricLineCount);
    s.windowWidth = clampInt(s.windowWidth, LIMITS.minWindowWidth, LIMITS.maxWindowWidth);
    s.windowHeight = clampInt(s.windowHeight, LIMITS.minWindowHeight, LIMITS.maxWindowHeight);
    s.bottomGridOpacity = clamp(s.bottomGridOpacity, 0, 1);
    s.volume = clamp(s.volume, 0, 1);
    s.effectVolume = clamp(s.effectVolume, 0, 1);
    if (!SINGLE_PLAY_FONT_SIZES.includes(s.singlePlayTextBoxFontSize)) s.singlePlayTextBoxFontSize = DEFAULT_SETTINGS.singlePlayTextBoxFontSize;
    if (s.mediaStretch !== "uniform" && s.mediaStretch !== "fill") s.mediaStretch = DEFAULT_SETTINGS.mediaStretch;
    for (const k of COLOR_KEYS) s[k] = normalizeColor(s[k]) ?? DEFAULT_SETTINGS[k];
    s.chromaColor = normalizeChroma(s.chromaColor) ?? DEFAULT_SETTINGS.chromaColor;
    if (s.confettiAmount !== "low" && s.confettiAmount !== "normal") s.confettiAmount = DEFAULT_SETTINGS.confettiAmount;
    if (![0, 3, 5].includes(s.countdownSeconds)) s.countdownSeconds = DEFAULT_SETTINGS.countdownSeconds;
    if (![0, 3, 5, 10].includes(s.autoStopDelaySeconds)) s.autoStopDelaySeconds = DEFAULT_SETTINGS.autoStopDelaySeconds;
    if (![0, 0.1, 0.2, 0.3, 0.5].includes(s.liveTopHideRatio)) s.liveTopHideRatio = DEFAULT_SETTINGS.liveTopHideRatio;
    return s;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できなくても動作は続ける
  }
}

/** 「800×450」「800x450」などを幅と高さにする。範囲外は丸める */
export function parseSize(text: string): { width: number; height: number } | null {
  const m = /^\s*(\d+)\s*[×xX*＊]\s*(\d+)\s*$/.exec(text.normalize("NFKC"));
  if (!m) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return {
    width: clamp(Number(m[1]), LIMITS.minWindowWidth, LIMITS.maxWindowWidth),
    height: clamp(Number(m[2]), LIMITS.minWindowHeight, LIMITS.maxWindowHeight),
  };
}
