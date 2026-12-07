/**
 * 採点結果の自動公開（Web 版で追加）
 *
 * 番組に接続して遊んだ曲を「参加者に公開」すると、その放送では、曲を終えるたびに自動で公開する。
 * 「採点結果」のダイアログのチェックで外せる。外した放送では、手で公開しても自動ではオンに戻さない。
 * 別の番組に接続し直すと、その番組ではオフから始める（オンにした番組を覚えているだけ）。
 *
 * 曲を終えたときに送る中身を預かり、ランキングを出し終えてから送る（出している途中に結果のページが見られないように）。
 * 出し終える前に次の曲を始めたら、そのときに送る。預かった中身は採点した時点のものなので、次の曲が始まっても変わらない。
 */
export class AutoPublish<Job> {
  /** 自動で公開する番組（なければ null） */
  private program: string | null = null;
  /** チェックを外した番組。手で公開しても、自動ではオンにしない */
  private declined: string | null = null;
  private pending: Job | null = null;

  /** この番組で自動で公開するか */
  isOn(program: string | undefined): boolean {
    return !!program && this.program === program;
  }

  /** 手で公開できた。その番組で外していなければ自動の公開をオンにする。オンにしたら true */
  published(program: string | undefined): boolean {
    if (!program || this.program === program || this.declined === program) return false;
    this.program = program;
    return true;
  }

  /** チェックを入れた・外した */
  set(program: string, on: boolean): void {
    if (!program) return;
    if (on) {
      this.program = program;
      if (this.declined === program) this.declined = null;
    } else {
      if (this.program === program) this.program = null;
      this.declined = program;
      this.pending = null;
    }
  }

  /** 送る中身を預かる（前に預かったものがあれば置き換える） */
  hold(job: Job): void {
    this.pending = job;
  }

  /** 預かった中身を取り出す（なければ null） */
  take(): Job | null {
    const job = this.pending;
    this.pending = null;
    return job;
  }

  /** 預かった中身を捨てる（手で公開したときなど） */
  clear(): void {
    this.pending = null;
  }
}
