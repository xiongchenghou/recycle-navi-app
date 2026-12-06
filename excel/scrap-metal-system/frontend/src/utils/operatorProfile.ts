/**
 * 操作員の人事档案と業務実績まわりの純関数。
 *
 * 判断を JSX に直書きしないための置き場（このリポジトリの作法 —
 * 条件が JSX の中にあるとテストで守れず、2026-08-08 に実際に事故を起こした）。
 */

export interface DeleteBlocker {
  kind: string;
  label: string;
  count: number;
}

export interface WorkStatsRow {
  slip_type: string | null;
  slip_count: number;
  total_amount: number;
  last_date: string | null;
}

/** JDBC の DECIMAL / BIGINT は文字列で降ってくることがある */
function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * 証件番号を伏せる。末尾 4 桁だけ残す。
 *
 * <b>4 桁以下は全部伏せる</b> — 「末尾 4 桁を残す」を素直に適用すると
 * 短い番号がまるごと見えてしまう。未入力は伏せ字ではなくダッシュにして、
 * 「入っているが見えない」と「そもそも入っていない」を画面上で区別する。
 */
export function maskIdDocument(no: string | null | undefined): string {
  const v = (no ?? '').trim();
  if (!v) return '—';
  if (v.length <= 4) return '●●●●';
  return `●●●●${v.slice(-4)}`;
}

/** なぜ物理削除できないかを一文にする（件数は3桁区切り） */
export function formatDeleteBlockers(blockers: DeleteBlocker[]): string {
  if (!blockers?.length) return '';
  return blockers
    .map(b => `${b.label} ${num(b.count).toLocaleString()}件`)
    .join('・');
}

export interface WorkStatsSummary {
  purchase: { count: number; amount: number };
  sale: { count: number; amount: number };
  lastDate: string | null;
}

/**
 * 業務実績を仕入/販売に分けて畳む。
 *
 * <b>買いと売りを足した金額は意味を持たない</b>ので合算しない。
 * `slip_type` が欠けた行は仕入として数える（後端 SQL の
 * `COALESCE(slip_type,'PURCHASE')` と同じ扱い — ここがズレると画面と DB で数が変わる）。
 */
export function summarizeWorkStats(rows: WorkStatsRow[]): WorkStatsSummary {
  const summary: WorkStatsSummary = {
    purchase: { count: 0, amount: 0 },
    sale: { count: 0, amount: 0 },
    lastDate: null,
  };

  for (const row of rows ?? []) {
    const bucket = row.slip_type === 'SALE' ? summary.sale : summary.purchase;
    bucket.count += num(row.slip_count);
    bucket.amount += num(row.total_amount);
    // 均してから比べる。後端の last_date は MAX(transaction_date) = timestamp なので
    // "2026-08-22T00:00:00.000+09:00" の形で降ってくる。素通しすると画面に ISO 文字列が出る
    const day = toDay(row.last_date);
    if (day && (!summary.lastDate || day > summary.lastDate)) {
      summary.lastDate = day;
    }
  }
  return summary;
}

/** timestamp / 日付のどちらで来ても YYYY-MM-DD に均す */
function toDay(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = String(v).trim();
  return s.length >= 10 ? s.slice(0, 10) : s;
}

/**
 * 削除を断った相手に、その場で「無効化」を差し出すか。
 *
 * <b>止めるだけでなく、止めたあとの行き先まで作る。</b>
 * 以前は「削除できません、無効化してください」と書いておきながら、無効化する手段を
 * 画面に置いていなかった —— 利用者は面板を閉じ、一覧に戻り、その行を探し直す必要があった。
 * 大王が PIN 画面で同じ形を指摘している:「大不了我关掉不进入这些页面就得了呗」。
 * 拦截を作るときは「どう止めるか」だけでなく「止まったその人は次に何をするのか」まで含める。
 *
 * 出さない場合が 3 つある:
 * - すでに無効 … 終着点。次に促す操作が無い
 * - 自分自身 … 後端が拒む。押せるのに失敗する体験にしない
 * - 削除できる相手 … 削除UIが本筋。二つ並べると何をすべきか迷う
 */
export function shouldOfferDeactivate(
  d: { deletable?: boolean; active?: boolean; isSelf?: boolean } | undefined | null,
): boolean {
  if (!d) return false;
  return d.deletable === false && d.active === true && d.isSelf !== true;
}

/**
 * 実績の口径。画面にそのまま出して、数字を過信させないための一文。
 *
 * 伝票は操作員を<b>名前の文字列</b>でしか持たない（`operator_id` 列が無い）ので、
 * 改名した人は改名前が出ず、同姓同名は合算される。
 */
export const WORK_STATS_CAVEAT =
  '※ 実績は伝票に記録された「名前」で集計しています。'
  + '改名した場合は改名前の分が出ず、同姓同名の方は合算されます。'
  + '作廃と下書きは含みません。';
