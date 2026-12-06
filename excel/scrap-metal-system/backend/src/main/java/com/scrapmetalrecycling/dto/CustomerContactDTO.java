package com.scrapmetalrecycling.dto;

import java.time.LocalDate;
import java.time.LocalDateTime;

public record CustomerContactDTO(
        Long id,
        Long customerId,
        String name,
        String phone,
        /** 担当者のフリガナ（便5）。NULL = 未申告 */
        String furigana,
        /** 担当者の生年月日。任意（裁定 Q6）。NULL = 聞いていない */
        LocalDate birthDate,
        boolean primary,
        Long ocrDocumentId,
        /** 同じ顧客・担当者に保存された証件写しの有無。名刺の出典とは別。 */
        boolean hasIdDocument,
        String confirmedByName,
        LocalDateTime confirmedAt,
        LocalDateTime createdAt,
        LocalDateTime updatedAt,
        /** 候補表示用の保存材料。null = 未取得。今回の本人確認・法人の再利用許可ではない。 */
        CounterEvidence counterEvidence,
        /** 🔴 この担当者（運転手）の存档の表面の写しの氏名と、登録名との関係（{@code CustomerService.idNameRelation}・大王 2026-10-13）。一覧だけ */
        String idDocumentName,
        String idNameRelation,
        /** 司機名簿の管理用（2026-10-31 司機管理 V12）。一覧だけ・null = 取っていない */
        Manage manage) {
    /** 既存の作成・更新・監査の応答は候補表示用の材料を取得しない。 */
    public CustomerContactDTO(Long id, Long customerId, String name, String phone, String furigana,
                              LocalDate birthDate, boolean primary, Long ocrDocumentId, boolean hasIdDocument,
                              String confirmedByName, LocalDateTime confirmedAt, LocalDateTime createdAt,
                              LocalDateTime updatedAt) {
        this(id, customerId, name, phone, furigana, birthDate, primary, ocrDocumentId, hasIdDocument,
                confirmedByName, confirmedAt, createdAt, updatedAt, null, null, null, null);
    }

    /**
     * 名簿の 1 人について、係員が「収起・合併・削除」を決めるのに要る数（画像・番号は運ばない）。
     *
     * @param slipCount       この人が来た伝票（作廃を除く）。合併で寄せた分を含む
     * @param idDocumentCount 証件の写しの枚数（テストを除く・合併で吸収した行の分を含む）
     * @param deletable       削除してよいか（伝票・写し・署名の控え・合併で吸収した行がどれも無い）。理由は画面が数から言う
     * @param duplicateOf     同じ会社の名簿で多分同じ人（{@code ContactDuplicates}）。空 = 無し
     * @param duplicateReason DOC_NO（証件番号が同じ）／NAME（氏名が同じ）／null
     */
    public record Manage(LocalDateTime hiddenAt, String hiddenByName, int slipCount, java.time.LocalDate lastVisitDate,
                         int idDocumentCount, boolean deletable, java.util.List<Long> duplicateOf, String duplicateReason) {}

    /** 書類の番号・住所・生年月日・画像は含めない。表が無いと表の詳細は null。 */
    public record CounterEvidence(Boolean hasFrontImage, Boolean hasBackImage, String frontOcrStatus,
                                  Boolean frontOcrJsonPresent, Boolean frontIsTest, Boolean phonePresent,
                                  Boolean frontMaterialLive, Boolean frontMaterialTest) {}
}
