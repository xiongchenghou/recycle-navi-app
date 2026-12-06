package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 預かりと読み取りの接線（便6）。
 *
 * <h2>なぜこの守りが要るか</h2>
 *
 * <p>V77 は預かりの行に {@code ocr_status / ocr_json / doc_no / expires_on} を用意し、
 * {@code attach()} は「預かり側が DONE なら読み直さず引き継ぐ」と書いてあった。
 * <b>表も引き継ぎも「預かりで読む」前提だったのに、読ませる 1 行だけが繋がっていなかった</b>
 * —— 行は PENDING で積まれ、誰かが顧客に紐付けるまで一度も読まれない。
 * 例外も出ず、テストも落ちず、<b>機能だけが一度も起きない</b>形
 * （このリポジトリが何度も踏んでいる「隣へ渡す 1 ホップ」）。</p>
 *
 * <p>カウンターではこれが致命的になる —— 客が iPad の前に立っている間に
 * 氏名・住所を出さなければならないのに、紐付けを待っていては間に合わない
 * （そもそも初めての客はまだ顧客が居ない）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("預かりの読み取り接線（便6）")
class CustomerIdDocumentIntakeOcrWiringTest {

    @Mock private JdbcTemplate jdbc;
    @Mock private CustomerIdDocumentAuditService audit;
    @Mock private IdDocumentOcrService ocr;

    private static final String IMAGE = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3});

    private CustomerIdDocumentIntakeService service(Long newId) {
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class)))
                .thenReturn(newId);
        return new CustomerIdDocumentIntakeService(jdbc, audit, ocr);
    }

    @Test
    @DisplayName("🔴 預かったその場で読み取りが走る（顧客が決まるのを待たない）")
    void savingAnIntakeStartsTheReading() {
        service(41L).save("8888", "FRONT", "image/jpeg", IMAGE, null,
                CustomerIdDocumentService.SOURCE_COUNTER, null, null);

        // 🔴 対象まで見る。Target.DOCUMENT へ投げると、存在しない写しを読みに行って
        //    「画像が無い」で静かに終わる —— 件数だけの断言では気づけない
        verify(ocr).scheduleAfterCommit(IdDocumentOcrService.Target.INTAKE, 41L);
    }

    @Test
    @DisplayName("採番に失敗したら読み取りは投げない（存在しない行を読みに行かせない）")
    void nothingIsScheduledWhenTheInsertReturnedNothing() {
        service(null).save("8888", "FRONT", "image/jpeg", IMAGE, null,
                CustomerIdDocumentService.SOURCE_UPLOAD, null, null);

        verify(ocr, org.mockito.Mockito.never())
                .scheduleAfterCommit(any(IdDocumentOcrService.Target.class), org.mockito.ArgumentMatchers.anyLong());
    }

    /**
     * 出どころを言い分ける（V102）。「客が自分で置いた」を
     * 「操作員がファイルを選んだ」と同じ文面にすると、
     * <b>誰が証件を扱ったか</b>が監査から永久に失われる。
     */
    @Test
    @DisplayName("🔴 カウンターの預かりは監査でそう名乗る（画面からの取り込みと混ぜない）")
    void theCounterIntakeSaysSoInTheAudit() {
        service(42L).save("8888", "FRONT", "image/jpeg", IMAGE, null,
                CustomerIdDocumentService.SOURCE_COUNTER, null, null);

        ArgumentCaptor<String> note = ArgumentCaptor.forClass(String.class);
        verify(audit).recordIntake(eq(42L), eq("FRONT"), eq("INTAKE"), any(), note.capture());
        assertThat(note.getValue()).contains("カウンター");
        assertThat(note.getValue())
                .as("複合機・画面からの取り込みと同じ文面にしない")
                .isNotEqualTo("顧客未定のまま画面から預かり")
                .isNotEqualTo("顧客未定のまま複合機から預かり");
    }
}
