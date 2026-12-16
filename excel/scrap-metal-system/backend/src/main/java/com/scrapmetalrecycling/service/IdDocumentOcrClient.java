package com.scrapmetalrecycling.service;

import java.util.Optional;

/**
 * 身分証の読み取り（V74）。実装は {@link AnthropicIdDocumentOcrClient} と
 * {@link GoogleVisionIdDocumentOcrClient} の 2 つ、業務側が注入するのは設定表で振り分ける
 * {@link RoutingIdDocumentOcrClient}（V92・{@code @Primary}）。
 * <b>{@code com.anthropic.*} を import してよいのは Anthropic の実装だけ</b>。
 *
 * <p>境界をここに置く理由は 2 つ:</p>
 * <ol>
 *   <li>テストが偽実装を挿せる（本物の API を叩かずに 4 つの結末を全部確かめられる）</li>
 *   <li>SDK の型が業務コードへ漏れない（型番・SDK の版を替えるときの影響がここで止まる）</li>
 * </ol>
 */
public interface IdDocumentOcrClient {

    /**
     * 個人番号カードの {@code docType}。
     *
     * <p>🔴 このカードだけは<b>番号を持てない</b>。番号法（番号利用法）第19条は個人番号の
     * 収集を法定の用途に限っており、古物営業法・金属盗対策法の本人確認はそこに入らない。
     * 実務でも本人確認書類として使うときは<b>表面だけを写す</b>。</p>
     */
    String MY_NUMBER_DOC_TYPE = "マイナンバーカード";

    /**
     * 選ばれたエンジンに鍵などの設定が揃っているか。揃っていなければ呼び出し側は
     * <b>SKIPPED</b> にする（失敗ではない —— 鍵が無いのは設定の話）。
     */
    boolean isConfigured();

    /** 設定表 {@code id_document_ocr_provider.provider} と同じ識別子。ログにはこれだけを書く。 */
    String providerId();

    /**
     * 画像 1 枚を読む。
     *
     * @return 読めたときだけ値。<b>拒否（refusal）・読めない画像・想定外の応答は
     *         {@link Optional#empty()}</b> —— 呼び出し側はそれを FAILED として記録する。
     *         推測で埋めた値を返してはならない（免許証の番号を「たぶんこう」で埋めるのは
     *         読めなかったより悪い）。
     */
    Optional<OcrFields> extract(byte[] imageBytes, String mime);

    /**
     * 天地の<b>2 通りを 1 回の要求で</b>読ませ、正立している方を読ませる（大王裁定 2026-09-18）。
     *
     * <p>🔴 なぜ 1 枚に絞って送らないか —— 実機（CZUR + 本物の免許証）で確かめた事実:
     * <b>倒置のまま読ませるとモデルは筋の通った別人を作る</b>。Opus は「安倍 直哉／
     * 神奈川県横浜市鶴見区北寺尾町」、Sonnet は「羽田 空子／東京都首都区本町」（実在しない地名）。
     * さらに Sonnet は<b>有効期限も 6 年ずらした</b>（実物の期限から年を 6 つ先へ。日付は記録から外した）。有効期限は
     * 金属盗対策法第7の3 で銅の可否を決め、法定台帳の「期限」欄と欠けの計数も動かす値なので、
     * ここが静かに間違うのが一番悪い。しかも<b>番号と有効期限以外が捏造されるとは限らず</b>、
     * 倒置でも番号は全経路一致する —— 「読めているか」を見ても気づけない。</p>
     *
     * <p>切り抜きで長辺は横に揃うので、残る不定は天地の 1 ビットだけ。そのビットは
     * 絵柄からは決まらないので、両方送ってモデルに選ばせる。方向を聞いてから読み直す
     * 2 往復（約 14 秒）が 1 往復（約 7〜9 秒）になる。</p>
     *
     * <p><b>既定は 1 枚目だけを読む</b> —— Google Vision のように「見えた字を出す」だけで
     * 選べない実装があるため。選べる実装だけが上書きする。</p>
     *
     * @param candidates [そのまま, 180 度回した] の順。空なら empty
     * @return {@code uprightRotationCw} に「1 枚目を何度回せば正立か」が入る
     */
    default Optional<OcrFields> extractOriented(java.util.List<byte[]> candidates, String mime) {
        if (candidates == null || candidates.isEmpty()) return Optional.empty();
        return extract(candidates.get(0), mime);
    }

    /**
     * 読み取れた項目。すべて任意 —— 読めなかった項目は null で、埋めない。
     *
     * @param birthDate ISO 8601（和暦は西暦へ直してから入れる）
     * @param expiresOn ISO 8601
     * @param docNo     完全な番号。<b>API へ返すときは必ず伏せ字にする</b>
     * @param isReadable 身分証として読み取れたか。false なら呼び出し側は FAILED にする
     * @param notes     人間向けの短い所見（PII を書かない）
     * @param uprightRotationCw <b>1 枚目</b>を時計回りに何度回せば券面が正立するか（0 か 180）。
     *        天地の 2 通りを 1 回の要求で送ったときだけ入る。1 枚しか送らない経路では null
     */
    record OcrFields(String name, String address, String birthDate, String docNo,
                     String expiresOn, String docType, boolean isReadable, String notes,
                     String companyName, String contactName, String phone,
                     Integer uprightRotationCw) {

        /**
         * 🔴 <b>個人番号を持った {@code OcrFields} は作れない</b>（番号法・2026-09-18 大王裁定）。
         *
         * <p>裏面を読ませれば個人番号は必ず目に入る —— 本システムは表裏の 2 枚を控える設計
         * （V74 {@code side IN ('FRONT','BACK')}）なので、これは例外ではなく通常の経路。
         * そして {@code docNo} は主档 {@code customers.id_document_no} へ行き、画面には
         * <b>全号のまま出る</b>（V75・2026-09-03 の裁定。当時は免許証と在留カードの番号を
         * 想定していて、個人番号は検討されていなかった）。</p>
         *
         * <p>だから止め方は 3 つ独立に置く。1 つ壊れても残りが効くようにするため:</p>
         * <ol>
         *   <li><b>ここ</b> —— 形として封じる。モデルの提示文にも解析器の正規表現にも依存しない</li>
         *   <li>{@code JapaneseIdTextParser}（Google 経路）—— そもそも拾わない</li>
         *   <li>{@code AnthropicIdDocumentOcrClient} の提示文 —— そもそも返させない</li>
         * </ol>
         *
         * <p>⚠️ ここを外すと、上の 2 つが両方とも正規表現・自然文という<b>崩れやすい物</b>に
         * なる。消すなら代わりを置くこと。</p>
         */
        public OcrFields {
            if (MY_NUMBER_DOC_TYPE.equals(docType)) docNo = null;
            // 枠線の縦棒・同じ行の「…日生」を氏名に入れない（2026-10-27・どのエンジンでも同じ）
            name = com.scrapmetalrecycling.util.IdDocumentNameCleaner.clean(name);
            // 生年月日以前の期限はあり得ない（隣の生年月日を期限として読んだ）。残すと有効な証件が「期限切れ」になる
            if (com.scrapmetalrecycling.util.IdDocumentExpiry.notAfterBirth(expiresOn, birthDate)) expiresOn = null;
        }

        /** {@code uprightRotationCw} を持たない版（1 枚だけ送る経路・保存済み JSON）と互換。 */
        public OcrFields(String name, String address, String birthDate, String docNo,
                  String expiresOn, String docType, boolean isReadable, String notes,
                  String companyName, String contactName, String phone) {
            this(name, address, birthDate, docNo, expiresOn, docType, isReadable, notes,
                    companyName, contactName, phone, null);
        }

        /** V85 以前のテスト・保存済み JSON と互換。 */
        OcrFields(String name, String address, String birthDate, String docNo,
                  String expiresOn, String docType, boolean isReadable, String notes) {
            this(name, address, birthDate, docNo, expiresOn, docType, isReadable, notes,
                    null, null, null, null);
        }
    }
}
