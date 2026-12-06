package com.scrapmetalrecycling.util;

/**
 * その伝票に「差し引くかどうかの釦」を出すか（裁定 63-3 / 61-1 / 62-3 / 48-2）。
 *
 * <h2>3 つ全部が揃ったときだけ出す</h2>
 * <ol>
 *   <li><b>買家ではない</b>（{@code is_sales_partner = false}）—— こちらが売る相手 53 社は
 *       仕入先ではないので、帳簿の氏名・住所の要件がそもそも掛からない（裁定 62-3）</li>
 *   <li><b>登録番号を持っていない</b> —— 持っている相手は適格請求書を出すので消費税は
 *       元々全額控除でき、会社は 1 円も損しない。月結の常連でも同じ（裁定 63-3）</li>
 *   <li><b>氏名（フルネーム）か住所が欠けている</b>（裁定 61-1）</li>
 * </ol>
 *
 * <p>申告が済んでいるお客様には<b>この一画そのものが画面に出ない</b>（裁定 48-2）。</p>
 *
 * <h2>🔴 電話が無いことは理由にならない（裁定 61-1）</h2>
 * <p>差し引きの法的な根拠は「帳簿に氏名と住所が要る」（問110）であって、電話は会社が
 * 自分の都合で欲しいだけ。電話が無いことを理由に差し引くと税務では説明が立たない。
 * 「資料が揃っているか（L1）」の判定とは<b>別の関数</b>にしてある。</p>
 *
 * <h2>⚠️ 登録番号の照合状態は見ていない</h2>
 * <p>裁定 63-3 は「登録番号を持っているなら差し引かない」としか言っていないので、
 * 番号があれば照合の結果（V86 の三態）を問わず外す。本番に「見つからない」が 34 件あり
 * （実測 2026-09-11・大半は打ち間違い）。🔴 <b>大王 2026-10-23 裁定：現状維持（照会結果を見ない）・
 * 番号の誤り 34 件の訂正後に再議</b>（裁定 仮番 117 の ②）。国税庁で登録なし（VERIFIED_NOT_FOUND）でも
 * 番号があれば差し引かない —— 紙に刷らない・税理士 CSV に T を付けないのとは別の判断。</p>
 */
public final class DeductionGate {

    private DeductionGate() {
    }

    /**
     * 判定に要るものだけ。実体（{@code Customer}）を持ち込まないのは、伝票の控えからも
     * 同じ関数で判定できるようにするため（裁定 1-1: 帳簿は伝票の控えを読む）。
     */
    public record Party(boolean salesPartner, String invoiceRegistration,
                        String name, String address) {}

    /** なぜ出す / なぜ出さないか。PC 側がそのまま一言に使える。 */
    public enum Reason {
        /** 差し引きの対象（氏名・住所のどちらかが欠けている） */
        INFORMATION_MISSING,
        /** こちらが売る相手（仕入ではない） */
        SALES_PARTNER,
        /** 登録番号を持っている（適格請求書が出る） */
        HAS_INVOICE_REGISTRATION,
        /** 氏名も住所も揃っている */
        INFORMATION_PROVIDED
    }

    /** 差し引きの釦を出すか。 */
    public static boolean applies(Party party) {
        return reason(party) == Reason.INFORMATION_MISSING;
    }

    /** 出す / 出さないの理由。上から順に見る（買家が最優先＝仕入ですらない）。 */
    public static Reason reason(Party party) {
        if (party == null) {
            return Reason.INFORMATION_PROVIDED;
        }
        if (party.salesPartner()) {
            return Reason.SALES_PARTNER;
        }
        if (notBlank(party.invoiceRegistration())) {
            return Reason.HAS_INVOICE_REGISTRATION;
        }
        if (!hasFullName(party.name()) || !notBlank(party.address())) {
            return Reason.INFORMATION_MISSING;
        }
        return Reason.INFORMATION_PROVIDED;
    }

    /**
     * 「姓だけ」ではないか。
     *
     * <p>判定は実測で母数を数えたときの式そのまま —— <b>区切りの空白を含む、または 4 文字以上</b>。
     * 本番 9,017 人のうち 7,125 人（80%）がこれに掛かる「田中」「小林」の類で、
     * 帳簿要件の「氏名」として成り立たない。</p>
     *
     * <p>⚠️ カタカナや英字の外国人名も同じ式で見る。「マリア」は 3 文字なので
     * 姓だけ扱いになるが、<b>そちら側へ倒してある</b> —— 実際に足りない人を見逃すより、
     * 一度余計に確かめるほうが害が小さい（操作員は釦を押さなければよい）。</p>
     */
    public static boolean hasFullName(String name) {
        if (!notBlank(name)) {
            return false;
        }
        String trimmed = name.trim();
        return trimmed.indexOf(' ') >= 0 || trimmed.indexOf('　') >= 0 || trimmed.length() >= 4;
    }

    private static boolean notBlank(String v) {
        return v != null && !v.isBlank();
    }
}
