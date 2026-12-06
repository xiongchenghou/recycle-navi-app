package com.scrapmetalrecycling.dto;

import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 取引履歴の検索条件（{@code /slips/search} とそれに連なる集計・CSV が共有する<b>唯一の入れ物</b>）。
 *
 * <p>日付は controller が必須の {@code @RequestParam} で受けてから入れる（欠けたら 400 のまま）。
 * 他の条件は全部任意で、<b>渡さなければ従来の挙動</b>。条件の組み立ては
 * {@code service.SlipSearchConditions} の 1 か所だけ。</p>
 */
@Data
public class SlipSearchCriteria {
    private String customerName;
    private String plateNo;
    /** 従来どおりの部分一致 */
    private String operatorName;
    private String status;
    private String slipType;
    private String paymentMethod;
    /** int を超える番号は「0 件」にする（400 にしない） */
    private Long slipNoFrom;
    private Long slipNoTo;
    private LocalDateTime dateFrom;
    /** 排他的上端（呼び出し側で dateTo+1 日の 0 時を入れる） */
    private LocalDateTime dateTo;

    // ---- 取引履歴の改版で足した条件（全部任意・渡さなければ従来どおり）----

    /**
     * 証件の態（{@code SlipIdEvidenceSql} の 8 態のうち 1 つ以上）。コンマ区切りで束縛される。
     * 白名単外は 400。判定は {@code SlipIdEvidenceSql.STATE} の 1 か所（ここで書き写さない）。
     */
    private List<String> idEvidence;
    /**
     * お客さんの区分（INDIVIDUAL / SOLE_PROPRIETOR / CORPORATE のうち 1 つ以上）。画面の顧客の徽章と同じ優先順:
     * 人が設定した {@code customers.customer_kind} → 伝票に控えた区分 → 名前・登録番号からの推定。
     */
    private List<String> customerCategory;
    /** 出どころ: WEB / EXCEL（Excel＝{@code VbaOriginSql.CREATED_EXISTS}） */
    private String source;
    /**
     * 電話番号（台帳の電話、または顧客・担当者の電話に一致）。全角・ハイフン混じりでよく、
     * 数字だけにして 10〜11 桁でなければ 400。
     */
    private String phone;
    /** 入力者の<b>完全一致</b>（{@link #operatorName} は部分一致のまま残す） */
    private String operator;
    private Long amountMin;
    private Long amountMax;
    /** 明細の品名に含む（部分一致・大文字小文字無視）。長さ ≤ 100 */
    private String itemName;
    /** Excel の仮番（V215〔仮番〕）。完全一致・大小と前後の空白は無視（保存側が大文字・trim で書く） */
    private String provisionalNo;
    /** true=あり / false=なし / null=問わない */
    private Boolean hasPhoto;
    private Boolean hasReception;
    private Boolean hasSignature;
    /** 台帳の電話・住所（仕入のみ。台帳に行が無い伝票は「なし」に数えない） */
    private Boolean hasLedgerPhone;
    private Boolean hasLedgerAddress;
    /** 初回の客だけ（その顧客の最初の数える伝票。退避した過去の取引も、その日より前の建档も無い客）。{@code SlipSequenceSql.FIRST_VISIT} */
    private Boolean firstVisit;
    /** 銅を含む仕入で、この取引の提示記録が無い（Excel 由来を含む） */
    private Boolean copperUnpresented;
    /** 金額に数える伝票だけ（仕入=印刷済み以降・販売=計上済み。作廃・下書きは除く） */
    private Boolean counted;
    /** 正味はあるのに明細が 1 行も無い伝票 */
    private Boolean missingDetail;
    /**
     * テストの伝票を除く。<b>null のとき各呼び出し側が既定を決める</b>
     * （一覧は false＝含む。{@code findByNo} が同じ API を使うため。集計・CSV は true＝除く）。
     */
    private Boolean excludeTest;

    /**
     * 条件が名前・車牌・期間だけか（{@code /slips/search} の page なしの古い SQL が扱えるのはこの 4 つだけ）。
     * 新しい欄を足しても自動でここに掛かるよう、欄を列挙せず「4 つを外した残りが空の入れ物と同じか」で判る。
     */
    public boolean hasOnlyLegacyConditions() {
        SlipSearchCriteria rest = new SlipSearchCriteria();
        rest.setCustomerName(customerName);
        rest.setPlateNo(plateNo);
        rest.setDateFrom(dateFrom);
        rest.setDateTo(dateTo);
        return rest.equals(this);
    }
}
