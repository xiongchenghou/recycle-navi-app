package com.scrapmetalrecycling.util;

import java.util.regex.Pattern;

/**
 * 顧客区分（法人 / 個人事業主 / 個人）の<b>推定</b>。
 *
 * <h2>なぜ推定なのか</h2>
 * <p>顧客マスタに区分の列は無い。大王の裁定（2026-08-12）は「既存データから推定する」で、
 * 「推定は外れるし、外れても気づきにくい」という懸念を承知の上での判断。
 * したがってこのクラスの責務は<b>当てること</b>だけでなく、
 * <b>何を根拠にそう言っているかを持ち帰ること</b>（{@link Result#basis()}）にある。
 * 画面はその根拠を出し、断定できていないものを断定口調で見せない。</p>
 *
 * <p>⚠️ <b>この約束は 2026-09-05 まで守られていなかった。</b>{@code basis} と
 * {@code certain} を身分証の状態応答に載せてはいたが、<b>読む画面が 1 つも無かった</b>。
 * いまは顧客詳細の顧客区分欄が読む（前端 {@code resolveCustomerKind}）。</p>
 *
 * <h2>判定の順序と根拠</h2>
 * <ol>
 *   <li><b>法人</b> — 社名に法人格の表記（株式会社・有限会社・合同会社・協同組合 等）がある。
 *       表記は登記名の一部なので、これがあれば法人とみなしてよい</li>
 *   <li><b>個人事業主</b> — 法人表記は無いがインボイス登録番号がある。
 *       登録番号は課税事業者にしか無く、法人でない課税事業者＝個人事業主</li>
 *   <li><b>個人</b> — どちらでもない。<b>これは消去法であって「個人だと確認した」ではない。</b>
 *       登録していない個人事業主（免税事業者・屋号だけの商売）はここに落ちる</li>
 * </ol>
 *
 * <p>実測（2026-08-12・本番同等データ 8,932 件）: 法人 1,110（12.4%） /
 * 個人事業主 57（0.6%） / 個人 7,765（86.9%）。
 * <b>9 割近くが消去法の「個人」</b>である点を忘れないこと。</p>
 *
 * <h2>🔴 ここが<b>唯一の</b>推定器（2026-09-05）</h2>
 * <p>前端にも同じ推定が書かれていて 2 つ在った。片方だけ語彙が増える競争になるので
 * <b>ここ 1 つへ寄せた</b>（`frontend/src/utils/customerKind.ts` の `inferCustomerKind` は削除済み）。
 * <b>語を足すのはここだけ。前端には 1 語も足さないこと</b> ——
 * 足した瞬間に 2 つ目の判断が復活し、同じ客が伝票では法人・小札では未指定になる。</p>
 *
 * <h2>この推定を読む者（＝語を足すと動く先）</h2>
 * <ul>
 *   <li>{@code SlipService.resolveCustomerCategorySnapshot} → <b>V42 {@code slips.customer_category}</b>。
 *       これは<b>記録時点のスナップショット</b>なので、<b>過去の伝票は 1 枚も動かない</b>。
 *       この 4 人の<b>次の</b>伝票から「法人」で控えが残る（実態に合う方向）</li>
 *   <li>{@code SlipService.enrichCustomerCategory} → 取引履歴の区分列（毎回引き直す派生値）</li>
 *   <li>{@code CustomerIdDocumentService} → 身分証の状態応答の {@code customerCategory}
 *       → 前端 {@code resolveCustomerKind} → 免許証の小札の色</li>
 * </ul>
 *
 * <p>⚠️ <b>法人格の語彙はこの系にもう 1 つある</b> —— 前端
 * {@code utils/invoiceRegistration.ts} の {@code LEGAL_FORM_HEAD_RE}/{@code TAIL_RE}。
 * ただし<b>用途が違う</b>（国税庁へ投げる検索語から法人格を<b>剥がす</b>ためのもので、
 * 区分の推定ではない）ので統合しない。
 * <b>ただしこの取りこぼしはそこから来ている</b> —— あちらには最初から
 * {@code NPO法人}/{@code 特定非営利活動法人} が在り、区分を決めるこちらだけが薄かった。
 * 法人格の語を足すときは、<b>両方に在るか</b>を一度見ること。</p>
 *
 * <p>⚠️ <b>「個人だと積極的に言える」経路は 1 つも無い。</b>
 * {@code INDIVIDUAL} は必ず {@code certain=false}（消去法）なので、
 * 画面側で「{@code INDIVIDUAL && certain}」のような条件を書くと<b>恒偽</b>になり、
 * 9,258 人全員から判定が消える。個人を絞り込む代わりに
 * <b>法人の検出器をここで厚くする</b>のが、この設計で採れる唯一の道。</p>
 *
 * <h2>取りこぼしの実例（この形は必ずまた出る）</h2>
 * <p>最初に書いた正規表現は「（同）」だけを見ていて、実在の顧客
 * {@code 三好実業（合）} を取りこぼした。法人格の略記は
 * （株）（有）（合）（同）（資）（名）と幅があり、全角・半角・丸括弧・㈱ の異体字も混ざる。
 * <b>パターンを足すときは、必ず本番データで「新しく法人に化ける件数」を数えてから入れること</b> —
 * 黙って増えると、区分でフィルタしている画面の母数が理由なく動く。</p>
 */
public final class CustomerCategoryResolver {

    private CustomerCategoryResolver() {}

    /** 区分。DB には保存しない（列を持たないので社名を直せば判定も自動で追随する）。 */
    public enum Category {
        CORPORATE("法人"),
        SOLE_PROPRIETOR("個人事業主"),
        INDIVIDUAL("個人");

        private final String label;
        Category(String label) { this.label = label; }
        public String label() { return label; }
    }

    /**
     * @param category 推定した区分
     * @param basis    そう判定した根拠（画面のツールチップにそのまま出す）
     * @param certain  positive に判定できたか。false = 消去法（＝個人）
     */
    public record Result(Category category, String basis, boolean certain) {}

    /**
     * 法人格の表記。略記は括弧の種類・全半角・異体字が混ざるので、まとめて拾う。
     * 「（合）」を最初に落として実在顧客を取りこぼしたので、略記は網羅的に並べてある。
     *
     * <h2>🔴 英文の法人格は<b>語境界つき</b>でしか拾わない</h2>
     * <p>部分一致にすると {@code Vinci}・{@code Prince} の {@code inc} を拾い、
     * その人の「免許証 未コピー」の赤が<b>黙って消える</b>。
     * 2026-09-05 の本番実測では部分一致による上乗せは {@code INC}/{@code LTD}/{@code LLC}
     * とも <b>0 件</b>だったが、それは<b>たまたま該当する名前が今日は居ないだけ</b>で、
     * 該当する客が 1 人来た瞬間に開く。だから語境界は外さない。</p>
     *
     * <h2>⚠️ 教科書どおりの表記を書くと本番を取りこぼす</h2>
     * <p>本番の実物は {@code FEEL CO LTD}（区切りは空白だけ）と
     * {@code JAPAN EXPORT IMPORT CO：LTD}（<b>全角コロン</b>。V33 の全角化の産物）。
     * {@code Co\., Ltd\.} のような形で書くと<b>この 3 人を取りこぼしたままテストは緑になる</b>。
     * だから拾うのは法人格の語（{@code LTD} 等）だけにして、{@code CO} との繋ぎ方は見ない。</p>
     *
     * <h2>本番での増分（2026-09-05 実測・SSM）</h2>
     * <table>
     *   <tr><th>語</th><th>新しく法人になる人数</th></tr>
     *   <tr><td>{@code LTD}（語境界つき）</td>
     *       <td><b>3</b>（FEEL CO LTD ×2 / JAPAN EXPORT IMPORT CO：LTD）——
     *           <b>前から在った欠陥</b>。旧前端の目印もピリオド付き（{@code 'Ltd.'}）だったので
     *           句読点の無い実物には当たらず、<b>2 つの判断のどちらも捕まえていなかった</b></td></tr>
     *   <tr><td>{@code NPO法人}</td>
     *       <td><b>1</b>（NPO法人ポムポム）—— <b>これだけが 2026-09-05 の統合による退行</b></td></tr>
     *   <tr><td>{@code INC} / {@code LLC} / {@code K.K} / {@code 信用金庫} / {@code 信用組合}</td>
     *       <td><b>0</b> —— 予防で入れてある。実在の客に効いているわけではない</td></tr>
     * </table>
     * <p>合計 <b>1,176 → 1,180</b>（生存顧客 9,258 人中）。
     * <b>増分がこれより大きければ誤爆している。</b></p>
     *
     * <p>⚠️ <b>裸の {@code KK} は意図的に入れていない</b> —— 人名や屋号の頭文字と区別できない。
     * 点つきの {@code K.K} だけを見る（本番の該当は裸・点つきとも 0 件）。</p>
     */
    private static final Pattern CORPORATE_MARK = Pattern.compile(
            "株式会社|有限会社|合同会社|合資会社|合名会社|相互会社"
          + "|㈱|㈲|㈹"
          + "|[（(]\\s*[株有合同資名]\\s*[)）]"
          + "|協同組合|事業協同組合|企業組合|農業協同組合"
          + "|一般社団法人|公益社団法人|一般財団法人|公益財団法人|社会福祉法人|医療法人|学校法人|宗教法人"
          + "|NPO法人|特定非営利活動法人|信用金庫|信用組合"
          // 英文の法人格。前後が英字でないときだけ（大小は問わない）
          + "|(?<![A-Za-z])(?i:LTD|INC|LLC|K\\.K)(?![A-Za-z])"
    );

    /**
     * 顧客区分を推定する。
     *
     * @param name                顧客名（マスタの登録名）
     * @param invoiceRegistration インボイス登録番号。空/NULL は「登録されていない、または未入力」
     */
    /**
     * 法人かどうか —— <b>判定の唯一の出どころ</b>（2026-09-26 に 1 か所へ寄せた）。
     *
     * <p>顧客区分（{@code customers.customer_kind}）が入っていればそれを信じ、空なら名称と登録番号から推定する。
     * 本番は 2026-09-20 時点で全顧客が NULL なので、実際にはほぼ推定へ落ちる。個人事業主は「法人ではない」。
     * 使う所: 法人の担当者の控え（{@code CorporateContactRecorder}）・顧客 DTO の {@code corporate}
     * （開単で手選びしたときの「お名前確認」を法人では出さない判断に前端が使う）。</p>
     */
    public static boolean isCorporate(String customerKind, String name, String invoiceRegistration) {
        if (customerKind != null && !customerKind.isBlank()) {
            return "CORPORATE".equalsIgnoreCase(customerKind);
        }
        return resolve(name, invoiceRegistration).category() == Category.CORPORATE;
    }

    public static Result resolve(String name, String invoiceRegistration) {
        String n = normalizeFullWidthAscii(name).trim();
        boolean hasRegistration = invoiceRegistration != null && !invoiceRegistration.trim().isEmpty();

        if (!n.isEmpty() && CORPORATE_MARK.matcher(n).find()) {
            return new Result(Category.CORPORATE, "社名に法人格の表記があります", true);
        }
        if (hasRegistration) {
            // 法人でないのに課税事業者 ＝ 個人事業主。登録番号は課税事業者にしか無い。
            return new Result(Category.SOLE_PROPRIETOR,
                    "法人の表記はありませんが、インボイス登録番号があります", true);
        }
        // ⚠️ 消去法。「個人だと確認した」ではない — 未登録の個人事業主もここに落ちる。
        return new Result(Category.INDIVIDUAL,
                "法人の表記も登録番号もないため、消去法での判定です", false);
    }

    /**
     * Normalize only the comparison text, not the customer name or recorded slip category.
     * Full-width letters must share both the existing markers and their Latin-word boundaries.
     * Do not use broad NFKC: enclosed legal marks such as ㈹ already have explicit meanings here.
     */
    private static String normalizeFullWidthAscii(String name) {
        if (name == null) return "";
        StringBuilder result = new StringBuilder(name.length());
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            result.append(c >= '\uFF01' && c <= '\uFF5E' ? (char) (c - 0xFEE0)
                    : c == '\u3000' ? ' ' : c);
        }
        return result.toString();
    }
}
