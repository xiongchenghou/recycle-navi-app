package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerIdThumbDTO;
import com.scrapmetalrecycling.mapper.SlipIdEvidenceMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.transaction.PlatformTransactionManager;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.LongStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 顧客管理の一覧の「証明書」列の小図（大王 2026-10-25 問答卡②・草稿 MZ4YWvvcz6ZBP1NsjRMAeu）。
 *
 * <p>守っている約束: ①100 件を超えたら 400 ②出せる物が無ければ監査も書かない
 * ③<b>監査（1 頁 1 行・実際に出す顧客だけ）を書いてからバイトを読む</b>・監査が落ちたらバイトは読まない
 * ④sha256 が合わない 1 枚は飛ばす ⑤取引履歴と同じ小図の控えを使う（同じ写しを 2 度縮めない）
 * ⑥「証明書あり」の判定は顧客管理の状態条と同じ口径（表・非テスト＝{@code findFileFronts}）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipIdEvidenceService.customerThumbs: 顧客一覧の証明書の小図（監査の順）")
class CustomerIdThumbsTest {

    @Mock SlipIdEvidenceMapper mapper;
    @Mock CustomerIdDocumentAuditService audit;
    @Mock JdbcTemplate jdbc;
    @Mock PlatformTransactionManager tx;

    static final CurrentActor ACTOR = new CurrentActor(3L, "op", "係員", "OPERATOR", Set.of());
    static final String SHA_A = "a".repeat(64);
    static final String SHA_B = "b".repeat(64);

    SlipIdEvidenceService service;
    byte[] jpeg;

    @BeforeEach
    void setUp() throws Exception {
        service = new SlipIdEvidenceService(mapper, audit, jdbc, tx, true, 100, 20_000_000L);
        java.awt.image.BufferedImage img = new java.awt.image.BufferedImage(1200, 800, java.awt.image.BufferedImage.TYPE_INT_RGB);
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(img, "jpeg", out);
        jpeg = out.toByteArray();
    }

    static Map<String, Object> doc(long customerId, long documentId, Long contactId, String sha) {
        Map<String, Object> d = new HashMap<>();
        d.put("document_id", documentId);
        d.put("customer_id", customerId);
        d.put("contact_id", contactId);
        d.put("sha256", sha + "  ");   // CHAR(64) の補白が付いても比べられる
        d.put("doc_type", "運転免許証");
        d.put("created_at", Timestamp.valueOf(LocalDateTime.of(2026, 9, 1, 9, 0)));
        return d;
    }

    @SuppressWarnings("unchecked")
    void bytesFor(String sha, byte[] bytes) {
        when(jdbc.query(anyString(), any(RowMapper.class), any(), eq(sha)))
                .thenReturn(bytes == null ? List.of() : List.of(bytes));
    }

    @Test
    @DisplayName("🔴 100 件を超えたら 400。何も読まない・100 件ちょうどは通る")
    void moreThan100Is400() {
        List<Long> ids = LongStream.rangeClosed(1, 101).boxed().toList();
        assertThatThrownBy(() -> service.customerThumbs(ids, ACTOR))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("証明書の小図の一括取得は 100 件までです");
        verifyNoInteractions(mapper, audit, jdbc);
        when(mapper.findFileFronts(anyList())).thenReturn(List.of());
        assertThat(service.customerThumbs(LongStream.rangeClosed(1, 100).boxed().toList(), ACTOR)).isEmpty();
    }

    @Test
    @DisplayName("総開関を切ったら空を返す（監査も書かない・DB も読まない）")
    void disabledReturnsEmpty() {
        service = new SlipIdEvidenceService(mapper, audit, jdbc, tx, false, 100, 20_000_000L);
        assertThat(service.customerThumbs(List.of(1L, 2L), ACTOR)).isEmpty();
        verifyNoInteractions(mapper, audit, jdbc);
    }

    @Test
    @DisplayName("🔴 証明書を持つ顧客が 1 人もいない頁は空。監査を書かない・バイトを読まない")
    void nobodyHasADocumentWritesNoAudit() {
        when(mapper.findFileFronts(anyList())).thenReturn(List.of());
        assertThat(service.customerThumbs(List.of(1L, 2L, 3L), ACTOR)).isEmpty();
        verify(audit, never()).recordCustomerThumbView(anyList(), anyInt(), anyInt(), any());
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("🔴 監査（1 頁 1 行・出す顧客だけ・頼んだ順）を書いてからバイトを読む。重複した id は 1 回")
    void auditBeforeBytes() {
        when(mapper.findFileFronts(List.of(3L, 1L, 2L))).thenReturn(List.of(
                doc(1, 10, null, SHA_A), doc(3, 30, 7L, SHA_B)));
        bytesFor(SHA_A, jpeg);
        bytesFor(SHA_B, jpeg);

        List<CustomerIdThumbDTO> out = service.customerThumbs(List.of(3L, 1L, 2L, 3L), ACTOR);

        assertThat(out).extracting(CustomerIdThumbDTO::customerId).containsExactly(3L, 1L);
        InOrder order = inOrder(audit, jdbc);
        order.verify(audit).recordCustomerThumbView(List.of(3L, 1L), 2, 3, ACTOR);
        order.verify(jdbc, times(2)).query(anyString(), any(RowMapper.class), any(), anyString());
        CustomerIdThumbDTO first = out.get(0);
        assertThat(first.documentId()).isEqualTo(30L);
        assertThat(first.contactId()).as("担当者の枠なら contactId が付く（拡大で同じ 1 枚を取りに行くため）").isEqualTo(7L);
        assertThat(first.sha256()).isEqualTo(SHA_B);
        assertThat(first.thumbMime()).isEqualTo("image/jpeg");
        assertThat(first.width()).isEqualTo(160);
        assertThat(first.capturedAt()).isEqualTo(LocalDateTime.of(2026, 9, 1, 9, 0));
        verify(audit, never()).recordThumbView(anyList(), anyInt(), anyInt(), any());
    }

    @Test
    @DisplayName("🔴 読むのは customer_ids の控え（表・非テスト・id と sha256 の両方で一致）だけ")
    void readsTheDocumentByIdAndSha() {
        when(mapper.findFileFronts(anyList())).thenReturn(List.of(doc(1, 10, null, SHA_A)));
        bytesFor(SHA_A, jpeg);
        service.customerThumbs(List.of(1L), ACTOR);
        verify(jdbc).query(eq("SELECT image_bytes FROM customer_id_documents WHERE id = ? AND side = 'FRONT' AND NOT is_test AND sha256 = ?"),
                any(RowMapper.class), eq(10L), eq(SHA_A));
    }

    @Test
    @DisplayName("🔴 監査が書けなければ例外で全体が失敗し、バイトは 1 つも読まない")
    void auditFailureStopsEverything() {
        when(mapper.findFileFronts(anyList())).thenReturn(List.of(doc(1, 10, null, SHA_A)));
        doThrow(new IllegalStateException("監査の書き込みに失敗")).when(audit)
                .recordCustomerThumbView(anyList(), anyInt(), anyInt(), any());
        assertThatThrownBy(() -> service.customerThumbs(List.of(1L), ACTOR)).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("sha256 が合わない（書き換わった）1 枚は飛ばす。他は出す")
    void shaMismatchIsSkipped() {
        when(mapper.findFileFronts(anyList())).thenReturn(List.of(doc(1, 10, null, SHA_A), doc(2, 20, null, SHA_B)));
        bytesFor(SHA_A, null);
        bytesFor(SHA_B, jpeg);
        assertThat(service.customerThumbs(List.of(1L, 2L), ACTOR))
                .extracting(CustomerIdThumbDTO::customerId).containsExactly(2L);
    }

    @Test
    @DisplayName("🔴 一度縮められなかった絵は次の頁から監査に載せない（出していない顧客を「見た」と書かない）")
    void failedThumbIsNotAuditedAgain() {
        when(mapper.findFileFronts(anyList())).thenReturn(List.of(doc(1, 10, null, SHA_A), doc(2, 20, null, SHA_B)));
        bytesFor(SHA_A, "これは画像ではない".getBytes(StandardCharsets.UTF_8));
        bytesFor(SHA_B, jpeg);

        assertThat(service.customerThumbs(List.of(1L, 2L), ACTOR))
                .extracting(CustomerIdThumbDTO::customerId).containsExactly(2L);
        verify(audit).recordCustomerThumbView(List.of(1L, 2L), 2, 2, ACTOR);

        assertThat(service.customerThumbs(List.of(1L, 2L), ACTOR))
                .extracting(CustomerIdThumbDTO::customerId).containsExactly(2L);
        verify(audit).recordCustomerThumbView(List.of(2L), 1, 2, ACTOR);
    }
}
