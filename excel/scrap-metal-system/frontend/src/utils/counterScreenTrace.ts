import type { CounterNoFrameReason } from './counterIdRead';

/**
 * 受付平板の「後から追うための印」を、画面中継の録画（rrweb の Custom 事象）へ積む口。
 *
 * <p>🔴 <b>新しい後端の端点は開けない</b>（2026-10-17 1.1 依頼・総司令の方針）。画面中継は既に
 * 端末 → 後端の通路を持っていて、「署名中」「生存」の印も同じ形で載っている。ここはその録画へ
 * 印を 1 つ足すだけの母線で、録画の部品（{@code useCounterScreenRecorder}）が聞いて積む。</p>
 *
 * <p>⚠️ 録画が止まっている間（管理者が止めた・rrweb を読み込む前）に出した印は<b>どこにも残らない</b>。
 * 中継は業務を止めないので、ここも失敗を握りつぶす。⚠️ 印には<b>機械の語だけ</b>を入れる（氏名・住所・番号は入れない）。</p>
 */
type Listener = (tag: string, payload: Record<string, string | number | boolean>) => void;
const listeners = new Set<Listener>();

export function traceScreen(tag: string, payload: Record<string, string | number | boolean> = {}): void {
  for (const fn of listeners) {
    try { fn(tag, payload); } catch { /* 中継は業務を止めない */ }
  }
}

export function onScreenTrace(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * 証件が読めなかった（NO_FRAME）便の印の名前。
 *
 * <p>🔴 <b>「テスト用：読めなかった」の釦は別の印にする</b> —— あの釦は撮らずに NO_IMAGE と同じ道を通すので、
 * 同じ名前にすると「カメラから映像が来ていない」の本物の数にテストの押下が混ざる。</p>
 */
export function noFrameTraceTag(reason: CounterNoFrameReason, testButton: boolean): string {
  if (testButton) return 'id-read:no-frame:test-button';
  return reason === 'NOT_CROPPED' ? 'id-read:no-frame:not-cropped' : 'id-read:no-frame:no-image';
}
