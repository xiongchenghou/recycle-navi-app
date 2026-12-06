/**
 * 法定台帳を刷るときの抽出条件。<b>判断はここに置き、画面には並べるだけ</b>
 * （この repo は画面に条件を直書きして守れなくなった事故を繰り返している）。
 *
 * <p>値は画面の入力欄そのまま（すべて文字列）。後端へ渡す形へ直すのは
 * {@link toQueryParams} 1 か所だけ。</p>
 */
export type LedgerCriteria = {
  /** yyyy-MM-dd。空 = 指定なし */
  from: string;
  to: string;
  slipNo: string;
  name: string;
  plateNo: string;
  amountMin: string;
  amountMax: string;
  /** 裁定 92: 強制印刷の「未確認・要補完」の行だけ */
  needsCompletion?: boolean;
};

export type LedgerRange = { from: string; to: string };

export type QuickRangeKind = 'thisMonth' | 'lastMonth' | 'thisYear' | 'all';

/**
 * 🔴 <b>手元の暦で組む。`toISOString()` を使わない。</b>
 * あれは UTC へ寄せるので、JST の 00:30 に押すと前日になり、
 * 月初なら<b>前の月</b>の紙が出る。
 */
function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 期間の当たりを付ける。
 *
 * <p>「今月」「今年」の終わりは<b>月末や年末ではなく今日</b>。紙の頁頭には抽出条件が
 * そのまま刷られるので、9/18 に刷った紙が「〜2026-09-30」と名乗ると、
 * まだ来ていない日まで調べた物に見える。</p>
 */
export function quickRange(kind: QuickRangeKind, today: Date): LedgerRange {
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (kind) {
    case 'thisMonth':
      return { from: ymd(new Date(y, m, 1)), to: ymd(today) };
    case 'lastMonth':
      // 日に 0 を渡すと「前の月の末日」。うるう年も暦に任せる
      return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
    case 'thisYear':
      return { from: ymd(new Date(y, 0, 1)), to: ymd(today) };
    case 'all':
      return { from: '', to: '' };
  }
}

/** 画面を開いたときの既定（大王の裁定 2026-09-18: 既定は本月） */
export function defaultCriteria(today: Date): LedgerCriteria {
  const { from, to } = quickRange('thisMonth', today);
  return { from, to, slipNo: '', name: '', plateNo: '', amountMin: '', amountMax: '' };
}

/** 数として送ってよい形か。空・空白・数でない物は「指定なし」に倒す */
function numeric(raw: string): string | null {
  const s = raw.trim();
  if (s === '') return null;
  return /^-?\d+$/.test(s) ? s : null;
}

/**
 * 後端（{@code /legal-ledger/count} と {@code /print}）へ渡す形。
 *
 * <p>⚠️ <b>空欄を送らない。</b> 後端は「来た項は指定あり」と解するので、
 * 空文字を送ると当たらない条件になり、静かに 0 件の紙が出る。</p>
 *
 * <p>⚠️ 金額 0 は落とさない。「0 円以上」で絞るのは意味のある指定で、
 * 空欄と同じにしてしまうと画面と紙で違う条件になる。</p>
 */
export function toQueryParams(c: LedgerCriteria): Record<string, string> {
  const q: Record<string, string> = {};
  const text = (v: string) => v.trim();

  if (text(c.from)) q.from = text(c.from);
  if (text(c.to)) q.to = text(c.to);
  if (text(c.name)) q.name = text(c.name);
  if (text(c.plateNo)) q.plateNo = text(c.plateNo);

  const slipNo = numeric(c.slipNo);
  if (slipNo !== null) q.slipNo = slipNo;
  const amountMin = numeric(c.amountMin);
  if (amountMin !== null) q.amountMin = amountMin;
  const amountMax = numeric(c.amountMax);
  if (amountMax !== null) q.amountMax = amountMax;
  if (c.needsCompletion) q.needsCompletion = 'true';

  return q;
}

/**
 * 欠けの内訳のうち、0 件でない区分だけを大きい順でなく固定の順で返す（読む位置が毎回変わらないように）。
 * 件数は後端の値をそのまま通す —— ここで足し引きしない。
 */
export function gapBreakdownParts(b: {
  purchase: number; sale: number; saved: number; voided: number; deleted: number;
} | undefined): { key: 'purchase' | 'sale' | 'saved' | 'voided' | 'deleted'; n: number }[] {
  if (!b) return [];
  return (['purchase', 'sale', 'saved', 'voided', 'deleted'] as const)
    .map((key) => ({ key, n: b[key] }))
    .filter((part) => part.n > 0);
}
