/**
 * 「接続中／離線」は後端から返事が来たかどうかだけで決める（④ 2026-11-17）。
 * 前は「未同期を送った結果」で決めていたので、未同期 0 件だと 1 本も送らず、後端が止まっていても「接続中」のままだった。
 * 返事が来た（401・404・500 も含む）＝つながっている。網が無い・本機の小服務が 502/503/504 を返した＝離線。
 */
export const GATEWAY_DOWN = new Set([502, 503, 504]);

export interface Reach { report: (ok: boolean) => void; readonly ok: boolean | undefined }

/** 状態が変わったときだけ知らせる（同じ状態の連続では表示を書き換えない） */
export function createReach(onChange: (ok: boolean, was: boolean | undefined) => void): Reach {
  let cur: boolean | undefined;
  return {
    report(ok: boolean) {
      if (ok === cur) return;
      const was = cur;
      cur = ok;
      onChange(ok, was);
    },
    get ok() { return cur; },
  };
}
