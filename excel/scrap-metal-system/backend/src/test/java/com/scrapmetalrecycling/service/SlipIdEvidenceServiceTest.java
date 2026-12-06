package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipIdThumbDTO;
import com.scrapmetalrecycling.mapper.SlipIdEvidenceMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;

import java.nio.charset.StandardCharsets;
import java.sql.Date;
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
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 取引履歴の「証件」列: 一覧の充填と小図の端点（規格 §3.5・§3.7）。
 *
 * <p>守っている約束: ①100 件を超えたら 400 ②出せる物が無ければ監査も書かない
 * ③<b>監査を書いてからバイトを読む</b>・監査が落ちたらバイトは読まない ④sha256 が合わない 1 枚は飛ばす
 * ⑤表だけ・クライアントの態は信じない ⑥既往の日付は複製元を読んだ時刻 ⑦マイナンバーの裏は出さない。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipIdEvidenceService: 証明書の列（充填・小図・監査の順）")
class SlipIdEvidenceServiceTest {

    @Mock SlipIdEvidenceMapper mapper;
    @Mock CustomerIdDocumentAuditService audit;
    @Mock JdbcTemplate jdbc;
    @Mock PlatformTransactionManager tx;

    static final CurrentActor ACTOR = new CurrentActor(3L, "op", "係員", "OPERATOR", Set.of());
    static final String SHA_A = "a".repeat(64);
    static final String SHA_B = "b".repeat(64);
    static final LocalDateTime TXN = LocalDateTime.of(2026, 10, 5, 10, 0);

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

    static Map<String, Object> row(long slipId, String state) {
        Map<String, Object> r = new HashMap<>();
        r.put("slip_id", slipId);
        r.put("state", state);
        r.put("customer_id", 900L + slipId);
        r.put("transaction_date", Timestamp.valueOf(TXN));
        return r;
    }

    static Map<String, Object> intakeRow(long slipId, String state, long intakeId, String sha, String side) {
        Map<String, Object> r = row(slipId, state);
        r.put("id_front_intake_id", intakeId);
        r.put("intake_side", side);
        r.put("intake_sha256", sha);
        r.put("intake_doc_type", "運転免許証");
        r.put("intake_created_at", Timestamp.valueOf(TXN.minusMinutes(5)));
        r.put("intake_ocr_extracted_at", Timestamp.valueOf(LocalDateTime.of(2026, 9, 1, 9, 0)));
        return r;
    }

    @SuppressWarnings("unchecked")
    void bytesFor(String sha, byte[] bytes) {
        when(jdbc.query(anyString(), any(RowMapper.class), any(), eq(sha)))
                .thenReturn(bytes == null ? List.of() : List.of(bytes));
    }

    // ───────── 端点の門 ─────────

    @Test
    @DisplayName("🔴 100 件を超えたら 400（IllegalArgumentException・文言は規格どおり）。何も読まない")
    void moreThan100Is400() {
        List<Long> ids = LongStream.rangeClosed(1, 101).boxed().toList();
        assertThatThrownBy(() -> service.thumbs(ids, ACTOR))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("証明書の小図の一括取得は 100 件までです");
        verifyNoInteractions(mapper, audit, jdbc);
        // 100 件ちょうどは通る（境界）
        when(mapper.findForSlips(anyList())).thenReturn(List.of());
        assertThat(service.thumbs(LongStream.rangeClosed(1, 100).boxed().toList(), ACTOR)).isEmpty();
    }

    @Test
    @DisplayName("総開関を切ったら空を返す（監査も書かない・DB も読まない）")
    void disabledReturnsEmpty() {
        service = new SlipIdEvidenceService(mapper, audit, jdbc, tx, false, 100, 20_000_000L);
        assertThat(service.thumbs(List.of(1L, 2L), ACTOR)).isEmpty();
        verifyNoInteractions(mapper, audit, jdbc);
    }

    @Test
    @DisplayName("🔴 出せる 1 枚が無い頁（販売・なし・法人・Excel・不明・裏の預かり）は空。監査を書かない")
    void nothingServableWritesNoAudit() {
        when(mapper.findForSlips(anyList())).thenReturn(List.of(
                row(1, "SALE"), row(2, "NONE"), row(3, "CORP_QUICK"), row(4, "EXCEL"), row(5, "UNKNOWN"),
                intakeRow(6, "THIS_SLIP", 60, SHA_A, "BACK")));
        assertThat(service.thumbs(List.of(1L, 2L, 3L, 4L, 5L, 6L), ACTOR)).isEmpty();
        verify(audit, never()).recordThumbView(anyList(), anyInt(), anyInt(), any());
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("🔴 監査（1 頁 1 行・出す伝票だけ・頼んだ順）を書いてからバイトを読む")
    void auditBeforeBytes() {
        when(mapper.findForSlips(anyList())).thenReturn(List.of(
                intakeRow(2, "REUSED", 20, SHA_B, "FRONT"), row(1, "NONE"), intakeRow(3, "THIS_SLIP", 30, SHA_A, "FRONT")));
        bytesFor(SHA_A, jpeg);
        bytesFor(SHA_B, jpeg);

        List<SlipIdThumbDTO> out = service.thumbs(List.of(1L, 2L, 3L), ACTOR);

        assertThat(out).extracting(SlipIdThumbDTO::slipId).containsExactly(2L, 3L);
        InOrder order = inOrder(audit, jdbc);
        order.verify(audit).recordThumbView(List.of(2L, 3L), 2, 3, ACTOR);
        order.verify(jdbc, times(2)).query(anyString(), any(RowMapper.class), any(), anyString());
        SlipIdThumbDTO reused = out.get(0);
        assertThat(reused.source()).isEqualTo("INTAKE");
        assertThat(reused.intakeId()).isEqualTo(20L);
        assertThat(reused.evidence()).isEqualTo("REUSED");
        assertThat(reused.thumbMime()).isEqualTo("image/jpeg");
        assertThat(reused.width()).isEqualTo(160);
        assertThat(reused.sha256()).isEqualTo(SHA_B);
        // 既往は「複製元を読んだ時刻」（複製した今日ではない）
        assertThat(reused.capturedAt()).isEqualTo(LocalDateTime.of(2026, 9, 1, 9, 0));
    }

    @Test
    @DisplayName("🔴 監査が<b>確定してから</b>バイトを読む（B 段は A 段の取引の外）。A 段の取引は readOnly でない・REQUIRED")
    void bytesAreReadAfterTheAuditCommits() {
        // B 段を segmentA.execute(...) の中へ入れると、100 枚の展開の間ずっと接続（池は 20）を握る。
        // 上の auditBeforeBytes は audit と jdbc の順しか見ないので、それでも緑のまま —— ここは commit を挟んで見る
        TransactionStatus status = mock(TransactionStatus.class);
        when(tx.getTransaction(any())).thenReturn(status);
        when(mapper.findForSlips(anyList())).thenReturn(List.of(intakeRow(3, "THIS_SLIP", 30, SHA_A, "FRONT")));
        bytesFor(SHA_A, jpeg);

        assertThat(service.thumbs(List.of(3L), ACTOR)).hasSize(1);

        ArgumentCaptor<TransactionDefinition> def = ArgumentCaptor.forClass(TransactionDefinition.class);
        InOrder order = inOrder(tx, audit, jdbc);
        order.verify(tx).getTransaction(def.capture());
        order.verify(audit).recordThumbView(List.of(3L), 1, 1, ACTOR);
        order.verify(tx).commit(status);
        order.verify(jdbc).query(org.mockito.ArgumentMatchers.contains("image_bytes"), any(RowMapper.class), any(), anyString());
        assertThat(def.getValue().isReadOnly()).as("readOnly だと監査の INSERT が落ちる").isFalse();
        assertThat(def.getValue().getPropagationBehavior()).isEqualTo(TransactionDefinition.PROPAGATION_REQUIRED);
        verify(tx, never()).rollback(any());
    }

    @Test
    @DisplayName("🔴 一度縮められなかった絵（壊れた・画素の予算超え）は次から監査に載せない。出していない伝票を「見た」と書かない")
    void failedThumbIsNotAuditedAgain() {
        when(mapper.findForSlips(anyList())).thenReturn(List.of(
                intakeRow(3, "THIS_SLIP", 30, SHA_A, "FRONT"), intakeRow(4, "THIS_SLIP", 40, SHA_B, "FRONT")));
        bytesFor(SHA_A, "これは画像ではない".getBytes(StandardCharsets.UTF_8));
        bytesFor(SHA_B, jpeg);

        // 1 回目は読んでみるまで壊れていると分からない（A 段では予知できない）ので監査に載る
        assertThat(service.thumbs(List.of(3L, 4L), ACTOR)).extracting(SlipIdThumbDTO::slipId).containsExactly(4L);
        verify(audit).recordThumbView(List.of(3L, 4L), 2, 2, ACTOR);

        // 2 回目: 控えに「作れなかった」と在る 3 は監査から外す。served も実際に出す数
        assertThat(service.thumbs(List.of(3L, 4L), ACTOR)).extracting(SlipIdThumbDTO::slipId).containsExactly(4L);
        verify(audit).recordThumbView(List.of(4L), 1, 2, ACTOR);

        // 出せる物が 1 枚も残らない頁は監査を書かない
        assertThat(service.thumbs(List.of(3L), ACTOR)).isEmpty();
        verify(audit, times(2)).recordThumbView(anyList(), anyInt(), anyInt(), any());
        // 壊れた絵は読み直さない
        verify(jdbc, times(1)).query(anyString(), any(RowMapper.class), any(), eq(SHA_A));
    }

    @Test
    @DisplayName("🔴 監査が書けなければ全体が失敗し、バイトは 1 つも読まない")
    void auditFailureStopsBeforeBytes() {
        when(mapper.findForSlips(anyList())).thenReturn(List.of(intakeRow(3, "THIS_SLIP", 30, SHA_A, "FRONT")));
        doThrow(new IllegalStateException("audit down")).when(audit)
                .recordThumbView(anyList(), anyInt(), anyInt(), any());
        assertThatThrownBy(() -> service.thumbs(List.of(3L), ACTOR)).hasMessage("audit down");
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("🔴 sha256 が合わない（向きの修理で書き換わった）1 枚は飛ばす。他は出す")
    void shaMismatchIsSkipped() {
        when(mapper.findForSlips(anyList())).thenReturn(List.of(
                intakeRow(2, "THIS_SLIP", 20, SHA_B, "FRONT"), intakeRow(3, "THIS_SLIP", 30, SHA_A, "FRONT")));
        bytesFor(SHA_B, null);
        bytesFor(SHA_A, jpeg);
        assertThat(service.thumbs(List.of(2L, 3L), ACTOR)).extracting(SlipIdThumbDTO::slipId).containsExactly(3L);
        // バイトは id と「A 段で見た sha256」の両方で引く（sha256 の条件を落とすと、書き換わった別の絵が出る）
        verify(jdbc).query(org.mockito.ArgumentMatchers.contains("WHERE id = ? AND side = 'FRONT' AND sha256 = ?"),
                any(RowMapper.class), eq(20L), eq(SHA_B));
    }

    @Test
    @DisplayName("控えだけ（ON_FILE）は顧客の控えの表を出す。担当者の枠なら contactId が付く")
    void onFileServesTheCustomerDocument() {
        when(mapper.findForSlips(anyList())).thenReturn(List.of(row(5, "ON_FILE")));
        Map<String, Object> doc = new HashMap<>();
        doc.put("document_id", 77L);
        doc.put("customer_id", 905L);
        doc.put("contact_id", 12L);
        doc.put("sha256", SHA_A + "  ");   // CHAR(64) の補白が付いても比べられる
        doc.put("doc_type", "運転免許証");
        doc.put("created_at", Timestamp.valueOf(TXN.minusDays(3)));
        when(mapper.findFileFronts(List.of(905L))).thenReturn(List.of(doc));
        bytesFor(SHA_A, jpeg);

        List<SlipIdThumbDTO> out = service.thumbs(List.of(5L), ACTOR);

        assertThat(out).hasSize(1);
        assertThat(out.get(0).source()).isEqualTo("DOCUMENT");
        assertThat(out.get(0).documentId()).isEqualTo(77L);
        assertThat(out.get(0).contactId()).isEqualTo(12L);
        assertThat(out.get(0).sha256()).isEqualTo(SHA_A);
        verify(audit).recordThumbView(List.of(5L), 1, 1, ACTOR);
    }

    @Test
    @DisplayName("同じ sha256 の 2 回目は控えから出す（バイトを読み直さない）。監査は毎回書く")
    void cacheAvoidsSecondRead() {
        when(mapper.findForSlips(anyList())).thenReturn(List.of(intakeRow(3, "THIS_SLIP", 30, SHA_A, "FRONT")));
        bytesFor(SHA_A, jpeg);
        assertThat(service.thumbs(List.of(3L), ACTOR)).hasSize(1);
        assertThat(service.thumbs(List.of(3L), ACTOR)).hasSize(1);
        verify(jdbc, times(1)).query(anyString(), any(RowMapper.class), any(), anyString());
        verify(audit, times(2)).recordThumbView(anyList(), anyInt(), anyInt(), any());
    }

    // ───────── 一覧の充填 ─────────

    static SlipDTO dto(long id) {
        SlipDTO d = new SlipDTO();
        d.setId(id);
        return d;
    }

    @Test
    @DisplayName("この取引: 日付は預かりの作成時刻・期限切れは取引日と比べる")
    void thisSlipFields() {
        Map<String, Object> r = intakeRow(1, "THIS_SLIP", 10, SHA_A, "FRONT");
        r.put("antique_check_method", "ID_PRESENTED");
        r.put("intake_expires_on", Date.valueOf("2026-10-04"));
        SlipDTO d = dto(1);
        SlipIdEvidenceService.apply(d, r);
        assertThat(d.getIdEvidence()).isEqualTo("THIS_SLIP");
        assertThat(d.getIdFrontIntakeId()).isEqualTo(10L);
        assertThat(d.getIdEvidenceAt()).isEqualTo(TXN.minusMinutes(5));
        assertThat(d.getIdExpired()).isTrue();
        assertThat(d.getIdCheckMethod()).isEqualTo("ID_PRESENTED");

        r.put("intake_expires_on", Date.valueOf("2026-10-05"));   // 当日まで有効
        SlipDTO same = dto(1);
        SlipIdEvidenceService.apply(same, r);
        assertThat(same.getIdExpired()).isFalse();
    }

    @Test
    @DisplayName("🔴 既往: 日付は複製元を読んだ時刻（ocr_extracted_at）。複製した日を「読んだ日」と言わない")
    void reusedDateIsTheOriginalReading() {
        SlipDTO d = dto(2);
        SlipIdEvidenceService.apply(d, intakeRow(2, "REUSED", 20, SHA_B, "FRONT"));
        assertThat(d.getIdEvidenceAt()).isEqualTo(LocalDateTime.of(2026, 9, 1, 9, 0));
    }

    @Test
    @DisplayName("控え: 初回登録が取引より後なら「取引後」。なし: 裏だけ在れば idBackOnly")
    void onFileAndNoneFields() {
        Map<String, Object> r = row(3, "ON_FILE");
        r.put("on_file_since", Timestamp.valueOf(TXN.plusHours(1)));
        SlipDTO d = dto(3);
        SlipIdEvidenceService.apply(d, r);
        assertThat(d.getIdOnFileAfterTxn()).isTrue();
        assertThat(d.getIdEvidenceAt()).isEqualTo(TXN.plusHours(1));
        assertThat(d.getIdExpired()).isNull();

        Map<String, Object> none = row(4, "NONE");
        none.put("has_back", true);
        SlipDTO n = dto(4);
        SlipIdEvidenceService.apply(n, none);
        assertThat(n.getIdBackOnly()).isTrue();
        assertThat(n.getIdBackViewable()).as("画像の無い態では裏の可否を言わない").isNull();
    }

    @Test
    @DisplayName("🔴 裏を出してよいのは個人・表も裏もマイナンバーでない・表と裏<b>それぞれ</b>の種別が分かる時だけ")
    void backViewableRule() {
        SlipDTO person = dto(1);
        person.setCustomerKind("INDIVIDUAL");
        assertThat(SlipIdEvidenceService.backViewable(person, "運転免許証", "運転免許証")).isTrue();
        assertThat(SlipIdEvidenceService.backViewable(person, "マイナンバーカード", "運転免許証")).isFalse();
        assertThat(SlipIdEvidenceService.backViewable(person, "運転免許証", "マイナンバーカード")).isFalse();
        assertThat(SlipIdEvidenceService.backViewable(person, null, "運転免許証")).as("表の種別が不明").isFalse();
        // 🔴 表と裏は別々に upsert される（顧客×面×枠）。免許証の表を撮り直した客の裏は、前に撮ったマイナンバーカードの裏のまま
        // ということが在る。裏自身の種別が分からなければ（裏が無いのと同じ null）、表の種別から推さずに出さない
        assertThat(SlipIdEvidenceService.backViewable(person, "運転免許証", null)).as("裏が無い・裏の種別が不明").isFalse();
        SlipDTO company = dto(2);
        company.setCustomerCategory("CORPORATE");
        assertThat(SlipIdEvidenceService.backViewable(company, "運転免許証", "運転免許証")).isFalse();
    }

    @Test
    @DisplayName("🔴 台帳の預かりが裏なら、一覧に預かりの id を載せない（拡大がその id で裏の原図を取りに行かない）")
    void backIntakeIsNotOfferedAsTheFront() {
        // 台帳のもう 1 本の書き込み経路（別来訪者の控え）は表裏を確かめていない。小図の端点だけでなく一覧でも表に限る
        Map<String, Object> r = intakeRow(6, "THIS_SLIP", 60, SHA_A, "BACK");
        r.put("intake_expires_on", Date.valueOf("2026-10-01"));
        r.put("personal_back_doc_type", "運転免許証");
        SlipDTO d = dto(6);
        SlipIdEvidenceService.apply(d, r);
        assertThat(d.getIdEvidence()).isEqualTo("THIS_SLIP");
        assertThat(d.getIdFrontIntakeId()).isNull();
        assertThat(d.getIdExpired()).as("表が無いので期限も言わない").isNull();
        assertThat(d.getIdBackViewable()).as("表の種別が分からない").isFalse();
    }

    @Test
    @DisplayName("充填は頁の伝票 id で 1 回だけ問い合わせ、返らなかった行は触らない（null ＝ 取れなかった）")
    void enrichAsksOnceAndLeavesMissingRowsNull() {
        when(mapper.findForSlips(List.of(1L, 2L))).thenReturn(List.of(row(1, "SALE")));
        SlipDTO a = dto(1);
        SlipDTO b = dto(2);
        service.enrich(List.of(a, b));
        verify(mapper, times(1)).findForSlips(List.of(1L, 2L));
        assertThat(a.getIdEvidence()).isEqualTo("SALE");
        assertThat(b.getIdEvidence()).isNull();
    }
}
