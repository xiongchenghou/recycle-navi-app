import { encodeScreenEvents } from './counterScreenCodec';
import type { ScreenChunkIn, ScreenDirective } from '../api/counterScreen';

/** rrweb の FullSnapshot（@rrweb/types EventType.FullSnapshot = 2） */
const FULL_SNAPSHOT = 2;

export interface RecordedEvent {
  type: number;
  timestamp: number;
}

/**
 * OCR 端末の画面の束ね役（大王 2026-10-16）。rrweb が吐いた事象を溜め、{@link flush} で 1 束にして送る。
 *
 * <p>🔴 <b>順番を崩さない</b>: 送信は 1 本ずつ。失敗した束は捨てずに次回まとめて送り直す
 * （途中の束が欠けると観る側の再生が壊れる）。溜まりすぎたら（電波が長く切れた）溜めを捨てて
 * {@code requestFullSnapshot} を呼ぶ —— 新しい全体スナップショットから観る側がやり直せる。</p>
 *
 * <p>🔴 <b>客の操作を止めない</b>: ここで起きた失敗は全部握りつぶす。画面中継は観る側の便利であって、
 * 端末の業務ではない（「宁可错了也不能挡营业」）。</p>
 */
export class ScreenChunker {
  private buffer: RecordedEvent[] = [];
  private seq = 0;
  private sending = false;

  constructor(
    readonly pageId: string,
    private readonly send: (chunk: ScreenChunkIn) => Promise<ScreenDirective | void | undefined>,
    private readonly requestFullSnapshot: () => void,
    private readonly maxBuffered = 5000,
    /** 後端が「録らなくてよい」と答えたら呼ぶ（管理者が止めた・容量の上限） */
    private readonly onStop: (d: ScreenDirective) => void = () => {},
  ) {}

  push(event: RecordedEvent): void {
    this.buffer.push(event);
    if (this.buffer.length > this.maxBuffered) {
      // 長い断線。古い分は諦め、次の全体スナップショットからやり直す
      this.buffer = [];
      try { this.requestFullSnapshot(); } catch { /* 中継は業務を止めない */ }
    }
  }

  get pending(): number {
    return this.buffer.length;
  }

  async flush(): Promise<void> {
    if (this.sending || this.buffer.length === 0) return;
    this.sending = true;
    const batch = this.buffer;
    this.buffer = [];
    try {
      const { encoding, payload } = await encodeScreenEvents(batch);
      const directive = await this.send({
        pageId: this.pageId,
        seq: this.seq,
        hasFullSnapshot: batch.some((e) => e.type === FULL_SNAPSHOT),
        firstTs: batch[0].timestamp,
        lastTs: batch[batch.length - 1].timestamp,
        encoding,
        payload,
      });
      this.seq += 1;
      if (directive && directive.record === false) {
        // 受け取られていない。溜めも捨てる（録画をやめるので送り直さない）
        this.buffer = [];
        try { this.onStop(directive); } catch { /* 中継は業務を止めない */ }
      }
    } catch {
      // 送れなかった束は前へ戻す（順番を保つ）
      this.buffer = batch.concat(this.buffer);
    } finally {
      this.sending = false;
    }
  }
}

export function newPageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // 古い Safari（randomUUID は 15.4〜）
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
