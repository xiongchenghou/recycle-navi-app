/**
 * 「いま客の指が画面に触れているか」の見張り（大王 2026-10-16「签名绝对不能卡…任何时候都不能卡」）。
 *
 * <p>画面中継の重い仕事（全体スナップショット・束の圧縮・送信）は、<b>指が離れて少し経ってから</b>しかやらない。
 * 署名は一筆ごとに指を離すので、離れた直後にすぐ始めると次の一筆の書き出しに重なる —— だから
 * {@link QUIET_MS} 待つ。指が触れている間に溜まるのは rrweb の小さな事象だけ。</p>
 */
export const QUIET_MS = 800;
/**
 * 小さな束を送るだけなら、この短い間で足りる（大王 2026-10-18「有点滞后」→ 提速を承認）。
 * 署名・手書きの頁と、全体スナップショット（重い仕事）は従来どおり {@link QUIET_MS} を待つ。
 */
export const QUIET_FAST_MS = 300;

/** 束を送ってよい静けさ。署名・手書きの頁（paused）は従来どおり長く待つ —— 署名の手触りは変えない */
export function flushQuietMs(paused: boolean): number {
  return paused ? QUIET_MS : QUIET_FAST_MS;
}

export class TouchGate {
  private readonly down = new Set<number>();
  private lastUp = -Infinity;

  pointerDown(id: number): void {
    this.down.add(id);
  }

  pointerUp(id: number, now: number): void {
    this.down.delete(id);
    this.lastUp = now;
  }

  /** 端末が隠れた・指を見失ったときの保険（pointerup が来ないまま固まらない） */
  reset(now: number): void {
    this.down.clear();
    this.lastUp = now;
  }

  get touching(): boolean {
    return this.down.size > 0;
  }

  isQuiet(now: number, quietMs: number = QUIET_MS): boolean {
    return this.down.size === 0 && now - this.lastUp >= quietMs;
  }
}
