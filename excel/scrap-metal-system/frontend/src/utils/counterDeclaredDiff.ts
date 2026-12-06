/**
 * 客が iPad で申告した氏名と、操作員が PC で選んだ顧客が<b>別人ではないか</b>。
 *
 * <h2>なぜ要るのか（2026-09-19・本番で実測）</h2>
 * PC で「小林」を選び、iPad では別人（大王本人の証件）が読まれた便を、
 * 受付の最初から伝票の保存まで通した —— <b>どの画面も一言も言わなかった</b>。
 * 伝票はそのまま保存され、台帳には証件の名前が、伝票には顧客マスタの名前が載る。
 *
 * <p>人違いは<b>起きる</b>（同じ尾号に何人もぶら下がる・家族や従業員が代わりに来る）。
 * 起きること自体は止められないし、止めるべきでもない —— 代理で来るのは日常だから。
 * 必要なのは<b>操作員がその場で気づく</b>ことだけ。</p>
 *
 * <h2>🔴 門ではなく報せ</h2>
 * ここで保存や印刷を塞がない。塞ぐと、代理で来た客の取引が毎回止まる。
 */

/** 比べるために形を揃える。空白（全角・半角）と一般的な区切りだけ落とす。 */
function normalizeName(raw?: string | null): string {
  return (raw ?? '')
    // 全角空白は<b>エスケープで書く</b>（リテラルだと lint の no-irregular-whitespace に当たる）
    .replace(/[\s\u3000・,，.．]/g, '')
    .trim();
}

export interface CounterNameMismatch {
  /** PC で選ばれていた顧客名 */
  chosen: string;
  /** 客が iPad で名乗った名前（証件から読めた値、または客が直した値） */
  declared: string;
}

/**
 * 別人の疑いが在るときだけ返す。無ければ `null`。
 *
 * <p>🔴 <b>片方がもう片方を含むときは黙る。</b>「小林」と「小林 太郎」、
 * 「（株）橘建」と「橘建」は同じ相手で、ここで鳴らすと<b>毎回鳴る</b>ようになり、
 * 本当に別人の日に誰も読まなくなる（狼少年にしない）。</p>
 *
 * <p>🔴 <b>どちらかが空なら黙る。</b>証件が読めなかった便では申告名が空になり得るし、
 * 車号だけで受け付けた便では顧客名が空。「空 vs 何か」は人違いの証拠ではない。</p>
 */
export function findCounterNameMismatch(input: {
  chosenCustomerName?: string | null;
  declaredName?: string | null;
}): CounterNameMismatch | null {
  const chosen = normalizeName(input.chosenCustomerName);
  const declared = normalizeName(input.declaredName);
  if (!chosen || !declared) return null;
  if (chosen === declared) return null;
  if (chosen.includes(declared) || declared.includes(chosen)) return null;
  return {
    chosen: (input.chosenCustomerName ?? '').trim(),
    declared: (input.declaredName ?? '').trim(),
  };
}

/**
 * 受付から返って来た内容のうち、<b>客が名乗った名前</b>を取り出す。
 *
 * <p>法人の便は「会社」と「担当者」が別なので、比べる相手は<b>担当者</b>ではなく
 * <b>会社名</b>（PC で選んでいるのは会社）。担当者が会社名と違うのは当たり前で、
 * そこで鳴らすと法人の受付が毎回鳴る。</p>
 */
export function readDeclaredName(submittedJson?: string | null): string | null {
  if (!submittedJson) return null;
  try {
    const root: unknown = JSON.parse(submittedJson);
    if (root == null || typeof root !== 'object') return null;
    const declared = (root as Record<string, unknown>)['declared'];
    if (declared == null || typeof declared !== 'object') return null;
    const d = declared as Record<string, unknown>;
    if (d['party'] === 'CORPORATE') {
      const company = d['company'];
      const name = company && typeof company === 'object'
        ? (company as Record<string, unknown>)['name']
        : null;
      return typeof name === 'string' ? name : null;
    }
    return typeof d['name'] === 'string' ? d['name'] : null;
  } catch {
    // 読めなくても受付は続く。名前の照合ができないだけ（推測で埋めない）
    return null;
  }
}
