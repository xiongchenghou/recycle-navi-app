/**
 * ページ遷移エフェクトの唯一のデータソース。
 *
 * <p>この画面群には描画テストが1本も無いので、判定を JSX に埋めると誰も守れない。
 * 効果の一覧・class 名・時間・既定値・消毒は全部ここに置き、vitest で固定する
 * （{@code pageTransition.test.ts} と {@code pageTransition.guard.test.ts}）。</p>
 *
 * <h3>効果を足すときの3つの規則（破ると静かに壊れる）</h3>
 * <ol>
 *   <li><b>正方向へはみ出さない。</b> 動く枠の親（Layout.tsx の main）は overflow:auto
 *       なので、下・右へずらすと可滚动区域が広がり、その数百 ms だけスクロールバーが出る。
 *       正好一屏の開単画面ではそれが縦揺れになる。実測値:
 *       translateY(+10px) は scrollHeight 200→210、translateX(+26px) は scrollWidth 400→426。
 *       負方向・内向き（scale 1未満）・filter・clip-path は増やさない。</li>
 *   <li><b>animation-fill-mode を付けない。</b> 遅延が無いので backwards は元々不要で、
 *       付けなければ終了後に transform / filter / clip-path が自動で none へ戻る。
 *       終端に残ると、その要素が position:fixed の包含ブロックであり続け、
 *       portal 化していないモーダル（components/ui/Modal.tsx を参照）がずれ続ける。</li>
 *   <li><b>色を足さない。</b> 遷移は「動き」であって「色」ではない（配色憲法）。</li>
 * </ol>
 * <p>1 と 3 は guard テストが CSS の中身を読んで機械的に落とす。</p>
 */

export type PageTransitionId =
  | 'none'
  | 'fade'
  | 'fall'
  | 'zoom'
  | 'slide'
  | 'blur'
  | 'wipe'
  | 'flip';

export interface PageTransition {
  id: PageTransitionId;
  /** 設定画面に出る名前 */
  label: string;
  /** 設定画面に出る説明 */
  description: string;
  /** 付与する class。'none' だけ空文字（DOM に何も足さない） */
  className: string;
  /** 再生時間。設定画面の表示と CSS の実値が一致することを guard テストが担保する */
  durationMs: number;
}

/**
 * 表示順 = 設定画面の並び順。弱い順に並べる。
 * 先頭は必ず 'none'（切る入口がいちばん見つけやすい場所に居るべき）。
 */
export const PAGE_TRANSITIONS: readonly PageTransition[] = [
  {
    id: 'none',
    label: 'なし',
    description: '遷移の演出を切ります。',
    className: '',
    durationMs: 0,
  },
  {
    id: 'fade',
    label: 'フェード',
    description: '淡く入るだけ。ほぼ無感で、日常の速さを一切削りません。',
    className: 'pt-fade',
    durationMs: 160,
  },
  {
    id: 'fall',
    label: 'フォール',
    description: '上からすっと収まります。控えめですが動いたことは分かります。',
    className: 'pt-fall',
    durationMs: 220,
  },
  {
    id: 'zoom',
    label: 'ズーム',
    description: '少し奥から手前へ。「進む」感触が出ます。',
    className: 'pt-zoom',
    durationMs: 240,
  },
  {
    id: 'slide',
    label: 'スライド',
    description: '左から滑り込みます。メニュー側から出てくるので方向が腑に落ちます。',
    className: 'pt-slide',
    durationMs: 260,
  },
  {
    id: 'blur',
    label: 'ブラー',
    description: 'ぼけから合焦へ。柔らかいが「変わった」と明確に分かります。',
    className: 'pt-blur',
    durationMs: 280,
  },
  {
    id: 'wipe',
    label: 'ワイプ',
    description: '上から下へ拭き出します。かなり派手です。',
    className: 'pt-wipe',
    durationMs: 300,
  },
  {
    id: 'flip',
    label: 'フリップ',
    description: '奥へ傾いた面が起き上がります。いちばん華やかです。',
    className: 'pt-flip',
    durationMs: 320,
  },
] as const;

/** 既定値（大王選定 2026-08-14 — 試作台で7種を見比べたうえで「ブラー」）*/
export const DEFAULT_PAGE_TRANSITION: PageTransitionId = 'blur';

/**
 * 保存値を安全な id へ寄せる。
 *
 * <p><b>消毒は復元側が本体。</b> useLayoutStore は persist に version も migrate も
 * 持たないので、昔の版で保存された・あるいは将来消した id が localStorage に
 * 残り続ける。ここで既定へ落とさないと、その端末はアプリを更新しても直らない。</p>
 */
export function sanitizePageTransition(raw: unknown): PageTransitionId {
  if (typeof raw !== 'string') return DEFAULT_PAGE_TRANSITION;
  const hit = PAGE_TRANSITIONS.find(t => t.id === raw);
  return hit ? hit.id : DEFAULT_PAGE_TRANSITION;
}

/** 保存値から実際に付ける class を得る。'none' と不正値は空文字 */
export function pageTransitionClass(raw: unknown): string {
  const id = sanitizePageTransition(raw);
  return PAGE_TRANSITIONS.find(t => t.id === id)!.className;
}

/** 保存値から効果の定義そのものを得る（設定画面の表示用） */
export function pageTransitionOf(raw: unknown): PageTransition {
  const id = sanitizePageTransition(raw);
  return PAGE_TRANSITIONS.find(t => t.id === id)!;
}
