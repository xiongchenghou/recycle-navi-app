/**
 * 顧客区分（個人 / 個人事業主 / 法人）の<b>合成</b>だけをここに置く。
 *
 * <h2>🔴 ここで推定しない</h2>
 *
 * <p>推定は<b>後端の {@code util/CustomerCategoryResolver} ただ 1 つ</b>が持っている
 * （社名の法人格表記 + インボイス登録番号。{@code SlipService} が伝票の区分にも使う）。
 * 前端は状態の応答で受け取った結果を<b>使うだけ</b>。</p>
 *
 * <p>⚠️ 2026-09-05、ここに<b>3 つ目の推定</b>を書きかけた（1 つ目 = 後端の resolver、
 * 2 つ目 = `utils/customerCategory.ts` の表示）。実測すると私の版は
 * <b>（合）（同）（資）（名）・相互会社・企業組合・農業協同組合を取りこぼし</b>、
 * 個人事業主も当てられなかった —— 後端は<b>実際に「三好実業（合）」を取りこぼした事故から</b>
 * それらを足していた。放置すれば同じ客が<b>伝票では法人・小札では未指定</b>になる。</p>
 *
 * <h2>合成の規則</h2>
 *
 * <p>大王の裁定「<b>推定を既定にし、人が上書きできる</b>」。
 * 人が選んでいればそれ、無ければ後端の推定、どちらも無ければ未指定。
 * <b>出どころ（`source`）を必ず持ち帰る</b> —— 見分けられないと、
 * 推定が外れているのか人がそう決めたのか誰にも分からなくなる。</p>
 */

/** 後端の CHECK 制約 `ck_customers_customer_kind` と<b>同じ 3 値</b>（V77） */
export type CustomerKind = 'CORPORATE' | 'SOLE_PROPRIETOR' | 'INDIVIDUAL';

/** 画面の選択肢の並び。法人が先頭なのは、区分を直したくなる動機がほぼ法人だから */
export const CUSTOMER_KINDS: readonly CustomerKind[] = [
  'CORPORATE',
  'SOLE_PROPRIETOR',
  'INDIVIDUAL',
] as const;

/** 区分の出どころ。<b>推定と人の判断を見分けられること</b>が要件（総窓口 2026-09-05） */
export type CustomerKindSource = 'chosen' | 'inferred' | 'unknown';

/**
 * 推定の確からしさ。`'guess'` = 消去法（＝後端が positive に判定できなかった）。
 *
 * <p>🔴 <b>赤い催促の条件に使わないこと。</b>後端で `INDIVIDUAL` を返す経路は 1 本しかなく、
 * それは必ず `certain=false` なので、`INDIVIDUAL` は<b>必ず</b> `'guess'` になる。
 * つまり <b>`INDIVIDUAL && confidence === 'certain'` は恒偽</b>で、条件に足せば
 * 本番 9,258 人<b>全員</b>から催促が消え、§2.2 の裁定が静かに裏返る。</p>
 *
 * <p>⚠️ <b>「ほぼ同じ集合だから危ない」と読まないこと</b> —— そう読むと
 * 「別の組み合わせなら使えるかも」という変種を思いつく余地が残る。<b>常に空</b>だと
 * 分かっていれば、その道を探さない。前提は後端 `CustomerCategoryResolverTest` が固定している。</p>
 *
 * <p><b>これは「人が上書きするかどうかを決めるための材料」であって、催促の条件ではない。</b></p>
 */
export type CustomerKindConfidence = 'certain' | 'guess';

export interface CustomerKindView {
  /** 実際に使う値。人が選んでいればそれ、無ければ推定、どちらも無ければ null */
  value: CustomerKind | null;
  source: CustomerKindSource;
  /**
   * 後端が「なぜそう推定したか」を書いた文（`IdDocumentStatus.customerCategoryBasis`）。
   *
   * <p>⚠️ <b>`source === 'inferred'` のときだけ入る。</b>人が選んだ値の隣に機械の言い訳を
   * 添えると、「あなたの判断は疑われている」と読める（しかもその文は人の選択ではなく
   * <b>社名から機械が導いた別の結論</b>の説明なので、単純に嘘になる）。</p>
   */
  basis?: string;
  /**
   * 推定の確からしさ（`IdDocumentStatus.customerCategoryCertain` 由来）。
   *
   * <p>⚠️ 同じく `source === 'inferred'` のときだけ。後端が真偽を送ってこなかったときは
   * <b>入れない</b> —— 「確か」とも「消去法」とも言えないので、どちらかに倒さない。</p>
   */
  confidence?: CustomerKindConfidence;
}

/**
 * 画面に出す区分と、その<b>出どころ</b>。
 *
 * <p>🔴 見分けられないと、<b>推定が外れているのか人がそう決めたのか誰にも分からない</b>。
 * 「なぜこの客が法人になっているのか」を後から追えなくなり、直すべきかどうかも決められない。</p>
 *
 * <p>⚠️ 保存された値が壊れていたら（3 値のどれでもない）<b>未指定として扱う</b> ——
 * 表示だけ通して保存で 400 を食うより、画面の側で先に「未指定」に見せるほうが、
 * 人が直しにいける。</p>
 */
export function resolveCustomerKind(input: {
  /** 人が明示した値（`customers.customer_kind`） */
  stored?: string | null;
  /**
   * 後端が推定した値（`IdDocumentStatus.customerCategory`）。
   * ⚠️ <b>ここへ前端で作った推定を渡さないこと</b> —— 出どころは 1 つ。
   */
  inferred?: string | null;
  /** 後端が書いた推定の根拠（`IdDocumentStatus.customerCategoryBasis`） */
  basis?: string | null;
  /** 後端が positive に判定できたか（`IdDocumentStatus.customerCategoryCertain`） */
  certain?: boolean | null;
}): CustomerKindView {
  const stored = (input.stored ?? '').trim().toUpperCase();
  if ((CUSTOMER_KINDS as readonly string[]).includes(stored)) {
    // 人が決めた値には根拠を添えない（上の CustomerKindView の注記を見よ）
    return { value: stored as CustomerKind, source: 'chosen' };
  }
  const inferred = (input.inferred ?? '').trim().toUpperCase();
  if ((CUSTOMER_KINDS as readonly string[]).includes(inferred)) {
    const view: CustomerKindView = { value: inferred as CustomerKind, source: 'inferred' };
    const basis = (input.basis ?? '').trim();
    if (basis) view.basis = basis;
    // 真偽が来ていないときは入れない —— どちらかに倒すと、後端が黙っただけなのに
    // 画面が「確かめた」または「消去法だ」と言い切ることになる
    if (input.certain === true) view.confidence = 'certain';
    if (input.certain === false) view.confidence = 'guess';
    return view;
  }
  return { value: null, source: 'unknown' };
}

/**
 * 保存するときに送る値。<b>空文字は null（推定に任せる）</b>へ倒す。
 *
 * <p>後端は空白を NULL として受ける契約なので前端でも同じにする ——
 * 片方だけが「空文字」を送ると、`normalizeCustomerKind` が 400 を返す。</p>
 */
export function customerKindToPayload(value: string | null | undefined): CustomerKind | null {
  const trimmed = (value ?? '').trim().toUpperCase();
  return (CUSTOMER_KINDS as readonly string[]).includes(trimmed)
    ? (trimmed as CustomerKind)
    : null;
}
