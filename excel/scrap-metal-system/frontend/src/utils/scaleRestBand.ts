import type { RailWeighing } from './railCheckout';

/**
 * 元の配置（既定）の秤台条が、取数の終わった後に出す「この伝票の計量」の灰の条（裁定 296・大王 2026-11-19 問答卡・草稿 Bb5jWyMxwVu3TzvniZCHvC）。
 * いつ出すかは新しい配置と同じ `utils/railCheckout.scaleCardPhase` だけが決める（両方の配置が同じ時に退き、同じ時に戻る）。
 * ここは「何を並べるか」だけ —— 数は伝票の明細から `railWeighing` が足したもの。秤の実時の読み値は使わない。
 *
 * - Q1「A」: 読み値の格に<b>この伝票の正味</b>（灰の字・「正味」と書く・青にしない）
 * - Q2: 鎖定した伝票（印刷済・記入済・作廃）も同じ灰の条で、札は「この伝票」・「もう一度量る」は無い（先に「編集に戻す」）
 */
export interface ScaleRestBandView {
  mode: 'rest' | 'locked';
  /** 読み値の格に出す正味（kg の行があれば kg・無ければ最初の単位） */
  net: { quantity: number; unit: string };
  /** 他の単位の正味（kg 以外が混ざる伝票）。中の一行の後ろに足す */
  moreNet: { quantity: number; unit: string }[];
  gross: number;
  tare: number;
  /** 引き（ダスト・重量引き）。0 なら式に書かない */
  deduct: number;
  /** 大秤から何回・手で何回（印の無い伝票＝開き直した物は null：数えられないので言わない） */
  source: { scale: number; manual: number } | null;
  lines: number;
  /** 「もう一度量る」を出すか（まだ直せる伝票だけ） */
  wake: boolean;
  /**
   * ② 小秤の単で退いている（大王 2026-12-05 D 稿 7BtAJkyZ）: 札は「この伝票」・一行は「手入力 N 回・大秤は読んでいません」。
   * 言い切れる時だけ（`railCheckout.scaleRestSmall`）。他は null
   */
  small: { typed: number } | null;
}

export function scaleRestBandView(w: RailWeighing, mode: 'rest' | 'locked', small: { typed: number } | null = null): ScaleRestBandView {
  const main = w.net.find(n => n.unit === 'kg') ?? w.net[0] ?? { unit: 'kg', quantity: 0 };
  return {
    mode,
    net: main,
    moreNet: w.net.filter(n => n !== main),
    gross: w.gross,
    tare: w.tare,
    deduct: w.deduct,
    source: w.source,
    lines: w.lines,
    wake: mode === 'rest',
    small: mode === 'rest' ? small : null,
  };
}
