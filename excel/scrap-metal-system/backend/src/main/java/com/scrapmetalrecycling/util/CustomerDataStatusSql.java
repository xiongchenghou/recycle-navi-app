package com.scrapmetalrecycling.util;

import java.util.List;
import java.util.Locale;

/**
 * 顧客管理の「資料の状態」4 項（証件画像・氏名・住所・電話）の<b>唯一の判定</b>（大王 2026-10-22 客户页大改）。
 *
 * <p>一覧の絞り込み（{@code WHERE}）・各選択肢の人数・一覧の各行に出す印の 3 つが<b>同じ式</b>を使う。
 * 行の印を Java で別に組むと、「只有姓で絞ったのに法人の行が出る」ような食い違いが起きるため、
 * 行の印もこの式を {@code SELECT} して読む（{@code CustomerService#fillDataStatus}）。</p>
 *
 * <p>式は {@code FROM customers}（別名なし）の文脈で書く。MyBatis Plus の
 * {@code LambdaQueryWrapper<Customer>} はこの形で SQL を組む。</p>
 *
 * <ul>
 *   <li><b>証件画像</b>: {@code customer_id_documents} に表側（FRONT）の非テスト行がある。
 *       🔴 {@code id_document_copied_at}（写しの印）は<b>見ない</b> —— 上線時に約 9,300 人へ
 *       一括で付けた印で、画像の有無と関係しない。表側・非テストは V152 の部分索引に乗る。
 *       法人は担当者ごとの写し（contact_id 有）も数える。</li>
 *   <li><b>氏名</b>（大王 2026-10-22 問答卡「口径 A」）: 全名／姓だけ／不確定の 3 段。
 *       ① 表側の非テスト証明書の読取氏名（{@code id_name}）が主档の氏名と空白を除いて一致 → 全名
 *       ② 主档の氏名に区切りの空白（半角・全角）がある → 全名 ③ 空白なしで 2 文字以下 → 姓だけ
 *       ④ 空白なしで 3 文字以上 → 不確定（「山田太」が姓名か複姓か機械では決めない）。
 *       法人（{@code customer_kind = 'CORPORATE'}）は判定しない＝人数は全名側に数え、行には「法人」と出す。
 *       🔴 {@link DeductionGate#hasFullName}（4 文字以上を全名とみなす過渡扣除の口径）とは<b>別の口径</b>。
 *       あちらは扣除の可否、こちらは資料の整理用の表示で、片方を直してももう片方は動かさない。
 *       ⚠️ 区分が未指定で社名から推定されるだけの法人は SQL で推定器を再現できないので氏名の式で見る。</li>
 *   <li><b>住所</b>: 既存の「住所未入力」（{@code addressMissing}）と同じ —— NULL か空文字なら欠け。</li>
 *   <li><b>電話</b>: 主档の電話、または連絡先（{@code customer_contacts}）のどれかに電話がある。</li>
 * </ul>
 */
public final class CustomerDataStatusSql {

    private CustomerDataStatusSql() {}

    /** 表側の非テスト写しがある */
    public static final String ID_IMAGE_HAS =
            "EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = customers.id "
            + "AND d.side = 'FRONT' AND NOT d.is_test)";

    /** 表側の非テスト写しの枚数（法人は担当者ごとに 1 枚ずつ） */
    public static final String ID_IMAGE_COUNT =
            "(SELECT COUNT(*) FROM customer_id_documents d WHERE d.customer_id = customers.id "
            + "AND d.side = 'FRONT' AND NOT d.is_test)";

    /** 法人と明示されている（氏名の判定から外す） */
    public static final String CORPORATE = "COALESCE(customer_kind, '') = 'CORPORATE'";

    /** 前後の半角空白・タブ・改行を落とした主档の氏名 */
    private static final String TRIMMED_NAME = "BTRIM(COALESCE(name, ''), E' \\t\\r\\n')";

    /** 半角・全角の空白をすべて除いた形（証明書の読取氏名との照合用） */
    private static String squeezed(String expr) {
        return "TRANSLATE(COALESCE(" + expr + ", ''), E' 　\\t\\r\\n', '')";
    }

    /** ① 証明書で読んだ氏名と主档の氏名が（空白を除いて）一致 */
    public static final String NAME_MATCHES_ID =
            "EXISTS (SELECT 1 FROM customer_id_documents nd WHERE nd.customer_id = customers.id "
            + "AND nd.side = 'FRONT' AND NOT nd.is_test AND " + squeezed("nd.id_name") + " <> '' "
            + "AND " + squeezed("nd.id_name") + " = " + squeezed("customers.name") + ")";

    /** ② 区切りの空白がある */
    private static final String NAME_HAS_SPACE =
            "(POSITION(' ' IN " + TRIMMED_NAME + ") > 0 OR POSITION('　' IN " + TRIMMED_NAME + ") > 0)";

    /** 個人の全名（①または②） */
    public static final String NAME_FULL = "(" + NAME_MATCHES_ID + " OR " + NAME_HAS_SPACE + ")";

    /** 個人で全名でない氏名の文字数 */
    private static final String NAME_LENGTH = "CHAR_LENGTH(" + TRIMMED_NAME + ")";

    /** 氏名の選択肢「全名」＝法人、または全名 */
    public static final String NAME_IS_FULL = "(" + CORPORATE + " OR " + NAME_FULL + ")";
    /** 「姓だけ」＝個人・全名でない・2 文字以下 */
    public static final String NAME_IS_SURNAME_ONLY = "(NOT " + NAME_IS_FULL + " AND " + NAME_LENGTH + " <= 2)";
    /** 「不確定」＝個人・全名でない・3 文字以上 */
    public static final String NAME_IS_UNSURE = "(NOT " + NAME_IS_FULL + " AND " + NAME_LENGTH + " >= 3)";

    public static final String ADDRESS_HAS = "COALESCE(address, '') <> ''";

    public static final String PHONE_HAS =
            "(BTRIM(COALESCE(phone, '')) <> '' OR EXISTS (SELECT 1 FROM customer_contacts cc "
            + "WHERE cc.customer_id = customers.id AND BTRIM(COALESCE(cc.phone, '')) <> ''))";

    /** 1 つの選択肢: API の値・人数マップのキー・述語。式は NULL を返さない（COALESCE 済み） */
    public record Choice(String value, String countKey, String sql) {}

    private static List<Choice> hasOrMissing(String hasSql) {
        return List.of(new Choice("HAS", "has", hasSql), new Choice("MISSING", "missing", "NOT " + hasSql));
    }

    /** 絞り込みの 4 項。順序は画面の並び（画像・氏名・住所・電話）。各項の選択肢は互いに排他で、足すと全員 */
    public enum Field {
        ID_IMAGE("idImage", hasOrMissing(ID_IMAGE_HAS)),
        NAME("name", List.of(
                new Choice("FULL", "full", NAME_IS_FULL),
                new Choice("SURNAME_ONLY", "surnameOnly", NAME_IS_SURNAME_ONLY),
                new Choice("UNSURE", "unsure", NAME_IS_UNSURE))),
        ADDRESS("address", hasOrMissing(ADDRESS_HAS)),
        PHONE("phone", hasOrMissing(PHONE_HAS));

        private final String key;
        private final List<Choice> choices;

        Field(String key, List<Choice> choices) {
            this.key = key;
            this.choices = choices;
        }

        /** API の人数マップのキー */
        public String key() { return key; }

        public List<Choice> choices() { return choices; }

        /**
         * 画面から来た値（大文字小文字は問わない）をこの項の選択肢へ。空・未指定は null（＝絞らない）。
         * それ以外は 400。
         */
        public Choice parse(String param, String value) {
            if (value == null || value.isBlank()) return null;
            String v = value.trim().toUpperCase(Locale.ROOT);
            for (Choice c : choices) {
                if (c.value().equals(v)) return c;
            }
            throw new IllegalArgumentException(param + " は "
                    + String.join(" / ", choices.stream().map(Choice::value).toList()) + " を指定してください: " + value);
        }
    }

    /** 4 項それぞれの絞り込み。null＝絞らない。叠加は AND。 */
    public record Filter(Choice idImage, Choice name, Choice address, Choice phone) {

        public static final Filter NONE = new Filter(null, null, null, null);

        public Choice get(Field f) {
            return switch (f) {
                case ID_IMAGE -> idImage;
                case NAME -> name;
                case ADDRESS -> address;
                case PHONE -> phone;
            };
        }

        public boolean isEmpty() {
            return idImage == null && name == null && address == null && phone == null;
        }

        /** 人数を数えるとき「その項目自身の条件」だけ外した版（他の 3 項と他の絞り込みは掛けたまま） */
        public Filter without(Field f) {
            return new Filter(f == Field.ID_IMAGE ? null : idImage, f == Field.NAME ? null : name,
                    f == Field.ADDRESS ? null : address, f == Field.PHONE ? null : phone);
        }
    }
}
