/**
 * 署名欄の案内の置き方（大王 2026-10-11 草稿 ③ → 改版 2）。
 *
 * <p>🔴 改版 2（大王「提示一直在显示会影响客户签字效果，客户只敢在下面空白处签字，势必签字会变小」）:
 * <b>枠の中には大きな文字を置かない</b>。中に在るのは下線と、お手本が消えた後の薄い「ここにお名前を」だけ。
 * お手本は枠の上の小窓で一回だけ（2026-10-27・counterSignMiniDemo）。</p>
 *
 * <p>🔴 下線も案内も<b>画面に描くだけ</b>で、canvas には描かない。保存する署名の画像に入らない。</p>
 */
export interface SignPadLayout {
  /** 署名の下線の高さ（枠の上端から px） */
  baselineY: number;
}

export function signPadLayout(box: { width: number; height: number }): SignPadLayout {
  return { baselineY: Math.round(box.height * 0.78) };
}
