/**
 * 手書きの線を「Apple Pencil で書いた手応え」に近づけるための部品（大王 2026-10-14
 * 「备忘录相当丝滑，OCR 的签名页用 Apple Pencil 2 写没有反馈感，总有断档」）。
 *
 * <p>断档の原因は 3 つあり、どれも画面の外からは見えない:</p>
 * <ol>
 *   <li><b>点を捨てていた。</b>Pencil は毎秒 240 点を報告するが、pointermove は画面の
 *       描画周期（60/120Hz）に束ねて届く。束ねられた点は {@code getCoalescedEvents()} で
 *       しか取れず、従来は最後の 1 点だけを使っていた → 速く書くと線が折れ線になる。</li>
 *   <li><b>短い画が消えていた。</b>押して離すだけ（点・濁点・はね）は move が来ないので
 *       何も描かれなかった。</li>
 *   <li><b>iPadOS の「スクリブル」が筆を横取りする。</b>pointercancel で画が途中で切れる。
 *       これは {@link blockSystemTouchHandling} が受け持つ。</li>
 * </ol>
 *
 * <p>描き方は 1 か所（{@link drawInkStroke} と {@link drawInkSegment}）。書いている最中と
 * 「一画戻す」の描き直しが同じ式を通るので、戻した後に線の顔が変わらない。</p>
 */

/** p（筆圧）が無い筆跡（手書きの氏名欄）は 0 として扱う */
export interface InkPoint { x: number; y: number; p?: number }

/** 1 つの入力サンプル（束ねられた pointermove の 1 点） */
export interface InkSample { clientX: number; clientY: number; pressure: number; timeStamp: number }

type InkEventLike = InkSample & {
  getCoalescedEvents?: () => readonly InkSample[];
};

/**
 * pointermove 1 回分に束ねられた点を全部返す（古い順）。対応しない端末では本体 1 点。
 *
 * <p>⚠️ <b>pointerId で絞らない。</b>iOS Safari 18.2 の初期実装は束ねた点に pointerId と
 * target を付けない（Flutter が回避策を入れた既知の不具合）。絞ると全部捨てることになる。</p>
 */
export function coalescedSamples(e: InkEventLike): readonly InkSample[] {
  let list: readonly InkSample[] = [];
  try { list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []; } catch { list = []; }
  return list.length > 0 ? list : [e];
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** 署名欄の線の太さ。指で筆圧 0 が来る端末でも線が消えないよう下限 1.5（従来と同じ式） */
export function signatureInkWidth(p: number): number {
  return 1.5 + clamp01(p) * 4.5;
}

/** 記録する数値の桁を揃える（0.1px・0.1ms・筆圧 3 桁）。点が 4 倍に増えても送信量が後端の上限に届かないように */
export function roundInk(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

type Ctx = Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'stroke' | 'arc' | 'fill'>
  & { lineWidth: number; fillStyle: CanvasRenderingContext2D['fillStyle'] };

const mid = (a: InkPoint, b: InkPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** i 番目の点で終わる区間の太さ。前後 3 点の筆圧を均す（筆圧の跳ねで線が節くれ立たない） */
function segmentWidth(points: readonly InkPoint[], i: number, widthOf: (p: number) => number): number {
  const a = points[Math.max(0, i - 2)]!.p ?? 0, b = points[i - 1]!.p ?? 0, c = points[i]!.p ?? 0;
  return widthOf((a + b + c) / 3);
}

/** 押した瞬間の点。押して離すだけの画（点・濁点）もこれで残る */
export function drawInkDot(ctx: Ctx, point: InkPoint, widthOf: (p: number) => number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(point.x, point.y, widthOf(point.p ?? 0) / 2, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 点 i が届いたときに描き足す 1 区間。隣り合う点の<b>中点どうし</b>を、間の点を制御点にした
 * 二次曲線で結ぶ（折れ線にしない）。i ≥ 1。
 */
export function drawInkSegment(ctx: Ctx, points: readonly InkPoint[], i: number, widthOf: (p: number) => number): void {
  if (i < 1 || i >= points.length) return;
  const prev = points[i - 1]!;
  const from = i === 1 ? points[0]! : mid(points[i - 2]!, prev);
  const to = mid(prev, points[i]!);
  ctx.lineWidth = segmentWidth(points, i, widthOf);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.quadraticCurveTo(prev.x, prev.y, to.x, to.y);
  ctx.stroke();
}

/**
 * 画の先端（最後の中点 → 最後の点）。書いている最中は仮描きの層へ毎回描き直し、離したら本描きの層へ 1 度だけ描く。
 *
 * <p>🔴 <b>端末の予測点（getPredictedEvents）へは伸ばさない</b>（大王 2026-10-29 動画「越改越差・一跳一跳」）。
 * Chrome は pointermove のほぼ毎回に予測点を付け、速い画では筆先より 24〜58px 先まで直線を引いては
 * 次の事件で消していた —— 墨が光標の前へ飛び出して縮む「跳ね」と、曲がり角の直線の正体。
 * 先端は実際に来た点で止める。</p>
 */
export function drawInkTail(ctx: Ctx, points: readonly InkPoint[], widthOf: (p: number) => number): void {
  const n = points.length;
  if (n < 2) return;
  const last = points[n - 1]!;
  const from = mid(points[n - 2]!, last);
  ctx.lineWidth = segmentWidth(points, n - 1, widthOf);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

/** 1 画を丸ごと描く（描き直し・一画戻す用）。書いている最中と同じ線になる */
export function drawInkStroke(ctx: Ctx, points: readonly InkPoint[], widthOf: (p: number) => number, color: string): void {
  if (points.length === 0) return;
  drawInkDot(ctx, points[0]!, widthOf, color);
  for (let i = 1; i < points.length; i++) drawInkSegment(ctx, points, i, widthOf);
  drawInkTail(ctx, points, widthOf);
}

/**
 * iPadOS の「スクリブル」とスクロールに筆を渡さない。
 *
 * <p>🔴 {@code touch-action: none} だけでは足りない —— スクリブルが Pencil の入力を
 * 文字入力として拾いにいき、速く書いた画が pointercancel で途中から消える（断档の正体の 1 つ）。
 * touchstart/touchmove を<b>受け身でない</b>聞き手で止める必要があり、React の onTouchMove は
 * 根で受け身登録されるので使えない。pointer 系の事件は止まらない。</p>
 *
 * @returns 外すための関数
 */
export function blockSystemTouchHandling(el: HTMLElement): () => void {
  const stop = (e: Event) => { if (e.cancelable) e.preventDefault(); };
  el.addEventListener('touchstart', stop, { passive: false });
  el.addEventListener('touchmove', stop, { passive: false });
  return () => {
    el.removeEventListener('touchstart', stop);
    el.removeEventListener('touchmove', stop);
  };
}
