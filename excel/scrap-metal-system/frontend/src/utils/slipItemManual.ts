import type { SlipFormItem } from '../types';

/**
 * 「金額のみの行」（調整行）の判別と、保存前の検査。
 *
 * <p><b>何のための行か</b>: 運賃・ダスト費のような控除を、重量を持たない 1 行として
 * 明細に入れるため（大王の要望 2026-08-08「Excel でやっていた臨時の加減算」）。
 * 金額は負値になるのが主用途。</p>
 *
 * <p><b>なぜフラグ列を足さないか</b>: この行は「重量群・ダスト率・単価がすべて 0 で、
 * 金額だけが 0 でない」という形で表せる。通常の計算は必ず
 * {@code 金額 = floor(正味 × 単価)} を通るので、正味 0 でも単価 0 でも金額は 0 になり、
 * <b>この形は計算からは絶対に生まれない</b>。つまり形そのものが署名になっていて、
 * DB 列も移行番号も要らない（番号は全窓口で 1 本しかない資源なので、避けられる競合は避ける）。
 * 前端と後端が同じ述語を持てばよい。</p>
 *
 * <p><b>統計への影響</b>: 集計の平均単価は SUM(金額)/SUM(正味重量) で、調整行は重量 0 を
 * 足すだけなので分母が増えない。「運賃」「ダスト費」のような<b>専用の品名</b>を使う限り、
 * その品名の重量合計は 0 のままなので平均単価は算出されず（null）、相場チャートは汚れない。
 * 実在の品目名（例「鉄くず」）で調整行を作るとその品名の平均単価が跳ねる — 運用の約束。</p>
 */

/** 数値文字列を数として読む。空・非数は 0 とみなす（画面の空欄＝0 という既存の扱いに合わせる） */
function num(v: string | undefined | null): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 金額のみの調整行か。
 *
 * <p>重量群（総重量・皮重・重量引）・ダスト率・単価がすべて 0 で、金額だけが 0 でない行。
 * 品名の有無は見ない — 品名が空でも「調整行として入力途中」ではあるので、
 * 未入力の指摘は {@link findUnreasonableItems} の仕事。</p>
 */
export function isManualAmountItem(it: SlipFormItem): boolean {
  const amount = num(it.amount);
  if (amount === 0) return false;
  return (
    num(it.grossWeight) === 0 &&
    num(it.emptyWeight) === 0 &&
    num(it.weightDeduction) === 0 &&
    num(it.dustRate) === 0 &&
    num(it.unitPrice) === 0
  );
}

/**
 * 「品名コピーの貼り先にしてよい空行」か。
 *
 * <p><b>品名が空なだけでは空行ではない。</b> 金額だけ入れた調整行（運賃・ダスト費の控除）は
 * まだ品名を付けていない段階では品名が空なので、
 * <code>!it.productName</code> だけで判定すると<b>調整行が貼り先に選ばれる</b>。</p>
 *
 * <p>そこへ単価・ダスト率が書き込まれると調整行の署名が壊れ、
 * store の {@link isManualAmountItem} 判定も偽になって
 * <b>入力した控除額が無警告で消える</b>（2026-08-11 発見。
 * 同日 80dd433 で直した品名選択の経路と同じ事故が、コピー経路だけ残っていた）。</p>
 *
 * <p>しかも消えた後の行は「品名あり・金額なし」の正常な行になるため、
 * 保存時の {@link findUnreasonableItems} も鳴らない。<b>そのまま確定できてしまう。</b></p>
 */
export function isCopyTargetRow(it: SlipFormItem): boolean {
  if (it.productName) return false;
  // 金額を持っている行は「入力途中の調整行」。空行ではない
  return !isManualAmountItem(it);
}

/**
 * 「品名を入力（F2 で一覧）」の案内文を出す行。出さないときは -1。
 *
 * <p><b>なぜ 1 行目に固定しないか</b>: 大王の指摘 2026-09-16「7 行すべてに案内が並ぶと
 * びっしりして見苦しい」。とはいえ 1 行目に焼き付けると、<b>1 行目を打った瞬間に
 * 画面から案内が消える</b> — F2 で一覧が開くことを知る手がかりが、伝票 1 枚につき
 * 最初の数秒しか出ないことになる。案内を「次に打つ行」へ付いて回らせると、
 * 画面上は常に 1 本だけ、しかも手が次に行く場所に出る。</p>
 *
 * <p><b>入力できる行かどうかを別に見なくてよい理由</b>: この関数が返すのは
 * 「品名が空である最初の行」なので、その手前の行はすべて品名を持っている。
 * 行の有効化は「前の行に何か入っていれば次の行が使える」なので、
 * 返した行は必ず有効になっている。ここで有効判定を重ねても永遠に真で、
 * 外しても壊れない飾りの護りになる。</p>
 *
 * <p>金額だけの調整行（運賃・ダスト費）は品名が空なのでここに選ばれる — それでよい。
 * {@link findUnreasonableItems} が品名なしの確定を止めるので、
 * 直す場所に案内が出ていないと打ち手が困る。</p>
 */
export function productNameHintRow(items: SlipFormItem[], locked = false): number {
  // 打てない伝票（印刷済・記入済・作廃）に「品名を入力」は出さない —— 入力の案内なので（Q-20260927-11・大王
  // 「处理完了像这种没有用的信息就可以不显示了」）。disabled の欄にも placeholder は出るので、ここで止める
  if (locked) return -1;
  return items.findIndex(it => !it.productName?.trim());
}

export interface UnreasonableFinding {
  /** 0 始まりの行番号 */
  index: number;
  /** 画面に出す理由 */
  reason: string;
}

/**
 * 保存・印刷の前に、明細の中の「そのまま確定させたくない行」を挙げる。
 *
 * <p>大王の「印刷時に不合理な行を検査してくれればいい」への回答。
 * 既存の関門（canSaveTab の未入力検査・getOverflow の上限検査）と同じ場所で使い、
 * 引っかかったら確定させず下書きへ落とす。</p>
 *
 * <p><b>2 つしか見ない</b>のは、他が既に守られているため:
 * 整数であることは入力フィルタ（filterAmountInput）が保証し、金額の上限は後端の契約が持つ。
 * ここでしか見られないものだけを見る。</p>
 *
 * @param items    タブの明細行
 * @param slipType 'PURCHASE' | 'SALE'
 */
export function findUnreasonableItems(
  items: SlipFormItem[],
  slipType: string | undefined
): UnreasonableFinding[] {
  const out: UnreasonableFinding[] = [];
  items.forEach((it, index) => {
    if (!isManualAmountItem(it)) return;

    // 品名の無い金額だけの行は、何の控除か後から誰にも分からない。
    // 税理士報告の月次検査も品名の空を ERROR にするので、ここで止めるほうが早い。
    if (!it.productName || !it.productName.trim()) {
      out.push({ index, reason: `${index + 1}行目の品名欄に、何の金額かを入れてください（例: 運賃・ダスト費）（このままでは強制印刷もできません）` });
      return;
    }

    // 販売は外税 — 手で入れた額が「税抜」として扱われ +10% される。
    // 「その額そのもの」を入れたい調整の用途と食い違うので、第一弾では受けない。
    if (slipType === 'SALE') {
      out.push({ index, reason: `${index + 1}行目: 販売伝票では金額だけの行は使えません（外税のため額が変わります）。この行の金額を消すか、重量と単価を入れてください（このままでは強制印刷もできません）` });
    }
  });
  return out;
}
