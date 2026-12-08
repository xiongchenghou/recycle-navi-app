/**
 * 面板が開いて網もある間に、台帳へ手で書いた伝票を送る（#1690 線上実測②）。
 * 前は起動・来網・保存のときしか補発しなかった → 手書きの伝票は関簿して開き直すまで送られず、
 * 面板は「すべて系統に入っています」と言っていた。
 * 大王 11-24 裁定: 手を止めて 30 秒（その伝票の行が 30 秒変わらない）で自動で送る。それまで面板は「未送信」と言う。
 * 書き途中で 30 秒止まれば途中の伝票が送られる（直しは Web で）—— 裁定の代価として承知済み。
 */
import { isPendingRow, PENDING, type Row } from './ledger';

export const HAND_IDLE_MS = 30_000;

/** 人が書く列（式の列は見ない）。指紋に使う */
const COLS = ['日付', '区分', '支払', '車号', '顧客入力', '品名', '総重量', '皮重', 'ダスト率入力', '重量引', '単価入力', '備考'] as const;

/** 送っていない手書きの伝票: 番号 → 中身の指紋（行数と人が書く列） */
export function handSlips(rows: Row[]): Map<string, string> {
  const out = new Map<string, string[]>();
  for (const r of rows) {
    if (r.状態 === PENDING || !isPendingRow(r)) continue; // 未同期（面板が書いた行）は今までどおり補発が受ける
    const no = String(r.伝票番号).trim();
    const sig = COLS.map((c) => String((r as Record<string, unknown>)[c] ?? '')).join('\u0001');
    out.set(no, [...(out.get(no) ?? []), sig]);
  }
  return new Map([...out].map(([k, v]) => [k, v.join('\u0002')]));
}

export class HandWatch {
  private seen = new Map<string, { sig: string; since: number }>();
  private ready = new Set<string>();
  constructor(private readonly idleMs: number) {}

  get count() { return this.seen.size; }

  /**
   * 今の手書きの伝票を見せる。idleMs 変わっていない伝票の番号を返す（送るのはその伝票だけ）。送ると決めた伝票は数え直す。
   * A 差し戻し①: 前は「どれか 1 枚が 30 秒」で補発を回し、書いている途中の別の手書きまで送っていた
   */
  observe(slips: Map<string, string>, now: number): Set<string> {
    for (const k of [...this.seen.keys()]) if (!slips.has(k)) this.seen.delete(k);
    const ready = new Set<string>();
    for (const [k, sig] of slips) {
      const s = this.seen.get(k);
      if (!s || s.sig !== sig) { this.seen.set(k, { sig, since: now }); continue; }
      if (now - s.since >= this.idleMs) { ready.add(k); s.since = now; }
    }
    this.ready = ready;
    return ready;
  }

  /**
   * 補発で送らない手書きの伝票（見えていて、最後の見回りで「30 秒たった」にならなかったもの）。
   * 見回り以外の補発（保存・来網・20 秒ごと）にも渡す。起動したては空＝開き直したら前のとおり全部送る
   */
  held(): Set<string> {
    return new Set([...this.seen.keys()].filter((k) => !this.ready.has(k)));
  }
}

/** 面板・大窓の同期の欄に足す字（無ければ空） */
export function handText(n: number): string {
  return n ? `手書き 未送信 ${n} 枚（書き終えて 30 秒で送ります）` : '';
}
